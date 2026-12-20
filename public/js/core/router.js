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

export function match(path) {
  for (const r of ROUTES) {
    const m = path.match(r.rx);
    if (m) return { page: r.page, params: Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])])) };
  }
  return { page: 'notfound', params: {} };
}

export function navigate(to, { replace = false } = {}) {
  const url = new URL(to, location.origin);
  if (url.origin !== location.origin) { location.href = to; return; }
  const next = url.pathname + url.search + url.hash;
  if (next === location.pathname + location.search + location.hash && !replace) { window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
  history[replace ? 'replaceState' : 'pushState']({}, '', next);
  render(true);
}

/** Update the query string without re-rendering the page. */
export function setQuery(params) {
  const url = new URL(location.href);
  for (const [k, v] of Object.entries(params)) {
    if (v === null || v === undefined || v === '') url.searchParams.delete(k);
    else url.searchParams.set(k, v);
  }
  history.replaceState(history.state, '', url.pathname + url.search + url.hash);
}

export const currentPath = () => current;

async function render(scrollTop) {
  const id = ++seq;
  let path = location.pathname.replace(/\/+$/, '') || '/';
  if (REDIRECTS[path]) {
    history.replaceState({}, '', REDIRECTS[path] + location.search);
    path = REDIRECTS[path];
  }
  const { page, params } = match(path);
  const query = Object.fromEntries(new URLSearchParams(location.search));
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
    root.innerHTML = `<div class="page"><div class="card pad empty">Could not load this page. Check your connection and <a href="${location.pathname}" style="text-decoration:underline">reload</a>.</div></div>`;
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
  document.addEventListener('click', (e) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = e.target.closest('a[href]');
    if (!a || a.target === '_blank' || a.hasAttribute('download') || a.dataset.external !== undefined) return;
    const href = a.getAttribute('href');
    if (!href.startsWith('/') || href.startsWith('//') || href.startsWith('/api/') || href === '/mcp/raw') return;
    e.preventDefault();
    navigate(href);
  });
  window.addEventListener('popstate', () => render(false));
  render(false);
}
