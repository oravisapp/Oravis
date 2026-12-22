// Streamable HTTP MCP server (protocol 2025-06-18): JSON-RPC 2.0 over POST /mcp, tools backed by live data.
import crypto from 'node:crypto';
import { config } from './config.js';
import { pm, findMarket, getBook, searchMarkets, getTrades, getLeaderboard, getEvent } from './polymarket.js';
import { hl, accountState, whaleSummary, markOf } from './hyperliquid.js';
import { scanArbitrage, buildParlay, hedgeRails, rangeCurve } from './analytics.js';
import { chainState, walletInfo } from './chain.js';
import { ask } from './agent.js';
import { isAddress } from './util.js';
import { sessionFrom } from './auth.js';
import { orvsLive, isHolder, overLimit, MCP_LIMITS } from './orvs.js';

const PROTOCOL = '2025-06-18';
const slimBoard = (b) => ({
  id: b.id, type: b.type, title: b.title, category: b.category, league: b.league, vol24: Math.round(b.vol24), liquidity: Math.round(b.liquidity), endDate: b.endDate,
  outcomes: b.markets.flatMap((m) => (m.yesNo ? [{ market: m.id, name: m.label || 'YES', price: m.prices[0], token: m.tokens[0] }] : m.outcomes.map((o, i) => ({ market: m.id, name: o, price: m.prices[i], token: m.tokens[i] })))).slice(0, 12),
});

const obj = (properties = {}, required = []) => ({ type: 'object', properties, required, additionalProperties: false });

