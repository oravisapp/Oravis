// Live outcome-market books sourced from the public Polymarket APIs (Gamma, CLOB, Data API).
import { config } from './config.js';
import { fetchJSON, logger, cached, num, parseArr } from './util.js';

const log = logger('books');
const G = config.upstream.gamma;
const C = config.upstream.clob;
const D = config.upstream.data;

export const pm = {
  markets: new Map(), // id -> normalized market (all fetched, incl. props)
  boards: [], // primary display units
  boardIndex: new Map(), // board id -> board
  marketToBoard: new Map(),
  stats: { books: 0, boards: 0, vol24: 0, liquidity: 0, openInterest: 0, byCategory: {} },
  topBook: null,
  version: 0,
  updatedAt: 0,
  ok: false,
  error: null,
};

const LEAGUES = {
  nfl: 'NFL', nba: 'NBA', nhl: 'NHL', mlb: 'MLB', epl: 'EPL', lal: 'LA LIGA', sea: 'SERIE A', bun: 'BUNDESLIGA',
  fl1: 'LIGUE 1', ucl: 'UCL', uel: 'UEL', mls: 'MLS', cs2: 'CS2', lol: 'LOL', dota2: 'DOTA 2', val: 'VALORANT',
  atp: 'ATP', wta: 'WTA', cbb: 'NCAAB', cfb: 'NCAAF', ufc: 'UFC', wnba: 'WNBA', ere: 'EREDIVISIE', por: 'LIGA PORTUGAL',
  tur: 'SUPER LIG', mex: 'LIGA MX', arg: 'ARGENTINA', bra: 'BRASIL', kbo: 'KBO', ipl: 'IPL', crint: 'CRICKET',
  f1: 'F1', pga: 'PGA', box: 'BOXING', mma: 'MMA', khl: 'KHL', shl: 'SHL', euroleague: 'EUROLEAGUE',
};

const RX = {
  crypto: /\b(bitcoin|btc|ethereum|eth|solana|sol|xrp|ripple|doge|dogecoin|crypto|hype|hyperliquid|token|fdv|airdrop|coinbase|binance|memecoin|stablecoin|usdt|usdc|microstrategy|megaeth|pump\.fun|bnb|cardano|ada)\b/i,
  macro: /\b(fed|fomc|interest rate|rates?|cpi|inflation|gdp|recession|unemployment|jobs report|payrolls|tariffs?|treasury|yield|s&p|s&p 500|spx|sp500|nasdaq|dow|oil|gold|silver|powell|ecb|boe|boj|rate (hike|cut)|basis points|bps|nfp)\b/i,
  tech: /\b(ai|a\.i\.|openai|gpt|chatgpt|gemini|anthropic|claude|grok|xai|apple|iphone|nvidia|nvda|tesla|tsla|google|alphabet|microsoft|msft|meta|amazon|amzn|spacex|starship|earnings|ipo|stock|shares|mu|micron|sndk|amd|intel|tiktok|netflix|robotaxi|neuralink|avengers|box office|movie|album|spotify|youtube|mrbeast|taylor swift|oscars?|grammys?|emmys?)\b/i,
  politics: /\b(trump|biden|vance|harris|newsom|election|elected|president|presidential|senate|congress|house|governor|mayor|minister|parliament|putin|zelensky|ukraine|russia|israel|gaza|iran|china|taiwan|war|ceasefire|nato|administration|supreme court|pope|cabinet|impeach|democrats?|republicans?|primary|nominee|hegseth|musk|doge cuts|shutdown|kim jong|venezuela|maduro)\b/i,
};

function categorize(m, ev) {
  const pre = String(ev.slug || m.slug || '').split('-')[0];
  const series = String(ev.seriesSlug || '').split('-')[0];
  if (m.sportsMarketType || ev.gameId || LEAGUES[pre] || LEAGUES[series]) return 'Sports';
  const text = `${ev.title || ''} ${m.question || ''} ${m.groupItemTitle || ''}`;
  if (RX.crypto.test(text)) return 'Crypto';
  if (RX.macro.test(text)) return 'Macro';
  if (RX.politics.test(text)) return 'Politics';
  if (RX.tech.test(text)) return 'Tech';
  if (/\b(win|vs\.?|match|game|championship|cup|league|tournament|grand prix|open)\b/i.test(text)) return 'Sports';
  return 'Culture';
}

