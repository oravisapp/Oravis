// Read-side REST API and the live SSE stream.
import express from 'express';
import { config, hasAI } from './config.js';
import { pm, findMarket, getEvent, getBook, getHistory, getTrades, getLeaderboard, getPositions, searchMarkets, getMarketRemote } from './polymarket.js';
import { hl, whaleSummary, accountState, markOf, candles } from './hyperliquid.js';
import { scanArbitrage, buildParlay, summarizeParlay, legFor, hedgeRails, rangeCurve, makerQuotes, makerRoster, RANGE_ASSETS } from './analytics.js';
import { chainState, walletInfo, blocksPerSecond } from './chain.js';
import { ask, INTENTS, engineLabel } from './agent.js';
import { db } from './store.js';
import { signalStats, liveSignal } from './signals.js';
import { TOOLS } from './mcp.js';
import { isAddress } from './util.js';
import { sessionFrom } from './auth.js';
import { award } from './points.js';

export const api = express.Router();

const wrap = (fn) => (req, res) => Promise.resolve(fn(req, res)).catch((e) => {
  const code = e.status && e.status < 500 ? 404 : /invalid|must|required|not live|at least/i.test(e.message) ? 400 : 502;
  res.status(code).json({ error: e.message });
});

const PERP_COINS = ['BTC', 'ETH', 'SOL', 'HYPE', 'XRP', 'DOGE', 'BNB', 'SUI'];

export function snapshot() {
  return {
    t: Date.now(),
    chain: { name: config.chain.name, id: config.chain.id, block: chainState.block, gasGwei: chainState.gasWei / 1e9, ok: chainState.ok, bps: blocksPerSecond(), at: chainState.updatedAt },
    books: { ...pm.stats, version: pm.version, at: pm.updatedAt, ok: pm.ok, top: pm.topBook },
    perps: Object.fromEntries(PERP_COINS.filter((c) => markOf(c)).map((c) => [c, { px: markOf(c), ch: hl.ctx[c]?.change24Pct ?? 0 }])),
    whales: whaleSummary(),
    signals: signalStats(),
  };
}

api.get('/status', (req, res) => {
  res.json({
    brand: config.brand,
    privy: config.privy,
    chain: { ...config.chain, rpc: config.chain.publicRpc },
    engine: engineLabel(),
    ai: hasAI(),
    intents: INTENTS.map(({ id, label }) => ({ id, label })),
    rangeAssets: RANGE_ASSETS,
    mcpTools: TOOLS.length,
    ...snapshot(),
  });
});

// ---- Live stream (Server-Sent Events) ----
const clients = new Set();
api.get('/stream', (req, res) => {
  res.set({ 'content-type': 'text/event-stream', 'cache-control': 'no-cache, no-transform', connection: 'keep-alive', 'x-accel-buffering': 'no' });
  res.flushHeaders();
  res.write(`retry: 3000\n`);
  res.write(`event: tick\ndata: ${JSON.stringify(snapshot())}\n\n`);
  clients.add(res);
  req.on('close', () => clients.delete(res));
});
setInterval(() => {
  if (!clients.size) return;
  const payload = `event: tick\ndata: ${JSON.stringify(snapshot())}\n\n`;
  for (const c of clients) c.write(payload);
}, 2000);
setInterval(() => {
  for (const c of clients) c.write(`: ping\n\n`);
}, 25000);

// ---- Books ----
const slim = (b, full = false) => ({
  ...b,
  outcomes: b.markets.length,
  markets: (full ? b.markets : b.markets.slice(0, b.type === 'multi' ? 12 : 3)).map((m) => (full ? m : { ...m, description: undefined, resolutionSource: undefined })),
});

