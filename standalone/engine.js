// In-page Oravis server for the single-file build.
// The real server modules (live books, perps, chain, analytics, social, MCP) run here in the browser and pull
// straight from Polymarket, Hyperliquid and Robinhood Chain. The app's own calls to /api/*, /mcp and the SSE
// stream are answered by the same Express routes the Node server uses, through a small fetch/EventSource bridge.
import express, { Res, makeReq } from './shims/express.js';
import { startChain } from '../server/chain.js';
import { startBooks, readyBooks, pm } from '../server/polymarket.js';
import { startPerps } from '../server/hyperliquid.js';
import { startSignals } from '../server/signals.js';
import { api } from '../server/api.js';
import { social } from '../server/social.js';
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

startChain();
startBooks();
startPerps();
startSignals();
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
globalThis.fetch = async function oravisFetch(input, init = {}) {
  const url = typeof input === 'string' ? input : input instanceof URL ? null : input?.url;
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
  return new Response(empty ? null : res.chunks.join(''), { status, headers: res.headers });
};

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