function leagueOf(m, ev) {
  const slug = ev.slug || m.slug || '';
  const pre = slug.split('-')[0];
  if (LEAGUES[pre]) return LEAGUES[pre];
  const s = (ev.seriesSlug || '').split('-')[0];
  if (LEAGUES[s]) return LEAGUES[s];
  if (/counter-strike/i.test(ev.title || '')) return 'CS2';
  if (/league of legends|lol:/i.test(ev.title || '')) return 'LOL';
  if (/dota/i.test(ev.title || '')) return 'DOTA 2';
  return null;
}

function abbrFromSlug(slug, outcomes) {
  const mm = /^([a-z0-9]+)-([a-z0-9]+)-([a-z0-9]+)-\d{4}-\d{2}-\d{2}/.exec(slug || '');
  if (mm && outcomes.length === 2) return [mm[2].toUpperCase(), mm[3].toUpperCase()];
  return outcomes.map((o) => {
    const w = String(o).replace(/[^A-Za-z0-9 ]/g, '').trim().split(/\s+/);
    const base = w.length > 1 && w[w.length - 1].length > 2 ? w[w.length - 1] : w[0];
    return (base || '?').slice(0, 3).toUpperCase();
  });
}

export function normalize(m) {
  const ev = (m.events && m.events[0]) || {};
  const outcomes = parseArr(m.outcomes).map(String);
  const prices = parseArr(m.outcomePrices).map((p) => num(p));
  const tokens = parseArr(m.clobTokenIds).map(String);
  const yesNo = outcomes.length === 2 && /^yes$/i.test(outcomes[0]) && /^no$/i.test(outcomes[1]);
  const p0 = prices[0] ?? num(m.lastTradePrice);
  const ch = num(m.oneDayPriceChange);
  const prev = p0 - ch;
  return {
    id: String(m.id),
    conditionId: m.conditionId,
    slug: m.slug,
    question: m.question,
    label: m.groupItemTitle || null,
    eventId: ev.id ? String(ev.id) : null,
    eventTitle: ev.title || m.question,
    eventSlug: ev.slug || m.slug,
    image: m.image || ev.image || m.icon || ev.icon || null,
    icon: m.icon || ev.icon || m.image || null,
    outcomes,
    prices,
    tokens,
    yesNo,
    bestBid: num(m.bestBid, NaN),
    bestAsk: num(m.bestAsk, NaN),
    last: num(m.lastTradePrice, p0),
    spread: num(m.spread, NaN),
    change24: ch,
    change24Pct: prev > 0.005 ? (ch / prev) * 100 : 0,
    change1h: num(m.oneHourPriceChange),
    vol24: num(m.volume24hr),
    volume: num(m.volumeNum ?? m.volume),
    liquidity: num(m.liquidityNum ?? m.liquidity),
    openInterest: num(ev.openInterest),
    endDate: m.endDate || ev.endDate || null,
    startTime: m.gameStartTime || ev.startTime || null,
    sportsType: m.sportsMarketType || null,
    negRisk: Boolean(m.negRisk),
    category: categorize(m, ev),
    league: leagueOf(m, ev),
    live: Boolean(ev.live),
    ended: Boolean(ev.ended),
    score: ev.score || null,
    period: ev.period || null,
    acceptingOrders: m.acceptingOrders !== false,
    tick: num(m.orderPriceMinTickSize, 0.01),
    minSize: num(m.orderMinSize, 5),
    abbr: abbrFromSlug(ev.slug || m.slug, outcomes),
    description: (m.description || '').slice(0, 1200),
    resolutionSource: m.resolutionSource || ev.resolutionSource || '',
    source: 'polymarket',
    url: `https://polymarket.com/event/${ev.slug || m.slug}`,
  };
}

const PROP_TYPES = new Set(['totals', 'spreads', 'child_moneyline', 'team_totals', 'player_props', 'first_half', 'both_teams_to_score']);

