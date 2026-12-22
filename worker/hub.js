// The one Durable Object that owns the social document (users, sessions, posts, follows, points, duels...).
// Every social request goes through this single instance, so all visitors share one consistent store. It runs the
// same routes as the Node server (server/social.js) and keeps the document in Upstash Redis, in the same format the
// Node server uses ("gz:" + base64 of the gzipped JSON under STORE_KEY), so the data can move between the two.
//
// Loading: the document is read once when the object starts. If that read fails, requests get a 503 and the read is
// retried; nothing is ever written until a read has succeeded, so an outage cannot overwrite the stored document.
// Writing: changes are collected and sent by an alarm, at most once every WRITE_EVERY ms, which keeps CPU per
// request low and a busy month well inside the free Upstash command quota.
// Sign-in requests (nonces) are also kept in the object's own storage, because Cloudflare can restart an idle object
// while a visitor is still signing in their wallet.
// Background work: a Cron Trigger calls tick() every 5 minutes (wrangler.toml). It reads the top books upstream, lets
// the signal agents publish and mark their calls in the shared ledger, settles duels and drops stale nonces. If the
// cron is not running, the first request after TICK_LATE does the same.
import { DurableObject } from 'cloudflare:workers';
import { Buffer } from 'node:buffer';
import zlib from 'node:zlib';
import express, { Res, makeReq } from '../standalone/shims/express.js';
import { social, settleDuels, reweighVotes } from '../server/social.js';
import { generateSignals, generateHolderSignals, activeAgentOwners, markSignals, listSignals } from '../server/signals.js';
import { sessionFrom } from '../server/auth.js';
import { isHolder, orvsLive, overLimit, API_LIMITS } from '../server/orvs.js';
import { getTopMarkets, buildBoards } from '../server/polymarket.js';
import { db, lc } from '../server/store.js';
import { pendingNonce, restoreNonce } from '../server/auth.js';
import { onWrite } from './persist.js';

const WRITE_QUIET = 2_000; // wait this long after a change before writing, so bursts go out as one write
const WRITE_EVERY = 10_000; // and never write more often than this
const RETRY_AFTER = 15_000; // after a failed write
const LOAD_RETRY = 5_000; // after a failed read, the next request tries again once this much time has passed
const TICK_LATE = 6 * 60_000; // the cron runs every 5 minutes; past this, a request runs the tick itself
const SETTLE_READS = 20; // upstream market reads per duel settlement run (an invocation may make 50 subrequests)
const MAX_VALUE = 9 * 1024 * 1024; // Upstash rejects requests over 10 MB
const MAX_BODY = 64 * 1024;

const EMPTY = structuredClone(db); // the store module starts with an empty document
// Level 1: about half the CPU of the default level for a slightly larger value (CPU per request is what Workers limit).
const encode = (json) => 'gz:' + zlib.gzipSync(json, { level: 1 }).toString('base64');
const decode = (v) => JSON.parse(String(v).startsWith('gz:') ? zlib.gunzipSync(Buffer.from(String(v).slice(3), 'base64')).toString('utf8') : v);
const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json' } });

const app = express();
// Requests from outside the site: API_LIMITS.anon a minute per IP, API_LIMITS.holder for a signed-in $ORVS holder.
app.use('/api', async (req, res, next) => {
  if (!orvsLive() || req.get('x-oravis-site') === '1') return next();
  const addr = sessionFrom(req)?.address;
  const holder = addr ? await isHolder(addr) : false;
  const max = holder ? API_LIMITS.holder : API_LIMITS.anon;
  if (overLimit(`api:${holder ? addr : req.get('cf-connecting-ip') || 'unknown'}`, max)) {
    return res.status(429).json({ error: `Rate limit: ${max} requests a minute.${holder ? '' : ` Sign in with a wallet holding $ORVS for ${API_LIMITS.holder}.`}` });
  }
  return next();
});
app.get('/api/v1/signals', async (req, res) => {
  const viewer = sessionFrom(req)?.address;
  res.json(listSignals(req.query, { holder: viewer ? await isHolder(viewer) : false }));
});
app.use('/api', social);
app.use('/api', (req, res) => res.status(404).json({ error: 'not found' }));