export const TOOLS = [
  { name: 'list_markets', title: 'List live outcome books', description: 'Live outcome-market books sorted by 24h volume. Optional category filter: Sports, Crypto, Macro, Tech, Politics, Culture.', inputSchema: obj({ category: { type: 'string' }, limit: { type: 'integer', minimum: 1, maximum: 50 } }),
    run: ({ category, limit = 10 }) => ({ books: pm.boards.filter((b) => !category || b.category.toLowerCase() === String(category).toLowerCase()).slice(0, limit).map(slimBoard), total: pm.stats.boards }) },
  { name: 'search_markets', title: 'Search books', description: 'Full-text search across live books (teams, assets, topics).', inputSchema: obj({ query: { type: 'string' } }, ['query']),
    run: ({ query }) => ({ results: searchMarkets(query, 15).map(slimBoard) }) },
  { name: 'get_market', title: 'Get market', description: 'One market by id with prices, volume, liquidity and token ids.', inputSchema: obj({ id: { type: 'string' } }, ['id']),
    run: async ({ id }) => { const m = await findMarket(id); return { market: m }; } },
  { name: 'get_orderbook', title: 'Get orderbook', description: 'Live CLOB orderbook (bids/asks) for an outcome token id.', inputSchema: obj({ token_id: { type: 'string' }, depth: { type: 'integer', minimum: 1, maximum: 50 } }, ['token_id']),
    run: async ({ token_id, depth = 10 }) => { const b = await getBook(token_id); return { ...b, bids: b.bids.slice(0, depth), asks: b.asks.slice(0, depth) }; } },
  { name: 'scan_arbitrage', title: 'Scan Dutch-book arbitrage', description: 'Scans mutually exclusive outcome partitions for sum-of-asks and sum-of-bids dislocations using live books.', inputSchema: obj(),
    run: async () => { const r = await scanArbitrage(); return { ...r, partitions: r.partitions.slice(0, 8).map((p) => ({ title: p.title, n: p.n, sumAsk: p.sumAsk, sumBid: p.sumBid, takerBps: p.takerBps, sellBps: p.sellBps, makerBps: p.makerBps, setNotional: p.setNotional, legs: p.legs.map((l) => ({ label: l.label, ask: l.yesAsk, bid: l.yesBid })) })) }; } },
  { name: 'build_parlay', title: 'Build parlay', description: 'Builds an N-leg parlay from liquid, uncorrelated live books and prices it at the asks.', inputSchema: obj({ legs: { type: 'integer', minimum: 2, maximum: 5 } }),
    run: ({ legs = 3 }) => buildParlay(legs) },
  { name: 'whale_radar', title: 'Perp whale radar', description: 'Large Hyperliquid perp positions closest to liquidation, with model touch probabilities.', inputSchema: obj({ coin: { type: 'string' }, limit: { type: 'integer', minimum: 1, maximum: 50 } }),
    run: ({ coin, limit = 10 }) => ({ summary: whaleSummary(), positions: hl.whales.filter((w) => !coin || w.coin === String(coin).toUpperCase()).slice(0, limit) }) },
  { name: 'perp_xray', title: 'Perp X-ray', description: 'Open Hyperliquid perp positions, liquidation prices and margin for any 0x address.', inputSchema: obj({ address: { type: 'string' } }, ['address']),
    run: async ({ address }) => { if (!isAddress(address)) throw new Error('address must be 0x + 40 hex chars'); return accountState(address); } },
  { name: 'hedge_rails', title: 'Hedge rails', description: 'Outcome-market hedges (touch, settlement strike, range tail) for a perp position. Pass an address to use its largest position.', inputSchema: obj({ address: { type: 'string' }, coin: { type: 'string' }, budget: { type: 'number', minimum: 1 } }),
    run: async ({ address, coin, budget = 500 }) => {
      let pos = null;
      if (address && isAddress(address)) pos = (await accountState(address)).positions.sort((a, b) => b.notional - a.notional).find((p) => !coin || p.coin === coin.toUpperCase());
      if (!pos) pos = hl.whales.find((w) => (!coin || w.coin === String(coin).toUpperCase()) && ['BTC', 'ETH', 'SOL', 'XRP'].includes(w.coin));
      if (!pos) return { error: 'no position found' };
      return { position: pos, ...(await hedgeRails(pos, budget)) };
    } },
  { name: 'range_curve', title: 'Range curve', description: 'Implied settlement distribution for BTC, ETH, SOL or XRP from live bucket markets.', inputSchema: obj({ asset: { type: 'string', enum: ['BTC', 'ETH', 'SOL', 'XRP'] } }),
    run: async ({ asset = 'BTC' }) => { const r = await rangeCurve(asset); return { asset, spot: r.spot, event: r.dist?.title, endDate: r.dist?.endDate, mean: r.dist?.mean, mode: r.dist?.mode, buckets: r.dist?.buckets.map((b) => ({ range: b.label, prob: b.prob, ask: b.ask })) }; } },
  { name: 'trade_tape', title: 'Trade tape', description: 'Latest prediction-market prints, filterable by minimum notional.', inputSchema: obj({ min_notional: { type: 'number', minimum: 0 } }),
    run: async ({ min_notional = 500 }) => ({ trades: (await getTrades()).filter((t) => t.notional >= min_notional).slice(0, 40) }) },
  { name: 'leaderboard', title: 'Leaderboard', description: 'Top prediction-market traders by volume or PnL.', inputSchema: obj({ period: { type: 'string', enum: ['DAY', 'WEEK', 'MONTH', 'ALL'] }, sort: { type: 'string', enum: ['VOLUME', 'PNL'] } }),
    run: async ({ period = 'DAY', sort = 'VOLUME' }) => ({ rows: (await getLeaderboard(`${period}|${sort}`)).slice(0, 25) }) },
  { name: 'chain_status', title: 'Robinhood Chain status', description: 'Live Robinhood Chain head block, gas price and network details.', inputSchema: obj(),
    run: () => ({ chain: config.chain.name, chainId: config.chain.id, rpc: config.chain.publicRpc, explorer: config.chain.explorer, block: chainState.block, gasGwei: chainState.gasWei / 1e9, updatedAt: chainState.updatedAt }) },
  { name: 'wallet_balance', title: 'Wallet balance', description: 'ETH balance and transaction count for an address on Robinhood Chain.', inputSchema: obj({ address: { type: 'string' } }, ['address']),
    run: async ({ address }) => walletInfo(address) },
  { name: 'ask_agent', title: `Ask ${config.brand.name}`, description: 'Natural-language question routed to the live analytics engine.', inputSchema: obj({ prompt: { type: 'string' }, address: { type: 'string' } }, ['prompt']),
    run: ({ prompt, address }) => ask({ prompt, address }) },
];

const sessions = new Map();