export function buildBoards(markets) {
  const byEvent = new Map();
  for (const m of markets) {
    if (!m.eventId) continue;
    if (!byEvent.has(m.eventId)) byEvent.set(m.eventId, []);
    byEvent.get(m.eventId).push(m);
  }
  const boards = [];
  const used = new Set();

  // Multi-outcome groups and soccer 1X2 boards.
  for (const [eventId, list] of byEvent) {
    const yn = list.filter((m) => m.yesNo && !PROP_TYPES.has(m.sportsType) && (m.negRisk || m.label));
    if (yn.length < 2) continue;
    const isSoccer1x2 = yn.length <= 3 && yn.some((m) => /draw/i.test(m.label || m.question)) && yn.every((m) => !m.sportsType || m.sportsType === 'moneyline');
    const sorted = [...yn].sort((a, b) => b.prices[0] - a.prices[0]);
    const head = yn[0];
    if (isSoccer1x2) {
      const draw = yn.find((m) => /draw/i.test(m.label || m.question));
      const teams = yn.filter((m) => m !== draw);
      // Order home/away by the event title "A vs. B".
      const [a, b] = (head.eventTitle || '').split(/\s+vs\.?\s+/i);
      teams.sort((x, y) => {
        const nx = (x.label || x.question).toLowerCase();
        const ia = a && nx.includes(a.toLowerCase().split(' ')[0]) ? 0 : 1;
        const ny = (y.label || y.question).toLowerCase();
        const ib = a && ny.includes(a.toLowerCase().split(' ')[0]) ? 0 : 1;
        return ia - ib;
      });
      const legs = [teams[0], draw, teams[1]].filter(Boolean);
      boards.push(groupBoard('1x2', eventId, head, legs, list));
    } else {
      boards.push(groupBoard('multi', eventId, head, sorted, list));
    }
    yn.forEach((m) => used.add(m.id));
  }

  for (const m of markets) {
    if (used.has(m.id)) continue;
    if (PROP_TYPES.has(m.sportsType)) continue;
    if (!m.tokens.length) continue;
    if (!m.yesNo && m.outcomes.length === 2) {
      boards.push({
        type: 'match', id: m.id, eventId: m.eventId, title: m.question, category: m.category, league: m.league,
        image: m.image, vol24: m.vol24, liquidity: m.liquidity, endDate: m.endDate, startTime: m.startTime,
        change24Pct: m.change24Pct, live: m.live, ended: m.ended, score: m.score, markets: [m],
      });
    } else if (m.yesNo) {
      boards.push({
        type: 'binary', id: m.id, eventId: m.eventId, title: m.question, category: m.category, league: m.league,
        image: m.image, vol24: m.vol24, liquidity: m.liquidity, endDate: m.endDate, startTime: m.startTime,
        change24Pct: m.change24Pct, live: m.live, ended: m.ended, markets: [m],
      });
    }
  }
  boards.sort((a, b) => b.vol24 - a.vol24);
  return boards;
}

function groupBoard(type, eventId, head, legs, all) {
  const vol24 = legs.reduce((s, m) => s + m.vol24, 0);
  const liquidity = legs.reduce((s, m) => s + m.liquidity, 0);
  return {
    type, id: `e${eventId}`, eventId, title: head.eventTitle, category: head.category, league: head.league,
    image: head.image, vol24, liquidity, endDate: head.endDate, startTime: head.startTime,
    change24Pct: legs[0]?.change24Pct || 0, live: head.live, ended: head.ended, score: head.score,
    outcomes: legs.length, markets: legs, propCount: all.length - legs.length,
  };
}

// Category feeds keep Crypto, Macro, Tech and Politics books present even when sports dominate volume.
const TAG_FEEDS = [['crypto', 'Crypto'], ['fed-rates', 'Macro'], ['economy', 'Macro'], ['tech', 'Tech'], ['politics', 'Politics']];
let tagMarkets = new Map();
async function refreshTags() {
  const next = new Map();
  for (const [tag, cat] of TAG_FEEDS) {
    try {
      const evs = await fetchJSON(`${G}/events?active=true&closed=false&tag_slug=${tag}&order=volume24hr&ascending=false&limit=12`, { timeout: 25000 });
      for (const ev of evs) {
        for (const raw of ev.markets || []) {
          if (raw.closed || raw.active === false) continue;
          const m = normalize({ ...raw, events: [{ ...ev, markets: undefined }] });
          if (!m.tokens.length || !m.prices.length) continue;
          if (m.category !== 'Sports') m.category = cat;
          if (!next.has(m.id)) next.set(m.id, m);
        }
      }
    } catch (e) {
      log('tag feed failed', tag, e.message);
    }
  }
  if (next.size) tagMarkets = next;
}

