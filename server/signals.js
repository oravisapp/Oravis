// Agent signal ledger: rule-based calls generated from live books, marked to market and settled on resolution.
import { db, save, id } from './store.js';
import { pm, getMarketRemote } from './polymarket.js';
import { logger, usd } from './util.js';

const log = logger('signals');
const MAX_OPEN = 40;

function sidePrice(m, side) {
  if (side === 0) return Number.isFinite(m.bestAsk) ? m.bestAsk : m.prices[0];
  return Number.isFinite(m.bestBid) ? 1 - m.bestBid : m.prices[1];
}

function thesis(b, m, side, kind) {
  const name = m.yesNo ? (side === 0 ? 'YES' : 'NO') : m.outcomes[side];
  const px = (sidePrice(m, side) * 100).toFixed(1);
  const spread = Number.isFinite(m.spread) ? `${Math.round(m.spread * 1e4)} bps spread` : 'a live book';
  // change24 is outcome 0's move; flip it for side 1 so the copy matches the side being called.
  const mv = side === 0 ? m.change24 : -m.change24;
  const move = (mv * 100).toFixed(1);
  if (kind === 'momentum') {
    return {
      headline: `${mv > 0 ? 'Ride' : 'Fade into'} ${name} momentum at ${px}¢`,
      body: `${name} trades at ${px}¢ with ${spread} and ${usd(m.liquidity)} resting liquidity. Price moved ${mv > 0 ? '+' : ''}${move}¢ over 24h on ${usd(m.vol24)} volume, so flow is still leaning ${mv > 0 ? 'into' : 'away from'} this side.`,
      risk: 'Momentum calls reverse fast near resolution; size small and respect the book depth.',
    };
  }
  return {
    headline: `Back ${name} favorite at ${px}¢`,
    body: `${name} is the market favorite at ${px}¢ with ${spread}, ${usd(m.vol24)} 24h volume and ${usd(m.liquidity)} depth. Tight books on heavy volume usually price favorites efficiently, leaving a small carry into settlement.`,
    risk: 'Favorites lose often enough to matter; the implied probability is the real risk.',
  };
}

export function generateSignals() {
  const open = db.signals.filter((s) => s.status === 'open');
  if (open.length >= MAX_OPEN) return 0;
  const taken = new Set(open.map((s) => s.marketId));
  const pool = pm.boards.filter((b) => !b.ended && (b.type === 'match' || b.type === 'binary') && b.liquidity >= 20000 && b.vol24 >= 40000);
  const picks = [];
  for (const b of pool) {
    const m = b.markets[0];
    if (taken.has(m.id)) continue;
    if (Math.abs(m.change24) >= 0.06) {
      const side = m.change24 > 0 ? 0 : 1;
      const p = sidePrice(m, side);
      if (p > 0.08 && p < 0.92) picks.push({ b, m, side, kind: 'momentum' });
    } else {
      const side = m.prices[0] >= m.prices[1] ? 0 : 1;
      const p = sidePrice(m, side);
      if (p >= 0.58 && p <= 0.8 && Number.isFinite(m.spread) && m.spread <= 0.02) picks.push({ b, m, side, kind: 'favorite' });
    }
    if (picks.length >= 4) break;
  }
  for (const { b, m, side, kind } of picks) {
    const entry = sidePrice(m, side);
    const t = thesis(b, m, side, kind);
    db.signals.unshift({
      id: id(6), marketId: m.id, boardId: b.id, title: b.title, category: b.category, league: b.league, image: b.image,
      side, sideLabel: m.yesNo ? (side === 0 ? 'YES' : 'NO') : m.outcomes[side], kind, entry, mark: entry,
      ...t, vol24: m.vol24, liquidity: m.liquidity, status: 'open', createdAt: Date.now(), endDate: m.endDate, conviction: kind === 'momentum' ? 'HIGH' : 'MED',
    });
  }
  if (db.signals.length > 300) db.signals.length = 300;
  if (picks.length) save();
  return picks.length;
}

export async function markSignals() {
  let changed = false;
  for (const s of db.signals.filter((x) => x.status === 'open')) {
    let m = pm.markets.get(s.marketId);
    if (!m) {
      try {
        m = await getMarketRemote(s.marketId);
      } catch {
        continue;
      }
    }
    const px = m.prices[s.side];
    if (Number.isFinite(px)) {
      s.mark = px;
      changed = true;
    }
    const resolved = (px >= 0.995 || px <= 0.005) && (!m.acceptingOrders || (m.endDate && new Date(m.endDate) < new Date()));
    if (resolved) {
      s.status = 'resolved';
      s.won = px >= 0.995;
      s.mark = s.won ? 1 : 0;
      s.resolvedAt = Date.now();
    }
  }
  if (changed) save();
}

/** Open calls marked to the latest cached book price (the stored mark refreshes every 5 minutes). */
export function liveSignal(s) {
  if (s.status !== 'open') return s;
  const px = pm.markets.get(s.marketId)?.prices[s.side];
  return Number.isFinite(px) ? { ...s, mark: px } : s;
}

function statsOf(list) {
  const ret = (s) => (s.mark - s.entry) / s.entry;
  const resolved = list.filter((s) => s.status === 'resolved');
  return {
    calls: list.length,
    open: list.filter((s) => s.status === 'open').length,
    resolved: resolved.length,
    avgReturn: list.length ? (list.reduce((a, x) => a + ret(x), 0) / list.length) * 100 : 0,
    winRate: resolved.length ? (resolved.filter((s) => s.won).length / resolved.length) * 100 : null,
  };
}

export function signalStats() {
  const all = db.signals.map(liveSignal);
  const kinds = [...new Set(all.map((s) => s.kind).filter(Boolean))];
  return { ...statsOf(all), byKind: Object.fromEntries(kinds.map((k) => [k, statsOf(all.filter((s) => s.kind === k))])) };
}

export function startSignals() {
  const tick = async () => {
    try {
      if (pm.boards.length) generateSignals();
      await markSignals();
    } catch (e) {
      log('tick failed', e.message);
    }
  };
  setTimeout(tick, 8000);
  setInterval(tick, 5 * 60e3);
}
