// Shared helpers: resilient fetch, small caches, concurrency limits, number formatting.

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function fetchJSON(url, { method = 'GET', body, timeout = 15000, retries = 2, headers = {} } = {}) {
  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeout);
    try {
      const res = await fetch(url, {
        method,
        signal: ctrl.signal,
        headers: {
          accept: 'application/json',
          // Browsers refuse a custom user-agent on cross-origin calls (CORS preflight), so only Node sends one.
          ...(typeof window === 'undefined' ? { 'user-agent': 'oravis-terminal/1.0' } : {}),
          ...(body ? { 'content-type': 'application/json' } : {}),
          ...headers,
        },
        body: body ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined,
      });
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        const err = new Error(`HTTP ${res.status} ${url.slice(0, 120)} ${text.slice(0, 160)}`);
        err.status = res.status;
        if (res.status >= 400 && res.status < 500 && res.status !== 429) throw err;
        lastErr = err;
      } else {
        return await res.json();
      }
    } catch (e) {
      lastErr = e;
      if (e.status && e.status >= 400 && e.status < 500 && e.status !== 429) throw e;
    } finally {
      clearTimeout(t);
    }
    // Rate limits (429) get a longer pause than network blips before the next try.
    if (attempt < retries) await sleep((lastErr?.status === 429 ? 1500 : 400) * (attempt + 1) + Math.random() * 300);
  }
  throw lastErr;
}

// Memoize async producers for `ttl` ms, deduplicating concurrent callers.
// swr: serve a value up to 3x ttl old while one refresh runs in the background.
export function cached(ttl, producer, { swr = false } = {}) {
  const store = new Map();
  return async (key = '_', ...args) => {
    const hit = store.get(key);
    const now = Date.now();
    if (hit && hit.value !== undefined && now - hit.at < ttl) return hit.value;
    const stale = swr && hit && hit.value !== undefined && now - hit.at < ttl * 3 ? hit.value : undefined;
    if (hit && hit.pending) return stale !== undefined ? stale : hit.pending;
    const pending = producer(key, ...args)
      .then((value) => {
        store.set(key, { value, at: Date.now() });
        if (store.size > 2000) store.delete(store.keys().next().value);
        return value;
      })
      .catch((e) => {
        if (hit && hit.value !== undefined) {
          store.set(key, { value: hit.value, at: hit.at });
          return hit.value;
        }
        store.delete(key);
        throw e;
      });
    store.set(key, { ...(hit || {}), pending });
    if (stale !== undefined) {
      pending.catch(() => {});
      return stale;
    }
    return pending;
  };
}

export async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let i = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) {
      const idx = i++;
      try {
        out[idx] = await fn(items[idx], idx);
      } catch (e) {
        out[idx] = undefined;
      }
    }
  });
  await Promise.all(workers);
  return out;
}

export const num = (v, d = 0) => {
  const n = typeof v === 'string' ? parseFloat(v) : v;
  return Number.isFinite(n) ? n : d;
};

export const parseArr = (v) => {
  if (Array.isArray(v)) return v;
  try {
    const a = JSON.parse(v || '[]');
    return Array.isArray(a) ? a : [];
  } catch {
    return [];
  }
};

export function usd(n, digits = 2) {
  const a = Math.abs(n);
  const s = n < 0 ? '-' : '';
  if (a >= 1e9) return `${s}$${(a / 1e9).toFixed(2)}B`;
  if (a >= 1e6) return `${s}$${(a / 1e6).toFixed(2)}M`;
  if (a >= 1e3) return `${s}$${(a / 1e3).toFixed(1)}K`;
  return `${s}$${a.toFixed(digits)}`;
}

export const cents = (p) => `${(p * 100).toFixed(1)}¢`;

export const isAddress = (a) => typeof a === 'string' && /^0x[0-9a-fA-F]{40}$/.test(a);

export const shortAddr = (a) => (a ? `${a.slice(0, 6)}...${a.slice(-4)}` : '');

// Standard normal CDF (Abramowitz-Stegun approximation).
export function normCdf(x) {
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const d = 0.3989423 * Math.exp((-x * x) / 2);
  const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return x > 0 ? 1 - p : p;
}

export function logger(scope) {
  return (...a) => console.log(new Date().toISOString(), `[${scope}]`, ...a);
}