async function refresh() {
  try {
    const pages = await Promise.all(
      [0, 100, 200, 300, 400].map((offset) =>
        fetchJSON(`${G}/markets?active=true&closed=false&archived=false&order=volume24hr&ascending=false&limit=100&offset=${offset}`, { timeout: 20000 }).catch((e) => {
          log('page fail', offset, e.message);
          return [];
        }),
      ),
    );
    const raw = pages.flat();
    if (!raw.length) throw new Error('no markets returned');
    const markets = new Map();
    for (const r of raw) {
      if (r.closed || r.archived) continue;
      const m = normalize(r);
      if (!m.tokens.length) continue;
      const hinted = tagMarkets.get(m.id);
      if (hinted && m.category !== 'Sports') m.category = hinted.category;
      markets.set(m.id, m);
    }
    for (const [mid, m] of tagMarkets) if (!markets.has(mid)) markets.set(mid, m);
    const list = [...markets.values()];
    const boards = buildBoards(list);
    const byCategory = {};
    for (const b of boards) byCategory[b.category] = (byCategory[b.category] || 0) + 1;
    const events = new Map();
    for (const m of list) if (m.eventId && !events.has(m.eventId)) events.set(m.eventId, m.openInterest);
    pm.markets = markets;
    pm.boards = boards;
    pm.boardIndex = new Map(boards.map((b) => [b.id, b]));
    pm.marketToBoard = new Map();
    for (const b of boards) for (const m of b.markets) pm.marketToBoard.set(m.id, b.id);
    pm.stats = {
      books: list.length,
      boards: boards.length,
      vol24: list.reduce((s, m) => s + m.vol24, 0),
      liquidity: list.reduce((s, m) => s + m.liquidity, 0),
      openInterest: [...events.values()].reduce((s, v) => s + v, 0),
      byCategory,
      leagues: new Set(boards.map((b) => b.league).filter(Boolean)).size,
    };
    const top = boards.find((b) => b.type !== 'multi') || boards[0];
    pm.topBook = top ? { id: top.id, title: top.title, price: top.markets[0].prices[0], abbr: top.markets[0].abbr } : null;
    pm.version++;
    pm.updatedAt = Date.now();
    pm.ok = true;
    pm.error = null;
  } catch (e) {
    pm.ok = pm.boards.length > 0;
    pm.error = e.message;
    log('refresh failed', e.message);
  }
}

export function startBooks() {
  refreshTags().finally(refresh);
  setTimeout(refresh, 1500);
  setInterval(refresh, 20000);
  setInterval(refreshTags, 60000);
}

export function readyBooks() {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const check = () => (pm.boards.length || Date.now() - t0 > 20000 ? resolve() : setTimeout(check, 250));
    check();
  });
}

// ---------- On-demand upstream reads ----------

export const getEvent = cached(15000, async (eventId) => {
  const ev = await fetchJSON(`${G}/events/${encodeURIComponent(eventId)}`, { timeout: 20000 });
  const markets = (ev.markets || [])
    .filter((m) => !m.closed)
    .map((m) => normalize({ ...m, events: [{ ...ev, markets: undefined }] }))
    .filter((m) => m.tokens.length);
  return {
    id: String(ev.id), title: ev.title, slug: ev.slug, image: ev.image, description: (ev.description || '').slice(0, 1500),
    negRisk: Boolean(ev.negRisk), endDate: ev.endDate, live: ev.live, ended: ev.ended, score: ev.score, markets,
    volume24: num(ev.volume24hr), liquidity: num(ev.liquidity), openInterest: num(ev.openInterest),
  };
});

export const getMarketRemote = cached(15000, async (id) => {
  const m = await fetchJSON(`${G}/markets/${encodeURIComponent(id)}`, { timeout: 15000 });
  return normalize(m);
});

