// In-page Oravis server for the single-file build.
// The real server modules (live books, perps, chain, analytics, social, MCP) run here in the browser and pull
// straight from Polymarket, Hyperliquid and Robinhood Chain. The app's own calls to /api/*, /mcp and the SSE
// stream are answered by the same Express routes the Node server uses, through a small fetch/EventSource bridge.
// When the build sets SOCIAL_API (the Cloudflare Worker in worker/), the social routes and the signal agents' ledger go
// there instead, so every visitor shares one feed, one set of profiles, one points table and one agent track record;
// everything else still runs in the page.
import express, { Res, makeReq } from './shims/express.js';
import { startChain } from '../server/chain.js';
import { startBooks, readyBooks, pm } from '../server/polymarket.js';
import { startPerps } from '../server/hyperliquid.js';
import { startSignals } from '../server/signals.js';
import { api } from '../server/api.js';
import { social, marketBrief } from '../server/social.js';
import { mountMcp } from '../server/mcp.js';
import { flushSync } from '../server/store.js';

const app = express();
app.use('/api', (req, res, next) => {
  res.set('cache-control', 'no-store');
  next();
});
app.get('/health', (req, res) => res.json({ ok: true, books: pm.boards.length, at: Date.now() }));
app.use('/api/v1', api);
app.use('/api', social);
mountMcp(app);
app.use('/api', (req, res) => res.status(404).json({ error: 'not found' }));
app.use('/mcp', (req, res) => res.status(404).json({ error: 'not found' }));

const LOCAL = /^\/(api|mcp|health)(\/|\?|$)/;
const isLocal = (url) => typeof url === 'string' && LOCAL.test(url);

// The routes of server/social.js plus the signal ledger (see worker/index.js, which serves the same list).
const SOCIAL_API = /^off$/i.test(String(globalThis.ORAVIS_ENV?.SOCIAL_API || '').trim())
  ? ''
  : String(globalThis.ORAVIS_ENV?.SOCIAL_API || '').trim().replace(/\/+$/, '');
const SOCIAL = /^\/api\/(auth\/(nonce|verify|me|logout)|v1\/(feed|posts|follow|users|traders|profile|builders|links|proposals|duels|points|referral|checkin|signals|orvs|vote|holder-agents))(\/|\?|$)/;
const isSocial = (url) => Boolean(SOCIAL_API) && typeof url === 'string' && SOCIAL.test(url);
const AGENT_RUN = /^\/api\/v1\/agent(\?|$)/;

startChain();
startBooks();
startPerps();
// With the shared API, the Worker runs the signal agents (one ledger for every visitor); without it, the page does.
if (!SOCIAL_API) startSignals();
// The first answer waits (up to 20 s) for the first live book snapshot, so pages never render an empty market list.
const ready = readyBooks();
addEventListener('pagehide', () => flushSync());

function dispatch(req, res) {
  app.handle(req, res, (err) => {
    if (res.finished) return;
    if (err) {
      console.error('[oravis]', err);
      res.status(err.status || 500).json({ error: err.type === 'entity.parse.failed' ? 'invalid JSON body' : 'internal error' });
    } else {
      res.status(404).json({ error: 'not found' });
    }
  });
}

function headersOf(h) {
  if (!h) return {};
  if (h instanceof Headers) return Object.fromEntries(h.entries());
  if (Array.isArray(h)) return Object.fromEntries(h);
  return { ...h };
}

const realFetch = globalThis.fetch.bind(globalThis);

// The shared API does not poll the books, so the markets it names come back as { id, live: false }. The page has the
// live books, so those are filled in here before the app sees them.
function fillMarkets(node, depth = 0) {
  if (!node || typeof node !== 'object' || depth > 6) return;
  if (Array.isArray(node)) {
    for (const x of node) fillMarkets(x, depth + 1);
    return;
  }
  const m = node.market;
  if (m && typeof m === 'object' && m.id != null && m.live === false && !m.title) {
    const brief = marketBrief(m.id);
    if (brief?.live) node.market = brief;
  }
  for (const v of Object.values(node)) if (v && typeof v === 'object' && v !== node.market) fillMarkets(v, depth + 1);
}

