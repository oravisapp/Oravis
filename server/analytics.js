// Analytics computed from live books: Dutch-book arbitrage, parlays, hedge rails, range curves, maker quotes.
import { config } from './config.js';
import { pm, getEvent, getBooks, getBook } from './polymarket.js';
import { hl, markOf, accountState } from './hyperliquid.js';
import { fetchJSON, cached, num, parseArr } from './util.js';

const askOf = (b, fallback) => (b && b.bestAsk != null ? b.bestAsk : fallback);
const bidOf = (b, fallback) => (b && b.bestBid != null ? b.bestBid : fallback);

// ---------------- Arbitrage ----------------

export const scanArbitrage = cached(20000, async () => {
  const t0 = Date.now();
  const groups = pm.boards.filter((b) => (b.type === 'multi' || b.type === '1x2') && b.markets.every((m) => m.negRisk)).slice(0, 18);
  const events = (await Promise.all(groups.map((g) => getEvent(g.eventId).catch(() => null)))).filter(Boolean);
  const partitions = events
    .map((ev) => ({ ev, legs: ev.markets.filter((m) => m.yesNo && m.negRisk && m.acceptingOrders && !/^other$/i.test(m.label || '')) }))
    .filter((p) => p.legs.length >= 2 && p.legs.length <= 40 && p.ev.negRisk);
  const tokens = partitions.flatMap((p) => p.legs.flatMap((m) => m.tokens.slice(0, 2)));
  const books = await getBooks(tokens).catch(() => new Map());
  const out = [];
  for (const { ev, legs } of partitions) {
    const rows = legs.map((m) => {
      const yb = books.get(m.tokens[0]);
      const nb = books.get(m.tokens[1]);
      const yesAsk = askOf(yb, null);
      const yesBid = bidOf(yb, null);
      return {
        id: m.id, label: m.label || m.question, question: m.question, token: m.tokens[0], noToken: m.tokens[1],
        yesAsk, yesBid, yesAskSize: yb?.asks?.[0]?.s ?? 0, yesBidSize: yb?.bids?.[0]?.s ?? 0,
        noAsk: askOf(nb, null), noBid: bidOf(nb, null), tick: m.tick || 0.01, price: m.prices[0], vol24: m.vol24,
      };
    });
    if (rows.some((r) => r.yesAsk == null || r.yesBid == null)) continue;
    const sumAsk = rows.reduce((s, r) => s + r.yesAsk, 0);
    const sumBid = rows.reduce((s, r) => s + r.yesBid, 0);
    const sumMaker = rows.reduce((s, r) => s + Math.min(r.yesBid + r.tick, r.yesAsk), 0);
    const takerEdge = 1 - sumAsk; // buy every YES, one pays $1
    const sellEdge = sumBid - 1; // sell every YES (or mint & sell)
    const makerEdge = 1 - sumMaker;
    const setSize = Math.min(...rows.map((r) => r.yesAskSize || 0));
    const equivalence = rows.map((r) => {
      const synthetic = rows.filter((x) => x !== r).reduce((s, x) => s + x.yesAsk, 0);
      const direct = r.noAsk;
      const best = direct == null || synthetic < direct ? 'sibling' : 'direct';
      const savings = direct == null ? 0 : Math.abs(direct - synthetic);
      return { label: r.label, directNo: direct, siblingYes: synthetic, route: best, savings, savingsBps: direct ? (savings / direct) * 1e4 : 0 };
    });
    out.push({
      eventId: ev.id, title: ev.title, image: ev.image, category: legs[0].category, league: legs[0].league, endDate: ev.endDate,
      legs: rows.sort((a, b) => b.yesAsk - a.yesAsk), n: rows.length, sumAsk, sumBid, takerEdge, takerBps: takerEdge * 1e4,
      sellEdge, sellBps: sellEdge * 1e4, makerEdge, makerBps: makerEdge * 1e4, setSize, setNotional: setSize * sumAsk,
      bestBps: Math.max(takerEdge, sellEdge) * 1e4, actionable: takerEdge > 0 || sellEdge > 0,
      volume24: ev.volume24, liquidity: ev.liquidity, equivalence,
    });
  }
  out.sort((a, b) => b.bestBps - a.bestBps);
  return {
    partitions: out, scanned: events.length, actionable: out.filter((p) => p.actionable).length,
    bestBps: out[0]?.bestBps ?? 0, depth: out.reduce((s, p) => s + p.setNotional, 0), ms: Date.now() - t0, at: Date.now(),
  };
}, { swr: true });

