// Number, price and time formatting. Every absolute date and time is shown in UTC.
const isNum = (n) => typeof n === 'number' && Number.isFinite(n);

export function usd(n, d) {
  if (!isNum(n)) return '—';
  const a = Math.abs(n);
  const s = n < 0 ? '-' : '';
  if (a >= 1e9) return `${s}$${(a / 1e9).toFixed(d ?? 2)}B`;
  if (a >= 1e6) return `${s}$${(a / 1e6).toFixed(d ?? 2)}M`;
  if (a >= 1e3) return `${s}$${(a / 1e3).toFixed(d ?? 1)}K`;
  if (a >= 1) return `${s}$${a.toFixed(d ?? 2)}`;
  if (a === 0) return '$0';
  return `${s}$${a.toPrecision(3)}`;
}

export function usdFull(n, d = 2) {
  if (!isNum(n)) return '—';
  return (n < 0 ? '-$' : '$') + Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
}

/** Mark price for perps: adaptive precision. */
export function px(n) {
  if (!isNum(n)) return '—';
  const a = Math.abs(n);
  const d = a >= 1000 ? 1 : a >= 100 ? 2 : a >= 1 ? 3 : a >= 0.01 ? 5 : 7;
  return n.toLocaleString('en-US', { minimumFractionDigits: Math.min(d, 2), maximumFractionDigits: d });
}

/** Probability price in cents: 0.764 → 76.4¢ */
export function cents(p, d = 1) {
  if (!isNum(p)) return '—';
  const c = p * 100;
  if (c > 0 && c < 0.1) return '<0.1¢';
  return `${c.toFixed(d)}¢`;
}

export function pct(p, d = 0) {
  if (!isNum(p)) return '—';
  const v = p * 100;
  if (v > 0 && v < 1 && d === 0) return '<1%';
  if (v < 100 && v > 99 && d === 0) return '>99%';
  return `${v.toFixed(d)}%`;
}

/** Signed percent where input is already a percent number (e.g. -12.2). */
export function chg(v, d = 1) {
  if (!isNum(v)) return '—';
  return `${v > 0 ? '+' : ''}${v.toFixed(d)}%`;
}

export const chgClass = (v) => (!isNum(v) || v === 0 ? 'muted' : v > 0 ? 'up' : 'down');

export function num(n, d = 0) {
  if (!isNum(n)) return '—';
  return n.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
}

export function compact(n, d = 1) {
  if (!isNum(n)) return '—';
  const a = Math.abs(n);
  if (a >= 1e9) return `${(n / 1e9).toFixed(d)}B`;
  if (a >= 1e6) return `${(n / 1e6).toFixed(d)}M`;
  if (a >= 1e3) return `${(n / 1e3).toFixed(d)}K`;
  return num(n, a < 10 && n % 1 ? 2 : 0);
}

export const mult = (x, d = 2) => (isNum(x) ? `${x.toFixed(d)}x` : '—');
export const bps = (x) => (isNum(x) ? `${x.toFixed(0)} bps` : '—');

export function shortAddr(a, n = 4) {
  if (!a) return '';
  return a.length > 2 * n + 4 ? `${a.slice(0, n + 2)}…${a.slice(-n)}` : a;
}

const ts = (t) => (typeof t === 'number' ? (t < 1e12 ? t * 1000 : t) : new Date(t).getTime());

export function ago(t) {
  const ms = Date.now() - ts(t);
  if (!Number.isFinite(ms)) return '—';
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 5) return 'now';
  if (s < 60) return `${s}s ago`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h}h ago`;
  return `${Math.round(h / 24)}d ago`;
}

/** Time remaining until an end date: "2h left", "37d left", "Ended". */
export function left(end) {
  if (!end) return '';
  const ms = ts(end) - Date.now();
  if (!Number.isFinite(ms)) return '';
  if (ms <= 0) return 'Ended';
  const m = Math.floor(ms / 60000);
  if (m < 60) return `${Math.max(1, m)}m left`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h left`;
  return `${Math.floor(h / 24)}d left`;
}

/** "Dec 21, 17:00 UTC" (or "Dec 21, 2026" with withTime=false). Always UTC. */
export function dateUTC(t, withTime = true) {
  const d = new Date(ts(t));
  if (Number.isNaN(d.getTime())) return '—';
  if (!withTime) return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
  return `${d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })}, ${d.toISOString().slice(11, 16)} UTC`;
}
/** Kept for older call sites: identical to dateUTC. */
export const dateLocal = dateUTC;

/** UTC calendar day key and label, for grouping by date. */
export const dayKeyUTC = (t) => new Date(ts(t)).toISOString().slice(0, 10);
export const dayLabelUTC = (t) => new Date(ts(t)).toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric', timeZone: 'UTC' });
export const hhmmUTC = (t) => `${new Date(ts(t)).toISOString().slice(11, 16)} UTC`;

export function timeUTC(t) {
  const d = new Date(ts(t));
  if (Number.isNaN(d.getTime())) return '—';
  return `${d.toISOString().slice(11, 19)} UTC`;
}

export const gwei = (g) => (isNum(g) ? `${g < 0.01 ? g.toFixed(4) : g.toFixed(3)} gwei` : '—');

export function eth(wei) {
  const v = Number(wei) / 1e18;
  if (!Number.isFinite(v)) return '—';
  return `${v === 0 ? '0' : v < 0.0001 ? v.toExponential(2) : v.toFixed(v < 1 ? 5 : 4)} ETH`;
}

export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