async function socialFetch(url, init) {
  const res = await realFetch(SOCIAL_API + url, { ...init, mode: 'cors', credentials: 'omit' });
  if (!/json/.test(res.headers.get('content-type') || '')) return res;
  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return new Response(text, { status: res.status, headers: { 'content-type': 'application/json' } });
  }
  if (res.ok) {
    await ready;
    fillMarkets(data);
  }
  return new Response(JSON.stringify(data), { status: res.status, headers: { 'content-type': 'application/json' } });
}

globalThis.fetch = async function oravisFetch(input, init = {}) {
  const url = typeof input === 'string' ? input : input instanceof URL ? null : input?.url;
  if (isSocial(url)) return socialFetch(url, init);
  if (!isLocal(url)) return realFetch(input, init);
  const headers = headersOf(init.headers);
  let body;
  if (typeof init.body === 'string' && init.body.length) {
    try {
      body = JSON.parse(init.body);
    } catch {
      return new Response(JSON.stringify({ error: 'invalid JSON body' }), { status: 400, headers: { 'content-type': 'application/json' } });
    }
  }
  if (init.signal?.aborted) throw new DOMException('The operation was aborted.', 'AbortError');
  await ready;
  const req = makeReq({ method: init.method || 'GET', url, headers, body });
  const res = new Res();
  dispatch(req, res);
  await res.done;
  const status = res.statusCode;
  const empty = status === 204 || status === 205 || status === 304;
  const text = empty ? null : res.chunks.join('');
  if (SOCIAL_API && status === 200 && String(init.method || 'GET').toUpperCase() === 'POST' && AGENT_RUN.test(url)) creditAgentRun(headers, text);
  return new Response(text, { status, headers: res.headers });
};

// The agent desk answers here in the page, so the shared API cannot see the run: report it, so a signed-in wallet
// earns its agent points (the Worker applies the daily cap). Signed-out runs are not reported.
function creditAgentRun(headers, text) {
  const auth = headers.authorization || headers.Authorization;
  if (!auth) return;
  let intent;
  try {
    intent = JSON.parse(text).intent;
  } catch {
    return;
  }
  if (!intent) return;
  realFetch(`${SOCIAL_API}/api/v1/agent/run`, {
    method: 'POST',
    mode: 'cors',
    credentials: 'omit',
    headers: { authorization: auth, 'content-type': 'application/json' },
    body: JSON.stringify({ intent }),
  }).catch(() => {});
}

const RealEventSource = globalThis.EventSource;

/** EventSource for the in-page SSE route; any other URL gets the browser's own EventSource. */
class LocalEventSource extends EventTarget {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSED = 2;

  constructor(url, opts) {
    if (!isLocal(url)) return new RealEventSource(url, opts);
    super();
    this.url = url;
    this.withCredentials = false;
    this.readyState = 0;
    this.onopen = null;
    this.onmessage = null;
    this.onerror = null;
    this._buf = '';
    ready.then(() => this._open());
  }

  _open() {
    if (this.readyState === 2) return;
    this._req = makeReq({ method: 'GET', url: this.url, headers: { accept: 'text/event-stream' } });
    const res = new Res();
    res.onWrite = (chunk) => this._feed(chunk);
    this.readyState = 1;
    this._fire('open', new Event('open'));
    dispatch(this._req, res);
  }

  _feed(chunk) {
    this._buf += chunk;
    let cut;
    while ((cut = this._buf.indexOf('\n\n')) !== -1) {
      const block = this._buf.slice(0, cut);
      this._buf = this._buf.slice(cut + 2);
      let type = 'message';
      const data = [];
      for (const line of block.split('\n')) {
        if (line.startsWith(':')) continue;
        const i = line.indexOf(':');
        const field = i === -1 ? line : line.slice(0, i);
        const value = i === -1 ? '' : line.slice(i + 1).replace(/^ /, '');
        if (field === 'event') type = value;
        else if (field === 'data') data.push(value);
      }
      if (data.length) this._fire(type, new MessageEvent(type, { data: data.join('\n') }));
    }
  }

  _fire(type, ev) {
    // Listeners run after the current task, like real SSE delivery, so a page can attach them after construction.
    setTimeout(() => {
      if (this.readyState === 2) return;
      this.dispatchEvent(ev);
      const prop = this[`on${type}`];
      if (typeof prop === 'function') prop.call(this, ev);
    }, 0);
  }

  close() {
    if (this.readyState === 2) return;
    this.readyState = 2;
    this._req?.emit('close');
  }
}

globalThis.EventSource = LocalEventSource;