// Keep the scan warm so /arbitrage and the agent answer instantly.
setInterval(() => { if (pm.boards.length) scanArbitrage().catch(() => {}); }, 20000).unref?.();

// ---------------- Parlays ----------------

export function buildParlay(n = 3, opts = {}) {
  const used = new Set();
  const cats = new Map();
  const legs = [];
  const pool = pm.boards
    .filter((b) => !b.ended && (b.type === 'match' || b.type === 'binary'))
    .filter((b) => b.liquidity >= (opts.minLiq ?? 15000))
    .sort((a, b) => b.vol24 - a.vol24);
  for (const b of pool) {
    if (legs.length >= n) break;
    if (used.has(b.eventId)) continue;
    if ((cats.get(b.category) || 0) >= Math.ceil(n / 2) && pool.length > n * 3) continue;
    const m = b.markets[0];
    let side = 0;
    if (b.type === 'match') side = m.prices[0] >= m.prices[1] ? 0 : 1;
    else side = m.prices[0] >= 0.5 ? 0 : 1;
    const price = m.prices[side];
    if (!(price >= 0.2 && price <= 0.88)) continue;
    used.add(b.eventId);
    cats.set(b.category, (cats.get(b.category) || 0) + 1);
    legs.push(legFor(b, m, side));
  }
  return summarizeParlay(legs);
}

export function legFor(board, m, side) {
  const price = m.prices[side];
  const ask = side === 0 && Number.isFinite(m.bestAsk) ? m.bestAsk : side === 1 && Number.isFinite(m.bestBid) ? 1 - m.bestBid : price;
  return {
    boardId: board.id, marketId: m.id, title: board.title, short: board.type === 'match' ? `${m.abbr[0]} vs ${m.abbr[1]}` : board.type === 'binary' ? m.question : `${board.title} · ${m.label || m.question}`,
    side, sideLabel: m.yesNo ? (side === 0 ? 'YES' : 'NO') : m.outcomes[side], abbr: m.abbr[side], price, ask: Math.min(0.99, Math.max(0.01, ask)),
    token: m.tokens[side], category: board.category, league: board.league, image: board.image,
  };
}

export function summarizeParlay(legs) {
  const prob = legs.reduce((p, l) => p * l.price, 1);
  const cost = legs.reduce((p, l) => p * l.ask, 1);
  return { legs, n: legs.length, impliedProb: prob, multiplier: cost > 0 ? 1 / cost : 0, fairMultiplier: prob > 0 ? 1 / prob : 0 };
}

// ---------------- Crypto ladders, touch markets and range distributions ----------------

const ASSET_TAG = { BTC: 'bitcoin', ETH: 'ethereum', SOL: 'solana', XRP: 'xrp' };
const ASSET_RX = { BTC: /bitcoin|\bbtc\b/i, ETH: /ethereum|\beth\b/i, SOL: /solana|\bsol\b/i, XRP: /\bxrp\b|ripple/i };
export const RANGE_ASSETS = Object.keys(ASSET_TAG);

const parseNum = (s) => {
  const m = String(s).replace(/,/g, '').match(/(\d+(?:\.\d+)?)\s*(k|m)?/i);
  if (!m) return null;
  let v = parseFloat(m[1]);
  if (/k/i.test(m[2] || '')) v *= 1e3;
  if (/m/i.test(m[2] || '')) v *= 1e6;
  return v;
};

