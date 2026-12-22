// History-API router with lazily loaded page modules. Each page exports
//   default async function render(root, { params, query, path }) -> optional cleanup()
// and an optional `title`.
import { emit } from './store.js';

const ROUTES = [
  ['/', 'home'],
  ['/feed', 'feed'],
  ['/stake', 'stake'],
  ['/markets', 'markets'],
  ['/markets/:id', 'market'],
  ['/agents', 'agents'],
  ['/vault', 'vault'],
  ['/portfolio', 'portfolio'],
  ['/hunt', 'hunt'],
  ['/arbitrage', 'arbitrage'],
  ['/range', 'range'],
  ['/hedge', 'hedge'],
  ['/builders', 'builders'],
  ['/profile', 'profile'],
  ['/trader/:address', 'trader'],
  ['/leaderboard', 'leaderboard'],
  ['/makers', 'makers'],
  ['/points', 'points'],
  ['/vote', 'vote'],
  ['/create', 'create'],
  ['/mcp', 'mcp'],
  ['/developers', 'developers'],
  ['/duels', 'duels'],
  ['/precompiles', 'studio'],
  ['/dark-pool', 'soon'],
  ['/zero-loss', 'soon'],
  ['/privacy', 'soon'],
  ['/x/:slug', 'xlink'],
].map(([pattern, page]) => {
  const keys = [];
  const rx = new RegExp(`^${pattern.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; })}/?$`);
  return { pattern, page, rx, keys };
});

const REDIRECTS = { '/docs': '/developers', '/app': '/markets', '/feeds': '/feed', '/whales': '/hunt', '/studio': '/create' };

let root;
let cleanup = null;
let seq = 0;
let current = '';
let shown = '';

// The single-file build routes on the URL hash (#/markets?x=1), since a file:// page cannot rewrite its path.
export const HASH = Boolean(globalThis.ORAVIS_STANDALONE);

// Links shared while useoravis.app was the static build look like /#/markets. On the Node server, open them at
// their real path before anything reads the URL.
if (!HASH && typeof location !== 'undefined' && location.hash.startsWith('#/')) {
  history.replaceState(history.state ?? null, '', location.hash.slice(1) || '/');
}

function here() {
  if (!HASH) return { pathname: location.pathname, search: location.search, hash: location.hash };
  let raw = location.hash.replace(/^#/, '');
  try { raw = decodeURI(raw); } catch { /* keep the raw hash */ }
  raw = raw || '/';
  const u = new URL(raw.startsWith('/') ? raw : `/${raw}`, 'http://app.local');
  return { pathname: u.pathname, search: u.search, hash: u.hash };
}

/** Current app path and query string, the same in both routing modes. */
export const routePath = () => here().pathname;
export const routeSearch = () => here().search;

/** Absolute, shareable URL for an app path such as /points?ref=X. */
export const appUrl = (to) => (HASH ? `${location.href.split('#')[0]}#${to}` : `${location.origin}${to}`);

/** Base URL that outside clients use for the REST and MCP endpoints. */
export const apiOrigin = () => {
  if (!HASH) return location.origin;
  const env = globalThis.ORAVIS_ENV || {};
  return (env.API_ORIGIN || env.PUBLIC_URL || 'https://useoravis.app').replace(/\/+$/, '');
};

/** True when the docs point at a Node server on this machine because no public one is deployed yet. */
export const apiIsLocal = () => HASH && /^https?:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/.test(apiOrigin());

function setUrl(next, replace) {
  history[replace ? 'replaceState' : 'pushState'](history.state ?? {}, '', HASH ? `#${next}` : next);
}

export function match(path) {
  for (const r of ROUTES) {
    const m = path.match(r.rx);
    if (m) return { page: r.page, params: Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])])) };
  }
  return { page: 'notfound', params: {} };
}