api.get('/boards', (req, res) => {
  const { category, q, sort = 'vol24', limit = 120, type } = req.query;
  let list = q ? searchMarkets(q, 200) : pm.boards;
  if (category && category !== 'All') list = list.filter((b) => b.category === category);
  if (type) list = list.filter((b) => b.type === type);
  const sorters = {
    vol24: (a, b) => b.vol24 - a.vol24,
    liquidity: (a, b) => b.liquidity - a.liquidity,
    change: (a, b) => Math.abs(b.change24Pct) - Math.abs(a.change24Pct),
    ending: (a, b) => new Date(a.endDate || 8.64e15) - new Date(b.endDate || 8.64e15),
  };
  list = [...list].sort(sorters[sort] || sorters.vol24).slice(0, Math.min(400, Number(limit) || 120));
  res.json({ boards: list.map((b) => slim(b)), stats: pm.stats, version: pm.version, at: pm.updatedAt });
});

api.get('/markets/:id', wrap(async (req, res) => {
  const id = String(req.params.id);
  let board = pm.boardIndex.get(id) || pm.boardIndex.get(pm.marketToBoard.get(id));
  let market = board ? board.markets.find((m) => m.id === id) || board.markets[0] : null;
  if (!market && !id.startsWith('e')) market = await findMarket(id);
  const eventId = board?.eventId || market?.eventId || (id.startsWith('e') ? id.slice(1) : null);
  const event = eventId ? await getEvent(eventId).catch(() => null) : null;
  if (!board && event) {
    board = { type: event.markets.length > 1 ? 'multi' : 'binary', id: `e${event.id}`, eventId: event.id, title: event.title, image: event.image, markets: event.markets, vol24: event.volume24, liquidity: event.liquidity, endDate: event.endDate, category: event.markets[0]?.category, league: event.markets[0]?.league };
  }
  if (!market) market = board?.markets[0];
  if (!market) return res.status(404).json({ error: 'market not found' });
  res.json({ board, market, event });
}));

api.get('/events/:id', wrap(async (req, res) => res.json(await getEvent(req.params.id))));
api.get('/book/:token', wrap(async (req, res) => res.json(await getBook(req.params.token))));
api.get('/history/:token', wrap(async (req, res) => res.json({ points: await getHistory(`${req.params.token}|${req.query.range || '1d'}`) })));
api.get('/search', (req, res) => res.json({ results: searchMarkets(req.query.q, 12).map((b) => slim(b)) }));

api.get('/trades', wrap(async (req, res) => {
  const min = Number(req.query.min || 0);
  res.json({ trades: (await getTrades()).filter((t) => t.notional >= min).slice(0, 100) });
}));

// ---- Analytics ----
api.get('/arbitrage', wrap(async (req, res) => res.json(await scanArbitrage())));
api.get('/parlay', (req, res) => res.json(buildParlay(Math.min(5, Math.max(2, Number(req.query.n) || 3)))));

function resolveLegs(legs) {
  return Promise.all((legs || []).slice(0, 5).map(async (l) => {
    // Board markets are cached; range buckets and hedge rails are fetched on demand.
    const m = pm.markets.get(String(l.marketId)) || await getMarketRemote(String(l.marketId)).catch(() => null);
    if (!m || m.acceptingOrders === false || !m.tokens?.length) throw new Error(`market ${l.marketId} is not live`);
    const b = pm.boardIndex.get(pm.marketToBoard.get(m.id)) || { id: m.id, title: m.question, category: m.category, league: m.league, image: m.image, type: m.yesNo ? 'binary' : 'match' };
    return legFor(b, m, Number(l.side) === 1 ? 1 : 0);
  }));
}
api.post('/parlay/price', wrap(async (req, res) => res.json(summarizeParlay(await resolveLegs(req.body?.legs)))));
api.post('/parlay/quote', wrap(async (req, res) => {
  const legs = await resolveLegs(req.body?.legs);
  if (legs.length < 2) throw new Error('at least 2 legs required');
  res.json({ parlay: summarizeParlay(legs), ...(await makerQuotes(legs, Math.min(100000, Math.max(1, Number(req.body?.stake) || 100)))) });
}));
api.get('/makers/roster', wrap(async (req, res) => res.json({ roster: await makerRoster(14) })));

