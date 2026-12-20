// Shared client state: server status, the live SSE tick, the wallet session, and a fetch helper.
const listeners = new Map();
const SESSION_KEY = 'oravis.session';

export const state = {
  status: null, // /api/v1/status (brand, chain, engine, intents…)
  live: null, // latest SSE tick
  liveOk: false,
  wallet: { address: null, chainId: null, provider: null, name: null },
  session: loadSession(), // { token, address }
  user: null, // public profile of the signed-in wallet
  ghost: localStorage.getItem('oravis.ghost') === '1',
};

function loadSession() {
  try {
    const s = JSON.parse(localStorage.getItem(SESSION_KEY) || 'null');
    return s && s.token && s.address ? s : null;
  } catch {
    return null;
  }
}

export function setSession(s) {
  state.session = s;
  if (s) localStorage.setItem(SESSION_KEY, JSON.stringify(s));
  else localStorage.removeItem(SESSION_KEY);
  emit('session', s);
}

export function sub(evt, fn) {
  if (!listeners.has(evt)) listeners.set(evt, new Set());
  listeners.get(evt).add(fn);
  return () => listeners.get(evt)?.delete(fn);
}

export function emit(evt, data) {
  for (const fn of listeners.get(evt) || []) {
    try { fn(data); } catch (e) { console.error(`[${evt}]`, e); }
  }
}

export class ApiError extends Error {
  constructor(message, status) { super(message); this.status = status; }
}

/** JSON fetch against our own API. Adds the session bearer token when signed in. */
export async function api(path, { method = 'GET', body, signal, timeout = 25000 } = {}) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeout);
  if (signal) signal.addEventListener('abort', () => ctrl.abort(), { once: true });
  const headers = { accept: 'application/json' };
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (state.session?.token) headers.authorization = `Bearer ${state.session.token}`;
  let res;
  try {
    res = await fetch(path.startsWith('/') ? path : `/api/v1/${path}`, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined, signal: ctrl.signal });
  } catch (e) {
    clearTimeout(t);
    throw new ApiError(e.name === 'AbortError' ? 'Request timed out' : 'Network error — check your connection', 0);
  }
  clearTimeout(t);
  let data = null;
  try { data = await res.json(); } catch { /* non-JSON */ }
  if (res.status === 401 && state.session) {
    setSession(null);
    state.user = null;
    emit('user', null);
  }
  if (!res.ok) throw new ApiError(data?.error || `Request failed (${res.status})`, res.status);
  return data;
}

export async function loadStatus() {
  state.status = await api('status');
  state.live = state.status;
  emit('status', state.status);
  emit('tick', state.live);
  return state.status;
}

let es = null;
let retry = 0;
export function connectLive() {
  if (es) return;
  es = new EventSource('/api/v1/stream');
  es.addEventListener('tick', (e) => {
    try {
      state.live = JSON.parse(e.data);
      state.liveOk = true;
      retry = 0;
      emit('tick', state.live);
    } catch { /* ignore */ }
  });
  es.onerror = () => {
    state.liveOk = false;
    emit('live-down');
    if (es.readyState === EventSource.CLOSED) {
      es = null;
      setTimeout(connectLive, Math.min(15000, 1000 * 2 ** retry++));
    }
  };
}

export async function refreshUser() {
  if (!state.session) {
    state.user = null;
    emit('user', null);
    return null;
  }
  try {
    const { user } = await api('/api/auth/me');
    state.user = user;
    if (!user) setSession(null);
  } catch {
    /* keep the session; network hiccup */
  }
  emit('user', state.user);
  return state.user;
}

export function setGhost(on) {
  state.ghost = on;
  localStorage.setItem('oravis.ghost', on ? '1' : '0');
  document.documentElement.classList.toggle('ghost', on);
  emit('ghost', on);
}

/** The address the app should treat as "me": signed-in session first, else connected wallet. */
export const me = () => state.session?.address || state.wallet.address || null;
