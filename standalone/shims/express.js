// A small in-browser stand-in for the parts of Express that the Oravis server uses:
// routers with path params, middleware, error handlers, mounting, and the req/res helpers.
// The single-file build runs the real server routes through it, in the page itself, and the Cloudflare Worker in
// worker/ runs the social routes through it too.

function pathRx(path) {
  const keys = [];
  const src = path
    .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
    .replace(/:(\w+)/g, (_, k) => {
      keys.push(k);
      return '([^/]+)';
    })
    .replace(/\*/g, '.*');
  return { rx: new RegExp(`^${src}/?$`, 'i'), keys };
}

const under = (path, prefix) => !prefix || prefix === '/' || path === prefix || path.startsWith(`${prefix}/`);

class Router {
  constructor() {
    this.stack = [];
    this.settings = {};
  }

  use(a, ...fns) {
    const prefix = typeof a === 'string' ? a.replace(/\/+$/, '') : '';
    if (typeof a !== 'string') fns.unshift(a);
    for (const fn of fns) this.stack.push({ kind: 'use', prefix, fn });
    return this;
  }

  route(method, path, handlers) {
    this.stack.push({ kind: 'route', method, ...pathRx(path), handlers });
    return this;
  }

  get(path, ...h) { return this.route('GET', path, h); }
  post(path, ...h) { return this.route('POST', path, h); }
  put(path, ...h) { return this.route('PUT', path, h); }
  patch(path, ...h) { return this.route('PATCH', path, h); }
  delete(path, ...h) { return this.route('DELETE', path, h); }
  all(path, ...h) { return this.route('ALL', path, h); }
  set(k, v) { this.settings[k] = v; return this; }
  disable(k) { this.settings[k] = false; return this; }

  /** Run req through this router's stack; `done(err)` is called when nothing here ended the response. */
  handle(req, res, done) {
    let i = 0;
    const next = (err) => {
      if (res.finished) return undefined;
      const layer = this.stack[i++];
      if (!layer) return done(err);
      try {
        if (layer.kind === 'use') {
          if (!under(req.path, layer.prefix)) return next(err);
          const { fn } = layer;
          if (fn instanceof Router) {
            const saved = { path: req.path, baseUrl: req.baseUrl };
            req.path = req.path.slice(layer.prefix.length) || '/';
            req.baseUrl = saved.baseUrl + layer.prefix;
            return fn.handle(req, res, (e) => {
              req.path = saved.path;
              req.baseUrl = saved.baseUrl;
              return next(e);
            });
          }
          if (err) return fn.length === 4 ? Promise.resolve(fn(err, req, res, next)).catch(next) : next(err);
          if (fn.length === 4) return next();
          return Promise.resolve(fn(req, res, next)).catch(next);
        }
        if (err) return next(err);
        if (layer.method !== 'ALL' && layer.method !== req.method) return next();
        const m = req.path.match(layer.rx);
        if (!m) return next();
        req.params = Object.fromEntries(layer.keys.map((k, j) => [k, decodeURIComponent(m[j + 1])]));
        let j = 0;
        const step = (e) => {
          if (e) return next(e === 'route' ? undefined : e);
          const h = layer.handlers[j++];
          if (!h) return next();
          try {
            return Promise.resolve(h(req, res, step)).catch(next);
          } catch (ex) {
            return next(ex);
          }
        };
        return step();
      } catch (e) {
        return next(e);
      }
    };
    return next();
  }
}

/** Response object: collects status, headers and body; SSE routes stream through onWrite. */
export class Res {
  constructor() {
    this.statusCode = 200;
    this.headers = {};
    this.chunks = [];
    this.finished = false;
    this.headersSent = false;
    this.onWrite = null;
    this.done = new Promise((resolve) => (this._resolve = resolve));
  }

  status(code) { this.statusCode = code; return this; }
  sendStatus(code) { this.statusCode = code; return this.end(); }

  set(k, v) {
    if (typeof k === 'object') for (const [a, b] of Object.entries(k)) this.headers[a.toLowerCase()] = String(b);
    else this.headers[k.toLowerCase()] = String(v);
    return this;
  }

  setHeader(k, v) { return this.set(k, v); }
  header(k, v) { return this.set(k, v); }
  get(k) { return this.headers[k.toLowerCase()]; }
  getHeader(k) { return this.get(k); }

  type(t) {
    const map = { html: 'text/html; charset=utf-8', json: 'application/json', text: 'text/plain; charset=utf-8' };
    return this.set('content-type', map[t] || t);
  }

  json(o) {
    if (!this.headers['content-type']) this.set('content-type', 'application/json');
    return this.end(JSON.stringify(o));
  }

  send(b) {
    if (b !== null && typeof b === 'object') return this.json(b);
    return this.end(b === undefined ? '' : String(b));
  }

  flushHeaders() { this.headersSent = true; }

  write(chunk) {
    this.headersSent = true;
    if (this.onWrite) this.onWrite(String(chunk));
    else this.chunks.push(String(chunk));
    return true;
  }

  end(b) {
    if (this.finished) return this;
    if (b !== undefined && b !== null && b !== '') this.chunks.push(String(b));
    this.finished = true;
    this.headersSent = true;
    this._resolve();
    return this;
  }
}

/** Request object built from a fetch() call or an EventSource URL. */
export function makeReq({ method = 'GET', url, headers = {}, body }) {
  const u = new URL(url, 'http://oravis.local');
  const h = {};
  for (const [k, v] of Object.entries(headers)) h[k.toLowerCase()] = String(v);
  const listeners = {};
  return {
    method: method.toUpperCase(),
    url: u.pathname + u.search,
    originalUrl: u.pathname + u.search,
    path: u.pathname,
    baseUrl: '',
    query: Object.fromEntries(u.searchParams),
    params: {},
    headers: h,
    body: body === undefined ? {} : body,
    ip: '127.0.0.1',
    ips: [],
    protocol: globalThis.location?.protocol === 'https:' ? 'https' : 'http',
    get(name) { return h[String(name).toLowerCase()]; },
    header(name) { return h[String(name).toLowerCase()]; },
    on(ev, fn) { (listeners[ev] ||= []).push(fn); return this; },
    emit(ev) { for (const fn of listeners[ev] || []) fn(); },
  };
}

function express() {
  return new Router();
}
express.Router = () => new Router();
// Bodies arrive already parsed by the fetch bridge.
express.json = () => (req, res, next) => next();
express.static = () => (req, res, next) => next();

export { Router };
export default express;