// ---- Read-only Robinhood Chain JSON-RPC relay ----
// Browsers share the public RPC's per-IP rate limit, and its 429 replies break CORS. Chain Studio relays through
// here instead: only read methods pass, batches are capped and each client IP gets a modest budget.
const RPC_READ = new Set(['eth_blockNumber', 'eth_chainId', 'net_version', 'eth_gasPrice', 'eth_maxPriorityFeePerGas', 'eth_feeHistory',
  'eth_getBlockByNumber', 'eth_getBlockByHash', 'eth_getBlockTransactionCountByNumber', 'eth_getBlockTransactionCountByHash',
  'eth_getTransactionByHash', 'eth_getTransactionReceipt', 'eth_getBalance', 'eth_getTransactionCount', 'eth_getCode',
  'eth_getStorageAt', 'eth_call', 'eth_estimateGas', 'eth_getLogs', 'web3_clientVersion', 'eth_syncing']);
const rpcBudget = new Map();
api.post('/rpc', async (req, res) => {
  const body = req.body;
  const list = Array.isArray(body) ? body : [body];
  const bad = (id, code, message) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });
  if (!list.length || list.length > 12) return res.status(400).json(bad(null, -32600, 'send 1 to 12 JSON-RPC requests'));
  for (const q of list) {
    if (!q || q.jsonrpc !== '2.0' || typeof q.method !== 'string') return res.status(400).json(bad(q?.id, -32600, 'invalid JSON-RPC request'));
    if (!RPC_READ.has(q.method)) return res.status(400).json(bad(q.id, -32601, `${q.method} is not allowed here: this relay is read-only`));
  }
  const ip = req.ip || 'x';
  const now = Date.now();
  const b = rpcBudget.get(ip) || { n: 0, at: now };
  if (now - b.at > 10000) { b.n = 0; b.at = now; }
  b.n += list.length;
  rpcBudget.set(ip, b);
  if (rpcBudget.size > 5000) rpcBudget.delete(rpcBudget.keys().next().value);
  if (b.n > 60) return res.status(429).json(bad(list[0].id, 429, 'Too many chain reads from this address. Wait a few seconds.'));
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 15000);
  try {
    const r = await fetch(config.chain.rpc, { method: 'POST', headers: { 'content-type': 'application/json', 'user-agent': 'oravis-terminal/1.0' }, body: JSON.stringify(body), signal: ctrl.signal });
    const text = await r.text();
    if (r.status === 429) return res.status(429).json(bad(list[0].id, 429, 'The Robinhood Chain RPC is rate limiting. Try again in a few seconds.'));
    res.status(r.ok ? 200 : 502).type('application/json').send(text);
  } catch (e) {
    res.status(504).json(bad(list[0].id, -32603, e.name === 'AbortError' ? 'The RPC did not answer within 15 seconds.' : 'The RPC could not be reached.'));
  } finally {
    clearTimeout(t);
  }
});

// ---- Perps ----
api.get('/perps/markets', (req, res) => {
  const coins = hl.coins.slice(0, 40).map((c) => ({ coin: c, ...hl.ctx[c], mid: markOf(c), sigmaH: hl.vol[c] ?? null }));
  res.json({ coins, at: hl.updatedAt });
});
api.get('/perps/candles/:coin', wrap(async (req, res) => res.json({ candles: await candles(`${req.params.coin}|${req.query.interval || '1h'}|${req.query.hours || 48}`) })));