/**
 * Reads many markets in one or two upstream calls: open markets first, then closed ones for the ids still missing
 * (the Gamma list endpoint leaves closed markets out unless asked). Returns a Map of id -> normalized market.
 */
export async function getMarketsRemote(ids) {
  const out = new Map();
  const want = [...new Set(ids.map(String))].filter(Boolean);
  for (const closed of [false, true]) {
    const rest = want.filter((x) => !out.has(x));
    for (let i = 0; i < rest.length; i += 50) {
      const chunk = rest.slice(i, i + 50);
      const q = chunk.map((x) => `id=${encodeURIComponent(x)}`).join('&');
      const list = await fetchJSON(`${G}/markets?${q}&limit=${chunk.length}${closed ? '&closed=true' : ''}`, { timeout: 15000 });
      for (const r of Array.isArray(list) ? list : []) {
        const m = normalize(r);
        out.set(m.id, m);
      }
    }
  }
  return out;
}

/** The most-traded open markets with at least `minLiquidity` resting, in one upstream call (used by the Worker). */
export async function getTopMarkets({ limit = 40, minLiquidity = 20000 } = {}) {
  const raw = await fetchJSON(`${G}/markets?active=true&closed=false&archived=false&order=volume24hr&ascending=false&limit=${limit}&liquidity_num_min=${minLiquidity}`, { timeout: 20000 });
  return (Array.isArray(raw) ? raw : []).filter((r) => !r.closed && !r.archived).map(normalize).filter((m) => m.tokens.length);
}

export async function findMarket(id) {
  return pm.markets.get(String(id)) || getMarketRemote(String(id));
}

function normBook(b) {
  const bids = (b.bids || []).map((l) => ({ p: num(l.price), s: num(l.size) })).sort((x, y) => y.p - x.p);
  const asks = (b.asks || []).map((l) => ({ p: num(l.price), s: num(l.size) })).sort((x, y) => x.p - y.p);
  return {
    token: b.asset_id, market: b.market, ts: Number(b.timestamp) || Date.now(), bids, asks,
    bestBid: bids[0]?.p ?? null, bestAsk: asks[0]?.p ?? null,
    tick: num(b.tick_size, 0.01), minSize: num(b.min_order_size, 5),
    lastTrade: num(b.last_trade_price, NaN),
  };
}

// The batch endpoint answers an empty list for a token with no book (the single-book one answers 404,
// which browsers log as a console error in the single-file build).
export const getBook = cached(2500, async (token) => {
  const res = await fetchJSON(`${C}/books`, { method: 'POST', body: [{ token_id: String(token) }], timeout: 10000 });
  if (!Array.isArray(res) || !res.length) {
    const err = new Error('No order book exists for this outcome');
    err.status = 404;
    throw err;
  }
  return normBook(res[0]);
});

export async function getBooks(tokens) {
  const uniq = [...new Set(tokens.filter(Boolean))];
  const out = new Map();
  for (let i = 0; i < uniq.length; i += 40) {
    const chunk = uniq.slice(i, i + 40);
    const res = await batchBooks(chunk.join(','), chunk);
    for (const b of res) out.set(b.token, b);
  }
  return out;
}
const batchBooks = cached(4000, async (_key, chunk) => {
  const res = await fetchJSON(`${C}/books`, { method: 'POST', body: chunk.map((t) => ({ token_id: t })), timeout: 15000 });
  return (res || []).map(normBook);
});

export const getHistory = cached(30000, async (key) => {
  const [token, range] = key.split('|');
  const cfg = { '1h': [3600, 60], '6h': [21600, 300], '1d': [86400, 900], '1w': [604800, 3600], '1m': [2592000, 14400] }[range] || [86400, 900];
  const end = Math.floor(Date.now() / 1000);
  const url = `${D}/v2/prices-history?token_id=${encodeURIComponent(token)}&start=${end - cfg[0]}&end=${end}&bucket_seconds=${cfg[1]}&limit=500`;
  const res = await fetchJSON(url, { timeout: 15000 });
  return (res.data || []).map((d) => ({ t: d.timestamp, p: num(d.price) }));
});