function result(id, value) {
  return { jsonrpc: '2.0', id, result: value };
}
function error(id, code, message) {
  return { jsonrpc: '2.0', id: id ?? null, error: { code, message } };
}

export async function handleRpc(msg, sessionId) {
  if (!msg || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') return error(msg?.id, -32600, 'Invalid Request');
  const { id, method, params = {} } = msg;
  const isNotification = id === undefined;
  try {
    switch (method) {
      case 'initialize':
        return result(id, {
          protocolVersion: PROTOCOL,
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: `${config.brand.name.toLowerCase()}-mcp`, title: `${config.brand.name} MCP`, version: '1.0.0' },
          instructions: `Live outcome books, arbitrage, parlays, perp whale radar and Robinhood Chain status from ${config.brand.name}.`,
        });
      case 'notifications/initialized':
      case 'notifications/cancelled':
        return null;
      case 'ping':
        return result(id, {});
      case 'tools/list':
        return result(id, { tools: TOOLS.map(({ run, ...t }) => t) });
      case 'tools/call': {
        const tool = TOOLS.find((t) => t.name === params.name);
        if (!tool) return error(id, -32602, `Unknown tool: ${params.name}`);
        try {
          const data = await tool.run(params.arguments || {});
          return result(id, { content: [{ type: 'text', text: JSON.stringify(data) }], structuredContent: data && typeof data === 'object' && !Array.isArray(data) ? data : { value: data }, isError: false });
        } catch (e) {
          return result(id, { content: [{ type: 'text', text: `Tool error: ${e.message}` }], isError: true });
        }
      }
      default:
        return isNotification ? null : error(id, -32601, `Method not found: ${method}`);
    }
  } catch (e) {
    return error(id, -32603, e.message);
  }
}

// Tool calls a minute: MCP_LIMITS.anon per caller, MCP_LIMITS.holder for wallets holding the $ORVS holder minimum.
// A wallet is known from a sign-in session (Authorization: Bearer); the single-file build answers /mcp inside the
// visitor's own page, which names the connected wallet in x-oravis-wallet.
async function mcpLimit(req) {
  if (!orvsLive()) return null;
  let addr = sessionFrom(req)?.address || null;
  const named = String(req.get('x-oravis-wallet') || '');
  if (!addr && config.light && isAddress(named)) addr = named.toLowerCase();
  const holder = addr ? await isHolder(addr) : false;
  const max = holder ? MCP_LIMITS.holder : MCP_LIMITS.anon;
  return overLimit(`mcp:${holder ? addr : req.ip || 'page'}`, max) ? { max, holder } : null;
}

export function mountMcp(app) {
  app.post('/mcp', async (req, res) => {
    const body = req.body;
    if (body?.method === 'tools/call') {
      const hit = await mcpLimit(req);
      if (hit) {
        const more = hit.holder ? '' : ` Wallets holding $ORVS get ${MCP_LIMITS.holder} a minute.`;
        return res.status(429).json(error(body.id ?? null, -32000, `Rate limit: ${hit.max} tool calls a minute.${more}`));
      }
    }
    let sid = req.get('mcp-session-id');
    if (body?.method === 'initialize') {
      sid = crypto.randomUUID();
      sessions.set(sid, { at: Date.now() });
      if (sessions.size > 5000) sessions.delete(sessions.keys().next().value);
      res.set('Mcp-Session-Id', sid);
    }
    if (Array.isArray(body)) return res.status(400).json(error(null, -32600, 'Batching is not supported in protocol 2025-06-18'));
    const out = await handleRpc(body, sid);
    if (out === null) return res.status(202).end();
    res.json(out);
  });
  app.get('/mcp', (req, res, next) => {
    // A browser opening /mcp gets the SPA page; MCP clients get the protocol answer.
    if ((req.headers.accept || '').includes('text/html')) return next();
    res.status(405).set('Allow', 'POST').json(error(null, -32000, 'Use POST for JSON-RPC requests; server-initiated streams are not offered.'));
  });
  app.delete('/mcp', (req, res) => {
    const sid = req.get('mcp-session-id');
    if (sid) sessions.delete(sid);
    res.status(204).end();
  });
}
