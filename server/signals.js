// Agent signal ledger: rule-based calls generated from live books, marked to market and settled on resolution.
// The Node server and the single-file build run it on their own polled books (startSignals). The Cloudflare Worker
// polls nothing, so it reads the top books upstream every 5 minutes and passes them in (see worker/hub.js).
import { db, save, id } from './store.js';
import { pm, getMarketsRemote } from './polymarket.js';
import { logger, usd } from './util.js';
import { orvsLive, refreshHoldings, SIGNAL_DELAY_MIN, AGENT_LIMITS } from './orvs.js';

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

/** Publishes up to 4 new calls from `boards` (default: the polled books). Returns how many were published. */
export function generateSignals(boards = pm.boards) {
  const open = db.signals.filter((s) => s.status === 'open' && !s.agentId);
  if (open.length >= MAX_OPEN) return 0;
  const taken = new Set(open.map((s) => s.marketId));
  const pool = boards.filter((b) => !b.ended && (b.type === 'match' || b.type === 'binary') && b.liquidity >= 20000 && b.vol24 >= 40000);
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

/**
 * Holder agents ($ORVS): each published agent runs the house rules with its owner's filters. `active(owner)` says
 * whether the owner still holds the holder minimum. Returns how many calls were published.
 */
export function generateHolderSignals(boards = pm.boards, active = () => false) {
  let published = 0;
  for (const a of db.orvs?.agents || []) {
    if (a.removed || !active(a.owner)) continue;
    const open = db.signals.filter((x) => x.status === 'open' && x.agentId === a.id);
    if (open.length >= AGENT_LIMITS.openCalls) continue;
    const taken = new Set(open.map((x) => x.marketId));
    const room = Math.min(AGENT_LIMITS.perTick, AGENT_LIMITS.openCalls - open.length);
    const picks = [];
    for (const b of boards) {
      if (picks.length >= room) break;
      if (b.ended || !(b.type === 'match' || b.type === 'binary') || b.liquidity < a.minLiquidity || b.vol24 < 5000) continue;
      if (a.category !== 'All' && b.category !== a.category) continue;
      const m = b.markets[0];
      if (!m || taken.has(m.id)) continue;
      if (a.strategy === 'momentum') {
        if (!(Math.abs(m.change24) >= a.move / 100)) continue;
        const side = m.change24 > 0 ? 0 : 1;
        const p = sidePrice(m, side);
        if (p > 0.08 && p < 0.92) picks.push({ b, m, side });
      } else {
        const side = m.prices[0] >= m.prices[1] ? 0 : 1;
        const p = sidePrice(m, side);
        if (p >= a.band[0] / 100 && p <= a.band[1] / 100 && Number.isFinite(m.spread) && m.spread <= 0.03) picks.push({ b, m, side });
      }
    }
    for (const { b, m, side } of picks) {
      const entry = sidePrice(m, side);
      db.signals.unshift({
        id: id(6), marketId: m.id, boardId: b.id, title: b.title, category: b.category, league: b.league, image: b.image,
        side, sideLabel: m.yesNo ? (side === 0 ? 'YES' : 'NO') : m.outcomes[side], kind: a.strategy, entry, mark: entry,
        ...thesis(b, m, side, a.strategy), vol24: m.vol24, liquidity: m.liquidity, status: 'open', createdAt: Date.now(), endDate: m.endDate,
        conviction: a.strategy === 'momentum' ? 'HIGH' : 'MED', agentId: a.id, agentName: a.name, owner: a.owner,
      });
      published++;
    }
  }
  if (db.signals.length > 400) db.signals.length = 400;
  if (published) save();
  return published;
}

/** Owners of published holder agents who still hold the holder minimum, read in one batch. */
export async function activeAgentOwners() {
  const owners = (db.orvs?.agents || []).filter((a) => !a.removed).map((a) => a.owner);
  if (!orvsLive() || !owners.length) return () => false;
  const read = await refreshHoldings(owners);
  return (o) => Boolean(read.get(o)?.holder);
}

/**
 * Marks open calls to the latest price and settles the ones whose market resolved. Prices come from `lookup`
 * (default: the polled books); calls it does not cover are read upstream in one batch. Returns how many changed.
 */
export async function markSignals({ lookup = pm.markets } = {}) {
  const open = db.signals.filter((x) => x.status === 'open');
  if (!open.length) return 0;
  const missing = open.filter((s) => !lookup.get(String(s.marketId))).map((s) => s.marketId);
  let remote = new Map();
  if (missing.length) {
    try {
      remote = await getMarketsRemote(missing);
    } catch (e) {
      log('mark read failed', e.message);
    }
  }
  let changed = 0;
  for (const s of open) {
    const m = lookup.get(String(s.marketId)) || remote.get(String(s.marketId));
    if (!m) continue;
    const px = m.prices[s.side];
    let moved = false;
    if (Number.isFinite(px) && Math.abs(px - s.mark) >= 0.0005) {
      s.mark = px;
      moved = true;
    }
    const resolved = (px >= 0.995 || px <= 0.005) && (!m.acceptingOrders || (m.endDate && new Date(m.endDate) < new Date()));
    if (resolved) {
      s.status = 'resolved';
      s.won = px >= 0.995;
      s.mark = s.won ? 1 : 0;
      s.resolvedAt = Date.now();
      moved = true;
    }
    if (moved) changed++;
  }
  if (changed) save();
  return changed;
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
  const all = db.signals.filter((s) => !s.agentId).map(liveSignal);
  const kinds = [...new Set(all.map((s) => s.kind).filter(Boolean))];
  return { ...statsOf(all), byKind: Object.fromEntries(kinds.map((k) => [k, statsOf(all.filter((s) => s.kind === k))])) };
}

/**
 * The ledger as served at GET /api/v1/signals (?status=open|resolved|all, ?limit=1..200, ?scope=house|holders|all).
 * While $ORVS is live, wallets below the holder minimum see each new call SIGNAL_DELAY_MIN minutes after it is
 * published; `delayed` says how many calls are waiting for them.
 */
export function listSignals(query = {}, { holder = false } = {}) {
  const status = query.status;
  const scope = ['holders', 'all'].includes(query.scope) ? query.scope : 'house';
  const limit = Math.min(200, Math.max(1, Number(query.limit) || 100));
  const cut = orvsLive() && !holder ? Date.now() - SIGNAL_DELAY_MIN * 60e3 : Infinity;
  let delayed = 0;
  const list = db.signals.filter((s) => {
    if (scope === 'house' ? s.agentId : scope === 'holders' ? !s.agentId : false) return false;
    if (status && status !== 'all' && s.status !== status) return false;
    if (s.createdAt > cut && s.status === 'open') { delayed++; return false; }
    return true;
  }).slice(0, limit).map(liveSignal);
  return { signals: list, stats: signalStats(), delayed, delayMin: orvsLive() ? SIGNAL_DELAY_MIN : 0, holder: Boolean(holder) };
}

export function startSignals() {
  const tick = async () => {
    try {
      if (pm.boards.length) {
        generateSignals();
        generateHolderSignals(pm.boards, await activeAgentOwners().catch(() => () => false));
      }
      await markSignals();
    } catch (e) {
      log('tick failed', e.message);
    }
  };
  setTimeout(tick, 8000);
  setInterval(tick, 5 * 60e3);
}