export const getTrades = cached(5000, async () => {
  const res = await fetchJSON(`${D}/v2/trades?limit=250`, { timeout: 12000 });
  return (res.data || []).map((t) => ({
    wallet: t.proxy_wallet, side: t.side, size: num(t.size), price: num(t.price), notional: num(t.size) * num(t.price),
    ts: t.timestamp, title: t.title, slug: t.slug, eventSlug: t.event_slug, outcome: t.outcome, icon: t.icon,
    name: t.pseudonym || t.name || null, tx: t.transaction_hash, token: t.token_id,
  }));
});

export const getLeaderboard = cached(60000, async (key) => {
  const [period, sort] = key.split('|');
  const res = await fetchJSON(`${D}/v2/leaderboard?time_period=${period}&sort_by=${sort}&limit=50`, { timeout: 12000 });
  return (res.data || []).map((r) => ({
    rank: r.rank, wallet: r.user_id, pnl: num(r.pnl), volume: num(r.volume),
    name: r.user_name && !/^0x[0-9a-f]{40}/i.test(r.user_name) ? r.user_name : null,
    image: r.profile_image || null, x: r.x_username || null, verified: Boolean(r.verified),
  }));
});

export const getPositions = cached(15000, async (address) => {
  const res = await fetchJSON(`${D}/v2/positions?user=${address}&limit=100&size_threshold=0.1`, { timeout: 12000 });
  return (res.data || []).map((p) => ({
    // Data API v2 field names (checked against the live response).
    title: p.title, outcome: p.outcome, eventTitle: p.event_title || null, label: p.group_item_title || null,
    size: num(p.current_size ?? p.total_size ?? p.size), avgPrice: num(p.avg_price ?? p.avgPrice), curPrice: num(p.current_price ?? p.cur_price ?? p.curPrice),
    value: num(p.current_value ?? p.currentValue), cashPnl: num(p.unrealized_pnl ?? p.cash_pnl ?? p.cashPnl),
    realizedPnl: num(p.realized_pnl), totalPnl: num(p.total_pnl ?? p.unrealized_pnl), percentPnl: num(p.percent_pnl ?? p.percentPnl),
    icon: p.icon, slug: p.slug, eventSlug: p.event_slug ?? p.eventSlug, endDate: p.end_date ?? p.endDate, redeemable: Boolean(p.redeemable),
    token: p.asset ?? p.token_id,
  }));
});

const STOP = new Set('a an the is are was were be been will would can could should shall may might do does did what whats which who whom whose when where why how odds odd chance chances probability price prices of on in at to for by with about from into and or not no my me i you your it its this that these those than then there here any some market markets book books bet bets show find tell give get please vs v right now today currently current live'.split(' '));

// Keyword search over live boards. Punctuation and filler words are ignored, so
// "what are the odds for bitcoin in 2026?" finds the Bitcoin 2026 books.
// loose=true also returns partial matches (used by the agent for free-text prompts).
export function searchMarkets(q, limit = 20, { loose = false } = {}) {
  const s = String(q || '').toLowerCase().replace(/[^\p{L}\p{N}\s.$-]/gu, ' ').trim();
  if (!s) return [];
  let terms = [...new Set(s.split(/\s+/).map((t) => t.replace(/^[.$-]+|[.-]+$/g, '')).filter(Boolean))];
  const sig = terms.filter((t) => !STOP.has(t) && t.length > 1);
  if (sig.length) terms = sig;
  const scored = [];
  for (const b of pm.boards) {
    const title = b.title.toLowerCase();
    const hay = `${title} ${b.league || ''} ${b.category} ${b.markets.map((m) => `${m.label || ''} ${m.outcomes.join(' ')} ${m.abbr.join(' ')}`).join(' ')}`.toLowerCase();
    let hit = 0;
    let score = 0;
    for (const t of terms) if (hay.includes(t)) { hit++; score += title.includes(t) ? 2 : 1; }
    if (hit === terms.length) scored.push({ b, score: score + 100 });
    else if (loose && hit > 0) scored.push({ b, score });
  }
  scored.sort((x, y) => y.score - x.score || (y.b.vol24 || 0) - (x.b.vol24 || 0));
  return scored.slice(0, limit).map((x) => x.b);
}