export const cryptoEvents = cached(45000, async (asset) => {
  const tag = ASSET_TAG[asset];
  if (!tag) return { asset, distributions: [], ladders: [], touches: [] };
  const evs = await fetchJSON(`${config.upstream.gamma}/events?active=true&closed=false&tag_slug=${tag}&order=volume24hr&ascending=false&limit=40`, { timeout: 25000 });
  const distributions = [];
  const ladders = [];
  const touches = [];
  for (const ev of evs) {
    if (!ASSET_RX[asset].test(ev.title || '')) continue;
    const ms = (ev.markets || []).filter((m) => !m.closed && m.active !== false);
    const base = { eventId: String(ev.id), title: ev.title, endDate: ev.endDate, slug: ev.slug, volume24: num(ev.volume24hr), liquidity: num(ev.liquidity), image: ev.image };
    const mk = (m) => {
      const prices = parseArr(m.outcomePrices).map(Number);
      const tokens = parseArr(m.clobTokenIds).map(String);
      return { id: String(m.id), label: m.groupItemTitle || m.question, yes: prices[0], no: prices[1], bestBid: num(m.bestBid, NaN), bestAsk: num(m.bestAsk, NaN), tokens, vol24: num(m.volume24hr) };
    };
    if (/price on/i.test(ev.title) && ev.negRisk) {
      const buckets = ms.map((m) => {
        const r = mk(m);
        const s = String(r.label).replace(/[$,\s]/g, '');
        let lo = 0;
        let hi = Infinity;
        if (s.startsWith('<')) hi = parseNum(s.slice(1));
        else if (s.startsWith('>')) lo = parseNum(s.slice(1));
        else if (s.includes('-')) {
          const [a, b] = s.split('-');
          lo = parseNum(a);
          hi = parseNum(b);
        } else return null;
        return { ...r, lo, hi };
      }).filter((b) => b && b.lo != null && b.hi != null).sort((a, b) => a.lo - b.lo);
      if (buckets.length >= 4) distributions.push({ ...base, buckets });
    } else if (/above\s*_+/i.test(ev.title) || /above .* on/i.test(ev.title)) {
      const strikes = ms.map((m) => ({ ...mk(m), strike: parseNum(m.groupItemTitle || '') })).filter((s) => s.strike).sort((a, b) => a.strike - b.strike);
      if (strikes.length >= 3) ladders.push({ ...base, strikes });
    } else if (/hit/i.test(ev.title)) {
      const levels = ms.map((m) => {
        const r = mk(m);
        const dir = /↓|down|dip|below/i.test(r.label) ? 'down' : 'up';
        return { ...r, level: parseNum(r.label), dir };
      }).filter((l) => l.level).sort((a, b) => a.level - b.level);
      if (levels.length >= 2) touches.push({ ...base, levels });
    }
  }
  const byEnd = (a, b) => new Date(a.endDate) - new Date(b.endDate);
  return { asset, distributions: distributions.sort(byEnd), ladders: ladders.sort(byEnd), touches: touches.sort(byEnd), at: Date.now() };
});

export async function rangeCurve(asset = 'BTC', eventId) {
  const data = await cryptoEvents(asset);
  const now = Date.now();
  const dists = data.distributions.filter((d) => new Date(d.endDate).getTime() > now);
  const dist = dists.find((d) => d.eventId === eventId) || dists[0];
  if (!dist) return { asset, spot: markOf(asset), events: [], dist: null };
  const books = await getBooks(dist.buckets.map((b) => b.tokens[0])).catch(() => new Map());
  const buckets = dist.buckets.map((b) => {
    const bk = books.get(b.tokens[0]);
    return { ...b, ask: askOf(bk, Number.isFinite(b.bestAsk) ? b.bestAsk : b.yes), bid: bk ? bk.bestBid : Number.isFinite(b.bestBid) ? b.bestBid : null, askSize: bk?.asks?.[0]?.s ?? 0 };
  });
  const total = buckets.reduce((s, b) => s + b.yes, 0) || 1;
  buckets.forEach((b) => (b.prob = b.yes / total));
  const mids = buckets.map((b) => (Number.isFinite(b.hi) && b.lo ? (b.lo + b.hi) / 2 : b.lo ? b.lo * 1.03 : b.hi * 0.97));
  const mean = buckets.reduce((s, b, i) => s + b.prob * mids[i], 0);
  const mode = mids[buckets.reduce((bi, b, i) => (b.prob > buckets[bi].prob ? i : bi), 0)];
  return {
    asset, spot: markOf(asset), ctx: hl.ctx[asset] || null,
    events: dists.map((d) => ({ eventId: d.eventId, title: d.title, endDate: d.endDate })),
    dist: { ...dist, buckets, mean, mode, overround: total },
    at: Date.now(),
  };
}