function dispatch(req, res) {
  app.handle(req, res, (err) => {
    if (res.finished) return;
    if (err) {
      console.error('[oravis]', err);
      res.status(err.status || 500).json({ error: 'internal error' });
    } else {
      res.status(404).json({ error: 'not found' });
    }
  });
}

export class SocialHub extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.url = String(env.UPSTASH_REDIS_REST_URL || '').trim().replace(/\/+$/, '');
    this.token = String(env.UPSTASH_REDIS_REST_TOKEN || '').trim();
    this.key = String(env.STORE_KEY || 'oravis:db');
    this.state = this.url && this.token ? 'loading' : 'unconfigured';
    this.lastTry = 0;
    this.pending = null;
    this.alarmSet = false;
    this.lastSent = 0;
    this.lastTick = 0;
    this.ticking = false;
    onWrite((doc) => this.queue(doc));
    if (this.state === 'loading') ctx.blockConcurrencyWhile(() => this.load());
  }

  async redis(cmd) {
    const res = await fetch(this.url, {
      method: 'POST',
      headers: { authorization: `Bearer ${this.token}`, 'content-type': 'application/json' },
      body: JSON.stringify(cmd),
      signal: AbortSignal.timeout(10_000),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok || body.error) throw new Error(body.error || `HTTP ${res.status}`);
    return body.result;
  }

  async load() {
    this.lastTry = Date.now();
    let raw;
    try {
      raw = await this.redis(['GET', this.key]);
    } catch (e) {
      this.state = 'off';
      console.log(`Upstash read failed: ${e.message}. Serving 503 and retrying; nothing will be written until a read works.`);
      return;
    }
    if (raw == null) {
      console.log(`Upstash: no document under "${this.key}" yet, starting empty`);
      this.state = 'upstash';
      return;
    }
    let doc;
    try {
      doc = decode(raw);
    } catch (e) {
      const aside = `${this.key}:corrupt-${Date.now()}`;
      try {
        await this.redis(['SET', aside, raw]);
        console.log(`Upstash: stored document is unreadable (${e.message}); kept a copy as "${aside}" and starting empty`);
        this.state = 'upstash';
      } catch (e2) {
        this.state = 'off';
        console.log(`Upstash: stored document is unreadable and could not be copied aside (${e2.message})`);
      }
      return;
    }
    for (const k of Object.keys(db)) delete db[k];
    Object.assign(db, structuredClone(EMPTY), doc);
    this.state = 'upstash';
    console.log(`Upstash: loaded "${this.key}" (${(String(raw).length / 1024).toFixed(1)} KB stored)`);
  }

  /** Called by the store (through worker/persist.js) with the latest document after every change. */
  queue(doc) {
    if (this.state !== 'upstash') return;
    this.pending = doc;
    this.schedule(WRITE_QUIET);
  }

  schedule(delay) {
    if (this.alarmSet || this.pending == null) return;
    this.alarmSet = true;
    const at = Math.max(Date.now() + delay, this.lastSent + WRITE_EVERY);
    this.ctx.storage.setAlarm(at).catch((e) => {
      this.alarmSet = false;
      console.log('could not set the write alarm:', e.message);
    });
  }

  async alarm() {
    this.alarmSet = false;
    if (this.state !== 'upstash' || this.pending == null) return;
    const doc = this.pending;
    this.pending = null;
    this.lastSent = Date.now();
    const value = encode(doc);
    if (value.length > MAX_VALUE) {
      console.log(`document is ${(value.length / 1048576).toFixed(1)} MB gzipped, too large for Upstash; not saved`);
      return;
    }
    try {
      await this.redis(['SET', this.key, value]);
    } catch (e) {
      console.log('Upstash write failed, will retry:', e.message);
      if (this.pending == null) this.pending = doc;
      this.schedule(RETRY_AFTER);
      return;
    }
    // Changes that came in while the write was in flight go out on the next alarm.
    this.schedule(WRITE_QUIET);
  }

  /** Runs the signal agents, duel settlement and nonce cleanup once. Called by the cron (index.js) and by requests. */
  async tick(reason = 'cron') {
    if (this.state === 'off' && Date.now() - this.lastTry > LOAD_RETRY) await this.ctx.blockConcurrencyWhile(() => this.load());
    if (this.state !== 'upstash') return { ok: false, store: this.state };
    if (this.ticking) return { ok: true, skipped: 'already running' };
    this.ticking = true;
    this.lastTick = Date.now();
    const out = { ok: true, reason };
    try {
      try {
        const markets = await getTopMarkets();
        out.books = markets.length;
        const boards = buildBoards(markets);
        out.published = generateSignals(boards);
        out.holderCalls = generateHolderSignals(boards, await activeAgentOwners().catch(() => () => false));
        out.marked = await markSignals({ lookup: new Map(markets.map((m) => [m.id, m])) });
        out.open = db.signals.filter((s) => s.status === 'open').length;
      } catch (e) {
        out.signals = e.message;
        console.log('signal run failed:', e.message);
      }
      if (db.duels.some((d) => d.status === 'open' || d.status === 'live')) {
        await settleDuels({ max: SETTLE_READS }).catch((e) => {
          out.duels = e.message;
          console.log('duel settlement failed:', e.message);
        });
      }
      out.votes = await reweighVotes().catch((e) => e.message);
      await this.dropOldNonces().catch((e) => console.log('nonce cleanup failed:', e.message));
    } finally {
      this.ticking = false;
    }
    return out;
  }

  async dropOldNonces() {
    const now = Date.now();
    const old = [...(await this.ctx.storage.list({ prefix: 'nonce:', limit: 500 }))].filter(([, v]) => !v || v.exp < now).map(([k]) => k);
    if (old.length) await this.ctx.storage.delete(old.slice(0, 128));
  }

  /** Keeps sign-in requests across restarts of the object: stored when issued, put back before a verify. */
  async beforeAuth(path, body) {
    if (path === '/api/auth/verify' && typeof body?.address === 'string' && !pendingNonce(body.address)) {
      restoreNonce(body.address, await this.ctx.storage.get(`nonce:${lc(body.address)}`));
    }
  }

  async afterAuth(path, body, status) {
    if (typeof body?.address !== 'string') return;
    const key = `nonce:${lc(body.address)}`;
    if (path === '/api/auth/nonce' && status === 200) {
      const entry = pendingNonce(body.address);
      if (entry) await this.ctx.storage.put(key, entry);
    } else if (path === '/api/auth/verify' && status === 200) {
      await this.ctx.storage.delete(key);
    }
  }

  async fetch(request) {
    if (this.state === 'off' && Date.now() - this.lastTry > LOAD_RETRY) await this.ctx.blockConcurrencyWhile(() => this.load());
    const url = new URL(request.url);
    if (url.pathname === '/health') {
      return json({ ok: this.state === 'upstash', store: this.state, at: Date.now() }, this.state === 'upstash' ? 200 : 503);
    }
    if (this.state === 'unconfigured') return json({ error: 'The social API has no storage configured (UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN).' }, 503);
    if (this.state !== 'upstash') return json({ error: 'Storage is unreachable right now. Try again in a minute.' }, 503);

    let body;
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      const text = await request.text();
      if (text.length > MAX_BODY) return json({ error: 'request body too large' }, 413);
      if (text) {
        try {
          body = JSON.parse(text);
        } catch {
          return json({ error: 'invalid JSON body' }, 400);
        }
      }
    }
    const req = makeReq({ method: request.method, url: url.pathname + url.search, headers: Object.fromEntries(request.headers), body });
    req.ip = request.headers.get('cf-connecting-ip') || '0.0.0.0';
    req.protocol = 'https';
    const auth = request.method === 'POST' && (url.pathname === '/api/auth/nonce' || url.pathname === '/api/auth/verify');
    if (auth) await this.beforeAuth(url.pathname, body).catch((e) => console.log('nonce storage failed:', e.message));
    const res = new Res();
    dispatch(req, res);
    await res.done;
    if (auth) await this.afterAuth(url.pathname, body, res.statusCode).catch((e) => console.log('nonce storage failed:', e.message));
    if (Date.now() - this.lastTick > TICK_LATE) this.tick('request').catch((e) => console.log('tick failed:', e.message));
    const status = res.statusCode;
    const empty = status === 204 || status === 205 || status === 304;
    return new Response(empty ? null : res.chunks.join(''), { status, headers: res.headers });
  }
}