api.get('/whales', (req, res) => {
  const { coin, sort = 'cliff', tier, min = 0, limit = 60 } = req.query;
  let list = hl.whales.filter((w) => (!coin || coin === 'ALL' ? true : coin === 'ALTS' ? !['BTC', 'ETH', 'SOL', 'HYPE'].includes(w.coin) : w.coin === coin));
  if (tier === 'critical') list = list.filter((w) => w.tier === 'critical');
  if (tier === 'risk') list = list.filter((w) => w.tier !== 'safe');
  if (tier === 'mega') list = list.filter((w) => w.notional >= 50000);
  if (Number(min)) list = list.filter((w) => w.notional >= Number(min));
  if (sort === 'notional') list = [...list].sort((a, b) => b.notional - a.notional);
  res.json({ summary: whaleSummary(), positions: list.slice(0, Math.min(200, Number(limit) || 60)), vol: hl.vol, at: hl.whalesAt });
});

api.get('/perps/xray/:address', wrap(async (req, res) => res.json(await accountState(req.params.address))));

api.get('/hedge', wrap(async (req, res) => {
  const { address, coin, budget = 500, idx = 0 } = req.query;
  let pos = null;
  if (address && isAddress(address)) {
    const acc = await accountState(address);
    const list = acc.positions.filter((p) => !coin || p.coin === coin).sort((a, b) => b.notional - a.notional);
    pos = list[Number(idx)] || list[0] || null;
    if (pos) pos.accountValue = acc.accountValue;
  }
  if (!pos) return res.json({ position: null, rails: [] });
  res.json({ position: pos, ...(await hedgeRails(pos, Math.max(1, Number(budget) || 500))) });
}));

api.get('/range', wrap(async (req, res) => res.json(await rangeCurve(String(req.query.asset || 'BTC').toUpperCase(), req.query.event))));

// ---- Chain & wallets ----
api.get('/chain', (req, res) => res.json({ ...config.chain, rpc: config.chain.publicRpc, block: chainState.block, gasGwei: chainState.gasWei / 1e9, ok: chainState.ok, bps: blocksPerSecond(), at: chainState.updatedAt }));
api.get('/chain/wallet/:address', wrap(async (req, res) => res.json(await walletInfo(req.params.address))));

api.get('/portfolio/:address', wrap(async (req, res) => {
  const a = req.params.address;
  if (!isAddress(a)) throw new Error('invalid address');
  const [wallet, outcomes, perps] = await Promise.all([
    walletInfo(a).catch((e) => ({ error: e.message })),
    getPositions(a).catch(() => []),
    accountState(a).catch(() => null),
  ]);
  const ethPx = markOf('ETH');
  res.json({ address: a, wallet, ethUsd: ethPx, outcomes, perps, at: Date.now() });
}));

// ---- Leaderboards ----
api.get('/leaderboard/outcomes', wrap(async (req, res) => {
  const period = ['DAY', 'WEEK', 'MONTH', 'ALL'].includes(req.query.period) ? req.query.period : 'DAY';
  const sort = req.query.sort === 'PNL' ? 'PNL' : 'VOLUME';
  res.json({ rows: await getLeaderboard(`${period}|${sort}`), period, sort });
}));
api.get('/leaderboard/perps', (req, res) => {
  const lb = hl.leaderboard;
  if (!lb) return res.json({ rows: [], loading: true });
  const by = { pnl: lb.byDayPnl, volume: lb.byDayVolume, account: lb.byAccount }[req.query.by] || lb.byDayPnl;
  res.json({ rows: by.slice(0, 50), total: lb.total, at: lb.at });
});

// ---- Agent ----
api.post('/agent', wrap(async (req, res) => {
  const out = await ask({ prompt: req.body?.prompt, intent: req.body?.intent, address: req.body?.address });
  // Signed-in wallets earn the agents pillar (capped daily in points.js).
  const s = sessionFrom(req);
  if (s) award(s.address, 'agent_run', { intent: out.intent });
  res.json(out);
}));
api.get('/signals', (req, res) => {
  const status = req.query.status;
  const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 100));
  const list = db.signals.filter((s) => !status || status === 'all' || s.status === status).slice(0, limit).map(liveSignal);
  res.json({ signals: list, stats: signalStats() });
});