export function navigate(to, { replace = false } = {}) {
  const base = HASH ? 'http://app.local' : location.origin;
  const url = new URL(to, base);
  if (url.origin !== base) { location.href = to; return; }
  const next = url.pathname + url.search + url.hash;
  const cur = here();
  if (next === cur.pathname + cur.search + cur.hash && !replace) { window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
  setUrl(next, replace);
  render(true);
}

/** Update the query string without re-rendering the page. */
export function setQuery(params) {
  const cur = here();
  const url = new URL(cur.pathname + cur.search + cur.hash, 'http://app.local');
  for (const [k, v] of Object.entries(params)) {
    if (v === null || v === undefined || v === '') url.searchParams.delete(k);
    else url.searchParams.set(k, v);
  }
  history.replaceState(history.state, '', (HASH ? '#' : '') + url.pathname + url.search + url.hash);
  shown = url.pathname + url.search;
}

export const currentPath = () => current;

async function render(scrollTop) {
  const id = ++seq;
  const cur = here();
  let path = cur.pathname.replace(/\/+$/, '') || '/';
  if (REDIRECTS[path]) {
    setUrl(REDIRECTS[path] + cur.search, true);
    path = REDIRECTS[path];
  }
  const { page, params } = match(path);
  const query = Object.fromEntries(new URLSearchParams(cur.search));
  shown = path + cur.search;
  if (cleanup) {
    try { cleanup(); } catch (e) { console.error(e); }
    cleanup = null;
  }
  current = path;
  emit('route', { path, page, params, query });
  let mod;
  try {
    mod = await import(`../pages/${page}.js`);
  } catch (e) {
    console.error(e);
    if (id !== seq) return;
    root.innerHTML = `<div class="page"><div class="card pad empty">Could not load this page. Check your connection and <a href="${HASH ? location.href : location.pathname}" onclick="location.reload();return false" style="text-decoration:underline">reload</a>.</div></div>`;
    return;
  }
  if (id !== seq) return;
  root.innerHTML = '';
  root.dataset.page = page;
  if (scrollTop) window.scrollTo(0, 0);
  const t = typeof mod.title === 'function' ? mod.title(params) : mod.title;
  document.title = t ? `${t} · Oravis` : 'Oravis · Agentic Prediction Markets';
  try {
    const c = await mod.default(root, { params, query, path, isCurrent: () => id === seq });
    if (id !== seq) { if (typeof c === 'function') c(); return; }
    cleanup = typeof c === 'function' ? c : null;
  } catch (e) {
    console.error(e);
    if (id !== seq) return;
    root.innerHTML = `<div class="page"><div class="card pad empty">Something went wrong rendering this page: ${String(e.message || e).replace(/</g, '&lt;')}</div></div>`;
  }
}

export function startRouter(el) {
  root = el;
  const appHref = (a) => {
    const href = a.getAttribute('href');
    if (!href || !href.startsWith('/') || href.startsWith('//') || href.startsWith('/api/') || href === '/mcp/raw') return null;
    return href;
  };
  document.addEventListener('click', (e) => {
    if (e.defaultPrevented || e.button !== 0) return;
    const a = e.target.closest('a[href]');
    if (!a || a.hasAttribute('download') || a.dataset.external !== undefined) return;
    const href = appHref(a);
    if (!href) return;
    // In hash mode an app path like /markets is not a real file, so new-tab opens get the hash URL.
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || a.target === '_blank') {
      if (HASH) { e.preventDefault(); window.open(appUrl(href), '_blank', 'noopener'); }
      return;
    }
    e.preventDefault();
    navigate(href);
  });
  if (HASH) {
    document.addEventListener('auxclick', (e) => {
      const a = e.button === 1 && e.target.closest('a[href]');
      const href = a && appHref(a);
      if (href) { e.preventDefault(); window.open(appUrl(href), '_blank', 'noopener'); }
    });
    // Typing a new #/path or following an outside hash link; history steps are handled by popstate.
    window.addEventListener('hashchange', () => { const c = here(); if ((c.pathname.replace(/\/+$/, '') || '/') + c.search !== shown) render(true); });
  }
  window.addEventListener('popstate', () => render(false));
  render(false);
}