export async function hedgeRails(pos, budget = 500) {
  const asset = pos.coin;
  const out = { asset, rails: [], supported: Boolean(ASSET_TAG[asset]) };
  if (!out.supported) return out;
  const data = await cryptoEvents(asset);
  const long = pos.side === 'LONG';
  const L = pos.liq || pos.mark * (long ? 0.9 : 1.1);
  const now = Date.now();
  // 1) Touch shield: pays if price touches a level between mark and liquidation.
  for (const ev of data.touches.filter((e) => new Date(e.endDate) > now)) {
    const lv = ev.levels.filter((l) => l.dir === (long ? 'down' : 'up') && (long ? l.level >= L && l.level < pos.mark : l.level <= L && l.level > pos.mark));
    const pick = long ? lv.sort((a, b) => a.level - b.level)[0] : lv.sort((a, b) => b.level - a.level)[0];
    if (pick) {
      out.rails.push(rail('touch', `Touch Shield`, ev, pick.label, `${asset} ${long ? '≤' : '≥'} $${pick.level.toLocaleString()}`, 'YES', pick.tokens[0], pick.bestAsk || pick.yes, pick.level, budget, pos, pick.id));
      break;
    }
  }
  // 2) Settlement strike: "above K on date" NO for longs / YES for shorts.
  for (const ev of data.ladders.filter((e) => new Date(e.endDate) > now)) {
    const cand = ev.strikes.filter((s) => (long ? s.strike >= L && s.strike <= pos.mark * 1.0 : s.strike <= L && s.strike >= pos.mark));
    const pick = long ? cand.sort((a, b) => a.strike - b.strike)[0] : cand.sort((a, b) => b.strike - a.strike)[0];
    if (pick) {
      const side = long ? 'NO' : 'YES';
      const price = long ? (Number.isFinite(pick.bestBid) ? 1 - pick.bestBid : pick.no) : Number.isFinite(pick.bestAsk) ? pick.bestAsk : pick.yes;
      out.rails.push(rail('strike', 'Settlement Strike Shield', ev, pick.label, `${asset} ${long ? '<' : '>'} $${pick.strike.toLocaleString()}`, side, pick.tokens[long ? 1 : 0], price, pick.strike, budget, pos, pick.id));
      break;
    }
  }
  // 3) Range corridor: buy every bucket beyond the liquidation cliff.
  const dist = data.distributions.find((d) => new Date(d.endDate) > now);
  if (dist) {
    const tail = dist.buckets.filter((b) => (long ? b.hi <= Math.max(L, pos.mark * 0.97) : b.lo >= Math.min(L, pos.mark * 1.03)));
    if (tail.length) {
      const cost = tail.reduce((s, b) => s + (Number.isFinite(b.bestAsk) ? b.bestAsk : b.yes), 0);
      const edge = long ? Math.max(...tail.map((b) => b.hi)) : Math.min(...tail.map((b) => b.lo));
      out.rails.push(rail('range', 'Range Tail Corridor', dist, `${tail.length} buckets`, `${asset} ${long ? '<' : '>'} $${Math.round(edge).toLocaleString()}`, 'YES×' + tail.length, tail.map((b) => b.tokens[0]).join(','), Math.min(0.99, cost), edge, budget, pos));
    }
  }
  out.rails.sort((a, b) => b.recovery - a.recovery);
  if (out.rails[0]) out.rails[0].optimal = true;
  return out;
}

function rail(kind, name, ev, label, trigger, side, token, price, level, budget, pos, marketId = null) {
  const p = Math.min(0.99, Math.max(0.005, price || 0.5));
  const payout = budget / p;
  return {
    kind, name, eventId: ev.eventId, event: ev.title, endDate: ev.endDate, slug: ev.slug, label, trigger, side, token, price: p, level,
    marketId, url: ev.slug ? 'https://polymarket.com/event/' + ev.slug : null,
    multiplier: 1 / p, payout, net: payout - budget, recovery: pos.margin ? payout / pos.margin : 0,
  };
}

// ---------------- Maker arena: book-implied parlay quotes ----------------

function walk(levels, notional) {
  let spent = 0;
  let shares = 0;
  for (const l of levels) {
    const can = l.p * l.s;
    if (spent + can >= notional) {
      const rem = notional - spent;
      shares += rem / l.p;
      spent = notional;
      break;
    }
    spent += can;
    shares += l.s;
  }
  return spent < notional * 0.999 ? null : notional / shares;
}

export async function makerQuotes(legs, stake = 100) {
  const t0 = performance.now();
  const books = await Promise.all(legs.map((l) => getBook(l.token).catch(() => null)));
  const fetchMs = performance.now() - t0;
  const engines = [
    { id: 'mid', name: 'Mid-Implied Fair', desc: 'Product of live mid prices', price: (b, l) => (b && b.bestBid != null && b.bestAsk != null ? (b.bestBid + b.bestAsk) / 2 : l.price) },
    { id: 'tob', name: 'Top-of-Book Taker', desc: 'Product of best asks', price: (b, l) => askOf(b, l.ask) },
    { id: 'walk', name: 'Depth-Walked VWAP', desc: `Size-aware fill for $${stake}`, price: (b, l) => (b ? walk(b.asks, stake) : null) ?? askOf(b, l.ask) },
  ];
  const quotes = engines.map((e) => {
    const t = performance.now();
    const prices = legs.map((l, i) => e.price(books[i], l));
    const cost = prices.reduce((p, x) => p * x, 1);
    return {
      id: e.id, name: e.name, desc: e.desc, prices, multiplier: cost ? 1 / cost : 0, payout: cost ? stake / cost : 0,
      // Mid-implied fair is a reference price, not a fillable quote.
      executable: e.id !== 'mid',
      latencyMs: Math.round(fetchMs + (performance.now() - t)),
      spreadBps: books.reduce((s, b) => s + (b && b.bestAsk != null && b.bestBid != null ? (b.bestAsk - b.bestBid) * 1e4 : 0), 0) / Math.max(1, books.length),
    };
  }).sort((a, b) => Number(b.executable) - Number(a.executable) || b.multiplier - a.multiplier);
  return { stake, legs, quotes, at: Date.now() };
}

export async function makerRoster(limit = 12) {
  const boards = pm.boards.filter((b) => b.type !== 'multi' && !b.ended).slice(0, limit * 2);
  const tokens = boards.map((b) => b.markets[0].tokens[0]);
  const books = await getBooks(tokens).catch(() => new Map());
  // Two-sided, still-contested books only: one-sided or near-resolved books say nothing about makers.
  const live = boards.filter((b) => {
    const bk = books.get(b.markets[0].tokens[0]);
    if (!bk || bk.bestBid == null || bk.bestAsk == null) return false;
    const mid = (bk.bestBid + bk.bestAsk) / 2;
    return mid > 0.02 && mid < 0.98;
  }).slice(0, limit);
  return live.map((b) => {
    const m = b.markets[0];
    const bk = books.get(m.tokens[0]);
    const mid = bk && bk.bestBid != null && bk.bestAsk != null ? (bk.bestBid + bk.bestAsk) / 2 : m.prices[0];
    const depth = (side) => (bk ? bk[side].filter((l) => Math.abs(l.p - mid) <= 0.02).reduce((s, l) => s + l.p * l.s, 0) : 0);
    return {
      boardId: b.id, title: b.title, category: b.category, league: b.league, image: b.image, mid,
      bid: bk?.bestBid ?? null, ask: bk?.bestAsk ?? null, spread: bk && bk.bestAsk != null && bk.bestBid != null ? bk.bestAsk - bk.bestBid : null,
      bidDepth: depth('bids'), askDepth: depth('asks'), levels: bk ? bk.bids.length + bk.asks.length : 0, vol24: b.vol24, liquidity: b.liquidity,
    };
  });
}

// ---------------- Perp X-ray (any Hyperliquid address) ----------------

export async function xray(address) {
  const acc = await accountState(address);
  return acc;
}
