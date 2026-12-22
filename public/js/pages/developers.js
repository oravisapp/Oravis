// Developers (also /docs): reference for the REST API, the SSE stream, the wallet-signed social API and MCP.
// Every GET/POST example can be run against the live server with "Try it"; the SSE box shows real ticks.
import { $, $$, esc, on, copyText } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { api, state, sub } from '../core/store.js';
import { pageHead, stat, seg, setSeg } from '../core/ui.js';
import { CHAIN } from '../core/wallet.js';
import { toast } from '../core/overlay.js';
import { num, gwei, usd } from '../core/format.js';
import { apiOrigin, apiIsLocal, HASH } from '../core/router.js';
import { loadOrvs, fmtOrvs } from '../core/orvs.js';

export const title = 'Developers';

function hl(value, max = 7000) {
  let s = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
  if (s === undefined) s = 'undefined';
  const total = s.length;
  const cut = total > max;
  if (cut) s = s.slice(0, max);
  s = esc(s).replace(/(&quot;(?:[^&\\]|\\.|&(?!quot;))*?&quot;)(\s*:)?|(-?\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b)|\b(true|false|null)\b/g, (m, str, colon, n, kw) => {
    if (str) return colon ? `<span class="k">${str}</span>${colon}` : `<span class="s">${str}</span>`;
    if (n) return `<span class="n">${n}</span>`;
    return `<span class="c">${kw}</span>`;
  });
  return cut ? `${s}\n<span class="c">… truncated · ${(total / 1024).toFixed(1)} KB total</span>` : s;
}
const kb = (n) => (n >= 1024 ? `${(n / 1024).toFixed(1)} KB` : `${n} B`);
const codeJS = (src) => esc(src)
  .replace(/(\/\/.*)$/gm, '<span class="c">$1</span>')
  .replace(/(&#39;[^&]*?&#39;|`[^`]*`)/g, '<span class="s">$1</span>')
  .replace(/\b(const|await|async|new|return|import|from)\b/g, '<span class="k">$1</span>');
const codeSh = (src) => esc(src).replace(/^(#.*)$/gm, '<span class="c">$1</span>').replace(/(https?:\/\/[^\s'"]+)/g, '<span class="s">$1</span>');

/* --------------------------------------------------------------- catalog */
// p: path template, ex(live): runnable example path, params: [name, type, description], r: response shape.
const GROUPS = [
  { id: 'books', icon: 'markets', title: 'Markets & books', desc: 'Live outcome books (Polymarket public order books), polled by the server and normalised into boards.', items: [
    { m: 'GET', p: '/api/v1/status', t: 'Status & live snapshot', d: 'Brand, chain, engine, agent intents, MCP tool count and the current live snapshot (same shape as a stream tick).', r: '{ brand, chain, engine, ai, intents[], mcpTools, t, chain, books, perps, whales, signals }', ex: () => '/api/v1/status' },
    { m: 'GET', p: '/api/v1/boards', t: 'Outcome boards', d: 'Live boards (binary, multi-outcome, match and 1x2) with prices, 24h volume and liquidity.', params: [['category', 'Sports | Crypto | Macro | Tech | Politics | Culture', 'Filter by category'], ['q', 'string', 'Full-text filter'], ['sort', 'vol24 | liquidity | change | ending', 'Default vol24'], ['limit', 'int ≤ 400', 'Default 120'], ['type', 'binary | multi | match | 1x2', 'Board type']], r: '{ boards[], stats, version, at }', ex: () => '/api/v1/boards?limit=2&sort=vol24' },
    { m: 'GET', p: '/api/v1/markets/:id', t: 'Market detail', d: 'A board, one of its markets and the parent event, by market id or board id.', params: [[':id', 'market or board id', 'From boards[].id or boards[].markets[].id']], r: '{ board, market, event }', ex: (l) => `/api/v1/markets/${l.boardId || '…'}` },
    { m: 'GET', p: '/api/v1/events/:id', t: 'Event', d: 'Polymarket event with all of its markets.', params: [[':id', 'event id', 'boards[].eventId']], r: '{ id, title, markets[], volume24, liquidity, endDate }', ex: (l) => `/api/v1/events/${l.eventId || '…'}` },
    { m: 'GET', p: '/api/v1/book/:token', t: 'Order book', d: 'Live CLOB bids and asks for one outcome token.', params: [[':token', 'token id', 'markets[].tokens[i]']], r: '{ bids[{p,s}], asks[{p,s}], bestBid, bestAsk, … }', ex: (l) => `/api/v1/book/${l.token || '…'}` },
    { m: 'GET', p: '/api/v1/history/:token', t: 'Price history', d: 'Price points for an outcome token.', params: [[':token', 'token id', 'markets[].tokens[i]'], ['range', '1h | 6h | 1d | 1w | 1m', 'Default 1d']], r: '{ points[{ t, p }] }', ex: (l) => `/api/v1/history/${l.token || '…'}?range=6h` },
    { m: 'GET', p: '/api/v1/search', t: 'Search', d: 'Full-text search across live boards (teams, assets, topics). Up to 12 results.', params: [['q', 'string', 'Search terms']], r: '{ results[] }', ex: () => '/api/v1/search?q=bitcoin' },
    { m: 'GET', p: '/api/v1/trades', t: 'Trade tape', d: 'Latest prediction-market prints, newest first, up to 100.', params: [['min', 'number', 'Minimum notional in USD']], r: '{ trades[] }', ex: () => '/api/v1/trades?min=1000' },
  ] },
  { id: 'analytics', icon: 'scale', title: 'Analytics', desc: 'Server-side analytics computed from the live books at request time.', items: [
    { m: 'GET', p: '/api/v1/arbitrage', t: 'Dutch-book scan', d: 'Mutually exclusive partitions scanned for sum-of-asks and sum-of-bids dislocations.', r: '{ partitions[], … }', ex: () => '/api/v1/arbitrage' },
    { m: 'GET', p: '/api/v1/parlay', t: 'Auto parlay', d: 'Builds an N-leg parlay from liquid, uncorrelated books and prices it at the asks.', params: [['n', 'int 2–5', 'Number of legs, default 3']], r: '{ legs[], n, impliedProb, multiplier, fairMultiplier }', ex: () => '/api/v1/parlay?n=3' },
    { m: 'POST', p: '/api/v1/parlay/price', t: 'Price a parlay', d: 'Prices your own legs. side 0 = first outcome (YES), 1 = second.', params: [['legs', '[{ marketId, side }]', 'Up to 5 live markets']], r: '{ legs[], impliedProb, multiplier, fairMultiplier }', ex: () => '/api/v1/parlay/price', body: (l) => ({ legs: l.legs }) },
    { m: 'POST', p: '/api/v1/parlay/quote', t: 'Maker quotes', d: 'Competing maker quotes for a 2–5 leg slip at a stake.', params: [['legs', '[{ marketId, side }]', '2–5 live markets'], ['stake', 'number', 'USD, 1–100000']], r: '{ parlay, quotes[], … }', ex: () => '/api/v1/parlay/quote', body: (l) => ({ legs: l.legs, stake: 100 }) },
    { m: 'GET', p: '/api/v1/makers/roster', t: 'Maker roster', d: 'Top binary books with live top of book, spread and depth within 2¢ of mid.', r: '{ roster[{ boardId, title, bid, ask, spread, bidDepth, askDepth, levels, vol24 }] }', ex: () => '/api/v1/makers/roster' },
    { m: 'GET', p: '/api/v1/range', t: 'Range curve', d: 'Implied settlement distribution from live bucket markets.', params: [['asset', 'BTC | ETH | SOL | XRP', 'Default BTC'], ['event', 'event id', 'Optional specific event']], r: '{ spot, dist{ buckets[], mean, mode }, … }', ex: () => '/api/v1/range?asset=BTC' },
    { m: 'GET', p: '/api/v1/signals', t: 'Agent signals', d: 'Calls published by the signal agents and their stats.', params: [['status', 'open | resolved | all', 'Default all']], r: '{ signals[], stats }', ex: () => '/api/v1/signals?status=open' },
    { m: 'POST', p: '/api/v1/agent', t: 'Ask the agent', d: 'Natural-language question or intent, answered from live data with structured blocks.', params: [['prompt', 'string', 'Question, ≤ 500 chars'], ['intent', 'arbitrage | parlay | hedge | books | whales | audit | chain', 'Optional preset'], ['address', '0x…', 'Optional wallet for audits']], r: '{ engine, title, answer, blocks[], ms }', ex: () => '/api/v1/agent', body: () => ({ intent: 'chain' }) },
  ] },
  { id: 'perps', icon: 'activity', title: 'Perps', desc: 'Perp data from the Hyperliquid public API.', items: [
    { m: 'GET', p: '/api/v1/perps/markets', t: 'Perp markets', d: 'Top perp coins with mark, funding, open interest and hourly volatility.', r: '{ coins[], at }', ex: () => '/api/v1/perps/markets' },
    { m: 'GET', p: '/api/v1/perps/candles/:coin', t: 'Candles', d: 'OHLC candles for a coin.', params: [[':coin', 'BTC, ETH, …', 'Coin symbol'], ['interval', '1m | 5m | 15m | 1h | 4h | 1d', 'Default 1h'], ['hours', 'int', 'Lookback, default 48']], r: '{ candles[] }', ex: () => '/api/v1/perps/candles/BTC?interval=1h&hours=12' },
    { m: 'GET', p: '/api/v1/whales', t: 'Whale radar', d: 'Large perp positions sorted by distance to liquidation, with touch odds.', params: [['coin', 'BTC | … | ALL | ALTS', 'Filter'], ['sort', 'cliff | notional', 'Default cliff'], ['tier', 'critical | risk | mega', 'Filter'], ['min', 'number', 'Minimum notional'], ['limit', 'int ≤ 200', 'Default 60']], r: '{ summary, positions[], vol, at }', ex: () => '/api/v1/whales?limit=3' },
    { m: 'GET', p: '/api/v1/perps/xray/:address', t: 'Perp X-ray', d: 'Open positions, liquidation prices and margin for any address.', params: [[':address', '0x…', 'Any Hyperliquid account']], r: '{ positions[], accountValue, marginUsed, notional, withdrawable }', ex: (l) => `/api/v1/perps/xray/${l.whale || '…'}` },
    { m: 'GET', p: '/api/v1/hedge', t: 'Hedge rails', d: 'Outcome-market hedges for an address\'s perp position.', params: [['address', '0x…', 'Perp account'], ['coin', 'symbol', 'Optional coin filter'], ['budget', 'number', 'USD, default 500'], ['idx', 'int', 'Position index, default 0']], r: '{ position, rails[] }', ex: (l) => `/api/v1/hedge?address=${l.whale || '…'}&budget=500` },
  ] },
  { id: 'chain', icon: 'blocks', title: 'Chain, wallets & leaderboards', desc: 'Robinhood Chain reads go straight to the chain RPC; leaderboards come from the public venues.', items: [
    { m: 'GET', p: '/api/v1/chain', t: 'Chain status', d: 'Robinhood Chain head block, gas price, block rate and network details.', r: '{ name, id, rpc, explorer, block, gasGwei, bps, ok, at }', ex: () => '/api/v1/chain' },
    { m: 'GET', p: '/api/v1/chain/wallet/:address', t: 'Wallet on Robinhood Chain', d: 'ETH balance, transaction count and contract flag.', params: [[':address', '0x…', 'Any address']], r: '{ address, balanceWei, balanceEth, txCount, isContract, block }', ex: (l) => `/api/v1/chain/wallet/${l.whale || '…'}` },
    { m: 'POST', p: '/api/v1/rpc', t: 'Chain read relay', d: 'Read-only Robinhood Chain JSON-RPC relay (eth_* read methods only, batches of up to 12). Write methods are refused.', params: [['body', 'JSON-RPC 2.0 request or array', 'e.g. eth_blockNumber, eth_getBalance']], r: 'JSON-RPC 2.0 response', ex: () => '/api/v1/rpc', body: () => ({ jsonrpc: '2.0', id: 1, method: 'eth_blockNumber', params: [] }) },
    { m: 'GET', p: '/api/v1/portfolio/:address', t: 'Portfolio', d: 'Robinhood Chain wallet, outcome positions and perp account in one call.', params: [[':address', '0x…', 'Any address']], r: '{ address, wallet, ethUsd, outcomes[], perps, at }', ex: (l) => `/api/v1/portfolio/${l.whale || '…'}` },
    { m: 'GET', p: '/api/v1/leaderboard/outcomes', t: 'Outcome leaderboard', d: 'Top prediction-market traders.', params: [['period', 'DAY | WEEK | MONTH | ALL', 'Default DAY'], ['sort', 'VOLUME | PNL', 'Default VOLUME']], r: '{ rows[], period, sort }', ex: () => '/api/v1/leaderboard/outcomes?period=DAY&sort=PNL' },
    { m: 'GET', p: '/api/v1/leaderboard/perps', t: 'Perp leaderboard', d: 'Top perp accounts.', params: [['by', 'pnl | volume | account', 'Default pnl']], r: '{ rows[], total, at }', ex: () => '/api/v1/leaderboard/perps?by=pnl' },
  ] },
];

const SOCIAL = [
  ['POST', '/api/auth/nonce', 'Sign-in message for an address', '{ address }', ''],
  ['POST', '/api/auth/verify', 'Verify the signature, get a session token', '{ address, message, signature }', ''],
  ['GET', '/api/auth/me', 'Profile of the session wallet', 'Bearer', ''],
  ['POST', '/api/auth/logout', 'End the session', 'Bearer', ''],
  ['GET', '/api/v1/feed', 'Posts · tab=latest|following, q, author, parent, limit', '', '/api/v1/feed?limit=5'],
  ['POST', '/api/v1/posts', 'Signed post', '{ body, marketId?, parent?, message, signature }', ''],
  ['POST', '/api/v1/posts/:id/like', 'Toggle like', 'Bearer', ''],
  ['DELETE', '/api/v1/posts/:id', 'Delete your post', 'Bearer', ''],
  ['POST', '/api/v1/follow/:address', 'Toggle follow', 'Bearer', ''],
  ['GET', '/api/v1/users/:addressOrHandle', 'Public profile and posts', '', ''],
  ['GET', '/api/v1/traders', 'Verified traders', '', '/api/v1/traders'],
  ['POST', '/api/v1/profile', 'Claim @handle and bio', '{ handle, bio, message, signature }', ''],
  ['GET', '/api/v1/builders', 'Builder codes', '', '/api/v1/builders'],
  ['POST', '/api/v1/builders', 'Register a builder code', '{ code, feeBps, recipient, url, message, signature }', ''],
  ['GET', '/api/v1/links', 'Action links', '', '/api/v1/links'],
  ['POST', '/api/v1/links', 'Mint an action link', '{ kind, marketId, side, builder?, headline?, thesis?, message, signature }', ''],
  ['GET', '/api/v1/proposals', 'Market proposals', '', '/api/v1/proposals'],
  ['POST', '/api/v1/proposals', 'Propose a market', '{ question, category, horizonDays, openingYes, verifyUrl, criteria, message, signature }', ''],
  ['POST', '/api/v1/proposals/:id/vote', 'Upvote a proposal', 'Bearer', ''],
  ['GET', '/api/v1/duels', 'PvP duels', '', '/api/v1/duels'],
  ['POST', '/api/v1/duels', 'Open a duel', '{ marketId, side, note?, message, signature }', ''],
  ['POST', '/api/v1/duels/:id/accept', 'Accept a duel', 'Bearer', ''],
  ['GET', '/api/v1/points', 'Season standings, tiers and rules', '', '/api/v1/points'],
  ['GET', '/api/v1/points/:address', 'Points, tier and rank of a wallet', '', ''],
  ['POST', '/api/v1/referral/bind', 'Bind a referral code', '{ code }', ''],
  ['POST', '/api/v1/checkin', 'Daily signed check-in', '{ message, signature }', ''],
];

const ACTIONS = [
  ['Post', ['<post body>'], 'POST /api/v1/posts'],
  ['Profile', ['Handle: @<handle>'], 'POST /api/v1/profile'],
  ['Builder Code', ['Code: <code>', 'Fee: <n> bps'], 'POST /api/v1/builders'],
  ['Action Link', ['Market: <marketId>'], 'POST /api/v1/links'],
  ['Market Proposal', ['<question>'], 'POST /api/v1/proposals'],
  ['Duel', ['Market: <marketId>'], 'POST /api/v1/duels'],
  ['Check-in', ['Daily check-in'], 'POST /api/v1/checkin'],
];

const SECTIONS = [['overview', 'Overview & base URLs'], ['books', 'Markets & books'], ['analytics', 'Analytics'], ['perps', 'Perps'], ['chain', 'Chain & wallets'], ['stream', 'SSE stream'], ['signed', 'Wallet-signed API'], ['mcp', 'MCP server'], ['sdk', 'SDK']];

const mtag = (m) => `<span class="method ${m === 'GET' ? 'get' : m === 'SSE' ? 'sse' : m === 'DELETE' ? 'del' : 'post'}">${m}</span>`;

export default async function render(root, { isCurrent }) {
  const origin = apiOrigin();
  const brand = state.status?.brand?.name || 'Oravis';
  const live = { boardId: '', eventId: '', token: '', whale: '', legs: [] };
  const allRest = GROUPS.flatMap((g) => g.items.map((it) => ({ ...it, g: g.id })));
  const nGet = allRest.filter((x) => x.m === 'GET').length + SOCIAL.filter((x) => x[0] === 'GET').length;
  const nPost = allRest.length + SOCIAL.length - nGet;
  let qs = 'curl';
  let es = null;
  let ticks = 0;
  let firstTick = 0;
  let lastTick = null;
  const log = [];

  const quick = [
    ['REST API', `${origin}/api/v1`],
    ['SSE stream', `${origin}/api/v1/stream`],
    ['MCP endpoint', `${origin}/mcp`],
    ['Robinhood Chain RPC', CHAIN.rpc],
    ['Explorer', CHAIN.explorer],
  ];

  root.innerHTML = `<div class="page pc-page dev">
    ${pageHead({
      icon: 'hexagon',
      title: 'Developers',
      tabs: `<span id="devTabs">${seg([['books', 'Endpoints', allRest.length], ['stream', 'Stream'], ['signed', 'Signed API'], ['mcp', 'MCP']], 'books', 'data-go')}</span>`,
      actions: `<a class="btn sm" href="/mcp">/mcp ${icon('arrowR')}</a><a class="btn sm" href="${CHAIN.explorer}" target="_blank" rel="noopener">Explorer ${icon('ext')}</a>`,
      below: `<div class="pc-below">
        <span class="mono sub dev-net"><b>${esc(CHAIN.name)} Mainnet</b> · Chain ID ${CHAIN.id} · Arbitrum Orbit L2 · ETH gas</span>
        <span class="sp"></span>
        <button class="pc-chip" type="button" data-copy="${esc(CHAIN.rpc)}"><b class="dev-acc">RPC</b>${esc(CHAIN.rpc.replace(/^https:\/\//, ''))}${icon('copy')}</button>
      </div>`,
      stats: statsHTML(),
    })}
    <div class="dev-grid">
      <aside class="dev-side">
        <div class="card">
          <div class="ch"><span class="ic">${icon('layers')}</span><span class="lbl grow">Section outline</span><span class="pc-chip sm">${CHAIN.id}</span></div>
          <nav class="dev-outline">${SECTIONS.map(([id, l], i) => `<a href="#dev-${id}" data-sec="${id}" class="${i === 0 ? 'on' : ''}"><span class="mono">${String(i + 1).padStart(2, '0')}</span>${esc(l)}</a>`).join('')}</nav>
          <div class="dev-quick"><span class="lbl">Quick-copy URLs</span>${quick.map(([l, u]) => `<div class="pc-copy"><div class="grow"><span class="lbl">${esc(l)}</span><code>${esc(u)}</code></div><button class="icon-btn" type="button" data-copy="${esc(u)}" aria-label="Copy ${esc(l)}">${icon('copy')}</button></div>`).join('')}</div>
          <div class="dev-links">${[['/mcp', 'Interactive MCP Console'], ['/precompiles', 'Chain Studio'], ['/makers', 'Live Maker Arena']].map(([h, l]) => `<a class="btn block" href="${h}">${esc(l)}<span class="sp"></span>${icon('arrowR')}</a>`).join('')}</div>
        </div>
      </aside>
      <div class="stack dev-main">
        ${overviewHTML()}
        ${GROUPS.map(groupHTML).join('')}
        ${streamHTML()}
        ${signedHTML()}
        ${mcpHTML()}
        ${sdkHTML()}
      </div>
    </div>
  </div>`;

  function statsHTML() {
    const c = state.live?.chain || {};
    return stat('Network chain ID', String(CHAIN.id), 'Arbitrum Orbit L2 · ETH gas', { dot: true })
      + stat('Documented endpoints', `${num(allRest.length + SOCIAL.length + 2)}`, `${nGet} GET · ${nPost} POST/DELETE · SSE · MCP`)
      + stat('Live block height', `<span id="devBlock">#${num(c.block)}</span>`, `<span id="devBps">${c.bps ? `${c.bps.toFixed(2)} blocks/s · ${gwei(c.gasGwei)}` : '—'}</span>`)
      + stat('MCP tools', num(state.status?.mcpTools), 'Streamable HTTP · 2025-06-18');
  }

  /* ---------------- sections ---------------- */
  function overviewHTML() {
    const snippets = {
      curl: codeSh(`# Top books by 24h volume
curl -s '${origin}/api/v1/boards?limit=3&sort=vol24'

# Robinhood Chain wallet (balance, tx count, contract flag)
curl -s '${origin}/api/v1/chain/wallet/0xYourAddress'`),
      js: codeJS(`// Price the live auto-built 3-leg parlay
const res = await fetch('${origin}/api/v1/parlay?n=3');
const { legs, multiplier } = await res.json();
console.log(legs.map((l) => \`\${l.short} · \${l.sideLabel} @ \${l.ask}\`), multiplier);`),
      sse: codeJS(`// Live snapshot every 2 seconds
const es = new EventSource('${origin}/api/v1/stream');
es.addEventListener('tick', (e) => {
  const t = JSON.parse(e.data);
  console.log(t.chain.block, t.books.vol24, t.perps.BTC?.px);
});`),
    };
    return `<section class="card dev-sec" id="dev-overview" data-anchor="overview">
      <div class="ch"><span class="pc-ic acc">${icon('globe')}</span><div class="grow"><h3 class="dev-h">Live REST, SSE &amp; MCP endpoints</h3></div><span class="pc-chip sm hide-s">JSON · CORS open</span></div>
      <div class="cb col gap12">
        <p class="dev-p">${esc(brand)} serves live outcome books, analytics, perp data and Robinhood Chain reads as plain JSON over HTTPS. Reads need no key. Writes in the social API are authorised per action with an EIP-191 wallet signature. Every response below comes from the running server when you press <b>Try it</b>.</p>
        ${HASH ? (apiIsLocal()
          ? `<div class="notice acc">${icon('info')}<div>This site is static, so the API runs inside your browser and <b>Try it</b> answers from this page. There is no public API server yet. To give outside apps and AI agents these endpoints, run the Node server from the repository (<code class="inl">npm start</code>); the URLs below point at it.</div></div>`
          : `<div class="notice acc">${icon('info')}<div>This single-file copy runs the API inside your browser, so <b>Try it</b> answers from this page. Outside apps and AI agents reach the same endpoints on the deployed Node server, at the URLs below.</div></div>`) : ''}
        <div id="devLimits"></div>
        <div class="dev-bases">
          ${[['GET', `${origin}/api/v1`, 'REST API', 'Markets, analytics, perps, chain'], ['SSE', `${origin}/api/v1/stream`, 'Server-Sent Events', '"tick" snapshot every 2s'], ['POST', `${origin}/mcp`, 'MCP server', 'Streamable HTTP JSON-RPC 2.0'], ['POST', CHAIN.rpc, 'Robinhood Chain JSON-RPC', `Chain ${CHAIN.id} · public RPC`]].map(([m, u, t, d]) => `<div class="dev-base">${mtag(m)}<div class="grow" style="min-width:0"><div class="row gap4" style="flex-wrap:wrap"><code class="dev-url">${esc(u)}</code><span class="sub mono">${esc(t)}</span></div><div class="sub">${esc(d)}</div></div><button class="btn xs" type="button" data-copy="${esc(u)}">${icon('copy')} Copy</button></div>`).join('')}
        </div>
        <div class="dev-qs">
          <div class="row"><span class="lbl grow">Quick start</span><span id="devQs">${seg([['curl', 'curl'], ['js', 'JavaScript'], ['sse', 'SSE']], qs, 'data-qs')}</span></div>
          ${Object.entries(snippets).map(([k, v]) => `<pre class="code ${k === qs ? '' : 'hide'}" data-qsp="${k}">${v}</pre>`).join('')}
        </div>
        <div class="grid g3 dev-facts">
          <div class="box"><span class="lbl">Errors</span><p>Non-2xx responses carry <code class="inl">{ "error": "…" }</code>. 400 invalid input, 401 sign in, 404 not found, 429 rate limited, 502 upstream unavailable.</p></div>
          <div class="box"><span class="lbl">Limits</span><p>Writes are limited to 30 per minute per IP. Reads are cached for a few seconds server-side; poll no faster than the 2s stream.</p></div>
          <div class="box"><span class="lbl">Times &amp; units</span><p>Timestamps are Unix ms (UTC). Prices are 0–1 probabilities; USD values are plain numbers; gas in gwei.</p></div>
        </div>
      </div>
    </section>`;
  }

  function endpointHTML(it, gi, ii) {
    const key = `${gi}-${ii}`;
    return `<div class="dev-ep" data-ep="${key}">
      <div class="dev-eph">
        ${mtag(it.m)}
        <div class="grow" style="min-width:0">
          <div class="row wrap" style="gap:4px 10px"><code class="dev-path">${esc(it.p)}</code><span class="sub mono">${esc(it.t)}</span></div>
          <div class="dev-d">${esc(it.d)}</div>
        </div>
        <div class="row gap4 dev-acts"><button class="btn xs acc" type="button" data-try="${key}">${icon('play')} Try it</button><button class="btn xs" type="button" data-curl="${key}" title="Copy as curl">${icon('copy')}</button></div>
      </div>
      <div class="dev-epb hide" data-epb="${key}">
        ${it.params?.length ? `<div class="tbl-wrap"><table class="tbl dev-params"><thead><tr><th>Parameter</th><th>Type / values</th><th>Notes</th></tr></thead><tbody>${it.params.map(([n, t, d]) => `<tr><td><code class="inl">${esc(n)}</code></td><td class="mono sub">${esc(t)}</td><td class="sub">${esc(d)}</td></tr>`).join('')}</tbody></table></div>` : ''}
        <div class="dev-shape"><span class="lbl">Response</span><code>${esc(it.r || '{ … }')}</code></div>
        <form class="dev-run" data-run="${key}" autocomplete="off">
          <div class="dev-url-in">${mtag(it.m)}<span class="mono dim hide-s">${esc(origin)}</span><input class="input mono" name="u" spellcheck="false" value="" aria-label="Request path"></div>
          ${it.m === 'POST' ? '<textarea class="textarea mono dev-body" name="b" rows="4" spellcheck="false" aria-label="JSON body"></textarea>' : ''}
          <button class="btn white" type="submit">${icon('send')} Send</button>
        </form>
        <div class="dev-out" data-out="${key}"></div>
      </div>
    </div>`;
  }

  function groupHTML(g, gi) {
    return `<section class="card dev-sec" id="dev-${g.id}" data-anchor="${g.id}">
      <div class="ch"><span class="pc-ic">${icon(g.icon)}</span><div class="grow"><h3 class="dev-h">${esc(g.title)}</h3><div class="hint">${esc(g.desc)}</div></div><span class="pc-chip sm">${g.items.length} endpoints</span></div>
      <div class="cb col dev-eps">${g.items.map((it, ii) => endpointHTML(it, gi, ii)).join('')}</div>
    </section>`;
  }

  function streamHTML() {
    return `<section class="card dev-sec" id="dev-stream" data-anchor="stream">
      <div class="ch"><span class="pc-ic">${icon('wave')}</span><div class="grow"><h3 class="dev-h">Live SSE stream</h3><div class="hint">One <code class="inl">tick</code> event every 2 seconds with the full live snapshot. Reconnects are handled by EventSource (retry 3s).</div></div>${mtag('SSE')}</div>
      <div class="cb col gap12">
        <div class="dev-base">${mtag('SSE')}<div class="grow" style="min-width:0"><code class="dev-url">${esc(origin)}/api/v1/stream</code><div class="sub">event: tick · data: JSON · comment pings every 25s</div></div><button class="btn xs" type="button" data-copy="${esc(origin)}/api/v1/stream">${icon('copy')} Copy</button></div>
        <div class="tbl-wrap"><table class="tbl dev-params"><thead><tr><th>Field</th><th>Contents</th></tr></thead><tbody>
          ${[['t', 'Server time (Unix ms)'], ['chain', '{ name, id, block, gasGwei, ok, bps, at } · Robinhood Chain head'], ['books', '{ books, boards, vol24, liquidity, openInterest, byCategory, leagues, version, at, ok, top }'], ['perps', '{ BTC: { px, ch }, ETH: …, SOL, HYPE, XRP, DOGE, BNB, SUI } · marks and 24h change %'], ['whales', '{ tracked, positions, notional, critical, risk, mega, nearest, at }'], ['signals', '{ calls, open, resolved, avgReturn, winRate }']].map(([f, d]) => `<tr><td><code class="inl">${f}</code></td><td class="sub mono">${esc(d)}</td></tr>`).join('')}
        </tbody></table></div>
        <div class="dev-sse">
          <div class="row dev-sse-h"><span class="dot" id="devSseDot"></span><b>Live demo</b><span class="sub mono" id="devSseStat">connecting…</span><span class="sp"></span><button class="btn xs" type="button" data-act="sse">${icon('pause')} Pause</button></div>
          <div class="dev-sse-log" id="devSseLog"></div>
          <details class="dev-raw"><summary>${icon('chevR')} Last raw tick</summary><pre class="code pc-json short" id="devSseRaw"></pre></details>
        </div>
      </div>
    </section>`;
  }

  function signedHTML() {
    const example = [`${brand} · Post`, 'gm from Robinhood Chain', 'Address: 0x1234…abcd', `Timestamp: ${Date.now()}`].join('\n');
    return `<section class="card dev-sec" id="dev-signed" data-anchor="signed">
      <div class="ch"><span class="pc-ic v">${icon('key')}</span><div class="grow"><h3 class="dev-h">Wallet-signed social API</h3><div class="hint">EIP-191 <code class="inl">personal_sign</code> sign-in, then one signature per write. No gas, no transactions.</div></div></div>
      <div class="cb col gap12">
        <div class="grid g4 dev-steps">
          ${[['01', 'Nonce', 'POST /api/auth/nonce { address } returns a sign-in message with Chain ID 4663 and a nonce valid for 10 minutes.'], ['02', 'Sign', 'The wallet signs the exact message with personal_sign (EIP-191).'], ['03', 'Verify', 'POST /api/auth/verify { address, message, signature } returns { token, address, user }.'], ['04', 'Bearer', 'Send Authorization: Bearer <token> on writes. Sessions last 14 days.']].map(([n, h, d]) => `<div class="box"><span class="mono dev-stepn">${n}</span><b>${h}</b><p>${esc(d)}</p></div>`).join('')}
        </div>
        <div class="grid dev-sig">
          <div class="col">
            <span class="lbl">Per-action message format</span>
            <pre class="code">${esc(example).replace(/^(.*· Post)$/m, '<span class="k">$1</span>').replace(/^(Address:|Timestamp:)/gm, '<span class="c">$1</span>')}</pre>
            <p class="sub" style="margin:0">Line 1 names the action, then the action's own lines, then the signer and a millisecond timestamp. The server recovers the signer, checks it matches the session, requires the timestamp within 15 minutes and checks the action lines against the request body.</p>
          </div>
          <div class="tbl-wrap"><table class="tbl dev-params"><thead><tr><th>Action</th><th>Required lines</th><th>Endpoint</th></tr></thead><tbody>
            ${ACTIONS.map(([a, lines, ep]) => `<tr><td><b style="font-weight:500">${esc(a)}</b></td><td class="mono sub">${lines.map(esc).join('<br>')}</td><td class="mono sub nowrap">${esc(ep)}</td></tr>`).join('')}
          </tbody></table></div>
        </div>
        <pre class="code">${codeJS(`// Signed post from the browser (after sign-in)
const message = ['${brand} · Post', body, \`Address: \${address}\`, \`Timestamp: \${Date.now()}\`].join('\\n');
const signature = await ethereum.request({ method: 'personal_sign', params: [toHex(message), address] });
await fetch('/api/v1/posts', {
  method: 'POST',
  headers: { 'content-type': 'application/json', authorization: \`Bearer \${token}\` },
  body: JSON.stringify({ body, message, signature }),
});`)}</pre>
        <div class="tbl-wrap"><table class="tbl dev-social"><thead><tr><th>Method</th><th>Path</th><th>Purpose</th><th>Body / auth</th><th class="r"></th></tr></thead><tbody>
          ${SOCIAL.map(([m, p, d, b, ex], i) => `<tr><td>${mtag(m)}</td><td><code class="dev-path sm">${esc(p)}</code></td><td class="sub">${esc(d)}</td><td class="mono sub">${esc(b || '—')}</td><td class="r">${ex ? `<button class="btn xs acc" type="button" data-stry="${i}">${icon('play')} Try</button>` : ''}</td></tr><tr class="hide dev-sout-row" data-srow="${i}"><td colspan="5"><div class="dev-out" data-sout="${i}"></div></td></tr>`).join('')}
        </tbody></table></div>
      </div>
    </section>`;
  }

  function mcpHTML() {
    return `<section class="card dev-sec" id="dev-mcp" data-anchor="mcp">
      <div class="ch"><span class="pc-ic acc">${icon('terminal')}</span><div class="grow"><h3 class="dev-h">MCP server</h3><div class="hint">Model Context Protocol over Streamable HTTP for AI agents · protocol 2025-06-18</div></div><a class="btn sm" href="/mcp">Open console ${icon('arrowR')}</a></div>
      <div class="cb col gap12">
        <div class="dev-base">${mtag('POST')}<div class="grow" style="min-width:0"><code class="dev-url">${esc(origin)}/mcp</code><div class="sub">initialize → Mcp-Session-Id header → notifications/initialized (202) → tools/list → tools/call</div></div><button class="btn xs" type="button" data-copy="${esc(origin)}/mcp">${icon('copy')} Copy</button></div>
        <pre class="code">${codeSh(`claude mcp add --transport http oravis ${origin}/mcp`)}</pre>
        <div class="row wrap gap4" id="devTools"><span class="sub">Loading the live tool list…</span></div>
        <div class="notice">${icon('clock')}<div>x402 pay-per-call is <b>coming soon</b>. Every tool is free to call today.</div></div>
      </div>
    </section>`;
  }

  function sdkHTML() {
    return `<section class="card dev-sec" id="dev-sdk" data-anchor="sdk">
      <div class="ch"><span class="pc-ic warn">${icon('codeBox')}</span><div class="grow"><h3 class="dev-h">TypeScript SDK</h3><div class="hint">Typed client for the REST API, the stream and signed actions</div></div><span class="tag warn">Coming soon</span></div>
      <div class="cb col gap12">
        <p class="dev-p">A typed SDK is in the works and has not been published to any package registry yet, so there is nothing to install today. Until it ships, every endpoint on this page works with plain <code class="inl">fetch</code> and <code class="inl">EventSource</code>, and AI agents can use the MCP server directly.</p>
        <div class="row wrap gap4"><a class="btn sm" href="/feed">${icon('feed')} Follow launch updates</a><a class="btn sm" href="/builders">${icon('codeBox')} Builder codes</a></div>
      </div>
    </section>`;
  }

  /* ---------------- try it ---------------- */
  const epOf = (key) => { const [gi, ii] = key.split('-').map(Number); return GROUPS[gi].items[ii]; };

  async function run(method, path, body, outEl) {
    outEl.innerHTML = `<div class="dev-res-h"><span class="dot v"></span><span class="mono sub">${esc(method)} ${esc(path)} · waiting…</span></div>`;
    const t0 = performance.now();
    try {
      const res = await fetch(path, { method, headers: { accept: 'application/json', ...(body !== undefined ? { 'content-type': 'application/json' } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
      const text = await res.text();
      const ms = performance.now() - t0;
      let json;
      try { json = JSON.parse(text); } catch { json = text; }
      if (!outEl.isConnected) return;
      outEl.innerHTML = `<div class="dev-res-h"><span class="dot ${res.ok ? '' : 'off'}"></span><span class="mono sub"><b class="${res.ok ? 'up' : 'down'}">${res.status}</b> ${esc(res.statusText || '')} · ${Math.round(ms)} ms · ${kb(text.length)}</span><span class="sp"></span><button class="btn xs" type="button" data-copyout>${icon('copy')} Copy</button></div><pre class="code pc-json">${hl(json, 6000)}</pre>`;
      outEl.__text = text;
    } catch (e) {
      if (!outEl.isConnected) return;
      outEl.innerHTML = `<div class="notice warn">${icon('alert')}<div>Network error: ${esc(e.message)}</div></div>`;
    }
  }

  function openEp(key, autorun) {
    const it = epOf(key);
    const b = $(`[data-epb="${key}"]`, root);
    if (!b) return;
    const opening = b.classList.contains('hide');
    if (opening) {
      b.classList.remove('hide');
      const f = $(`[data-run="${key}"]`, root);
      if (!f.u.value) f.u.value = it.ex(live);
      if (f.b && !f.b.value) f.b.value = JSON.stringify(it.body(live), null, 2);
    }
    $(`[data-ep="${key}"]`, root).classList.toggle('open', true);
    if (autorun) $(`[data-run="${key}"]`, root).requestSubmit();
  }

  function curlFor(it) {
    const u = `${origin}${it.ex(live)}`;
    return it.m === 'POST' ? `curl -s -X POST '${u}' -H 'content-type: application/json' -d '${JSON.stringify(it.body(live))}'` : `curl -s '${u}'`;
  }

  /* ---------------- SSE demo ---------------- */
  function paintLog() {
    const el = $('#devSseLog', root);
    if (!el) return;
    el.innerHTML = log.length ? log.map((l) => `<div class="dev-tick"><span class="dim">${esc(l.time)}</span><span>#${num(l.block)}</span><span>${esc(l.gas)}</span><span>${num(l.books)} books</span><span>${esc(l.vol)}</span><span class="hide-s">BTC ${esc(l.btc)}</span></div>`).join('') : '<div class="sub" style="padding:8px 2px">Waiting for the first tick…</div>';
    const st = $('#devSseStat', root);
    if (st) st.textContent = es ? `${num(ticks)} ticks · ${ticks > 1 ? ((Date.now() - firstTick) / 1000 / (ticks - 1)).toFixed(1) : '—'}s interval` : `paused · ${num(ticks)} ticks received`;
    const raw = $('#devSseRaw', root);
    if (raw && lastTick && raw.closest('details')?.open) raw.innerHTML = hl(lastTick, 5000);
  }
  function startSse() {
    if (es) return;
    es = new EventSource('/api/v1/stream');
    es.addEventListener('tick', (e) => {
      let t;
      try { t = JSON.parse(e.data); } catch { return; }
      ticks++;
      if (!firstTick) firstTick = Date.now();
      lastTick = t;
      log.unshift({ time: `${new Date(t.t || Date.now()).toISOString().slice(11, 19)} UTC`, block: t.chain?.block, gas: gwei(t.chain?.gasGwei), books: t.books?.books, vol: `${usd(t.books?.vol24)} 24h`, btc: t.perps?.BTC ? num(t.perps.BTC.px, 0) : '—' });
      if (log.length > 8) log.length = 8;
      const d = $('#devSseDot', root);
      if (d) { d.classList.remove('off'); d.classList.remove('dev-flash'); void d.offsetWidth; d.classList.add('dev-flash'); }
      paintLog();
    });
    es.onerror = () => { const d = $('#devSseDot', root); if (d) d.classList.add('off'); };
    const btn = $('[data-act="sse"]', root);
    if (btn) btn.innerHTML = `${icon('pause')} Pause`;
    paintLog();
  }
  function stopSse() {
    es?.close();
    es = null;
    const btn = $('[data-act="sse"]', root);
    if (btn) btn.innerHTML = `${icon('play')} Resume`;
    const d = $('#devSseDot', root);
    if (d) d.classList.add('off');
    paintLog();
  }

  /* ---------------- outline scroll spy ---------------- */
  const io = new IntersectionObserver((entries) => {
    for (const en of entries) {
      if (!en.isIntersecting) continue;
      const id = en.target.dataset.anchor;
      for (const a of $$('.dev-outline a', root)) a.classList.toggle('on', a.dataset.sec === id);
    }
  }, { rootMargin: '-90px 0px -65% 0px' });
  $$('[data-anchor]', root).forEach((s) => io.observe(s));
  const goTo = (id) => { const el = $(`#dev-${id}`, root); if (el) window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - 84, behavior: 'smooth' }); };

  /* ---------------- events ---------------- */
  const offs = [
    on(root, 'click', '.dev-outline a', (e, a) => { e.preventDefault(); goTo(a.dataset.sec); }),
    on(root, 'click', '#devTabs [data-go]', (e, b) => { setSeg($('#devTabs', root), 'data-go', b.dataset.go); goTo(b.dataset.go); }),
    on(root, 'click', '[data-qs]', (e, b) => { qs = b.dataset.qs; setSeg($('#devQs', root), 'data-qs', qs); $$('[data-qsp]', root).forEach((p) => p.classList.toggle('hide', p.dataset.qsp !== qs)); }),
    on(root, 'click', '[data-copy]', async (e, b) => { await copyText(b.dataset.copy); toast('Copied to clipboard'); }),
    on(root, 'click', '[data-try]', (e, b) => openEp(b.dataset.try, true)),
    on(root, 'click', '.dev-eph', (e, h) => { if (e.target.closest('button')) return; const key = h.parentElement.dataset.ep; const body = $(`[data-epb="${key}"]`, root); if (body && !body.classList.contains('hide')) { body.classList.add('hide'); h.parentElement.classList.remove('open'); } else openEp(key, false); }),
    on(root, 'click', '[data-curl]', async (e, b) => { await copyText(curlFor(epOf(b.dataset.curl))); toast('curl command copied'); }),
    on(root, 'submit', '[data-run]', (e, f) => {
      e.preventDefault();
      const key = f.dataset.run;
      const it = epOf(key);
      const path = f.u.value.trim();
      if (!path.startsWith('/api/')) { toast('Path must start with /api/', 'err'); return; }
      let body;
      if (f.b) { try { body = f.b.value.trim() ? JSON.parse(f.b.value) : {}; } catch (err) { toast(`Invalid JSON body: ${err.message}`, 'err'); return; } }
      run(it.m, path, body, $(`[data-out="${key}"]`, root));
    }),
    on(root, 'click', '[data-stry]', (e, b) => {
      const i = Number(b.dataset.stry);
      const row = $(`[data-srow="${i}"]`, root);
      row.classList.remove('hide');
      run('GET', SOCIAL[i][4], undefined, $(`[data-sout="${i}"]`, root));
    }),
    on(root, 'click', '[data-copyout]', async (e, b) => { const out = b.closest('.dev-out'); if (out?.__text) { await copyText(out.__text); toast('Response copied'); } }),
    on(root, 'click', '[data-act="sse"]', () => (es ? stopSse() : startSse())),
    on(root, 'toggle', '.dev-raw', () => paintLog(), true),
  ];
  let lastBlock = 0;
  const unTick = sub('tick', (l) => {
    const c = l?.chain || {};
    if (c.block && c.block !== lastBlock) {
      lastBlock = c.block;
      const b = $('#devBlock', root);
      if (b) b.textContent = `#${num(c.block)}`;
      const s = $('#devBps', root);
      if (s) s.textContent = c.bps ? `${c.bps.toFixed(2)} blocks/s · ${gwei(c.gasGwei)}` : '—';
    }
  });

  startSse();

  // Live ids for runnable examples + the live MCP tool list.
  const [boards, whales, parlay] = await Promise.all([
    api('boards?limit=6&sort=vol24').catch(() => null),
    api('whales?limit=1&sort=notional').catch(() => null),
    api('parlay?n=2').catch(() => null),
  ]);
  if (!isCurrent()) { stopSse(); io.disconnect(); offs.forEach((f) => f()); unTick(); return undefined; }
  loadOrvs().then((i) => {
    const el = $('#devLimits', root);
    if (!el || !i.live) return;
    el.innerHTML = `<div class="notice">${icon('bolt')}<div><b>Rate limits.</b> Calls from outside the site get ${i.apiLimits.anon} REST requests and ${i.mcpLimits.anon} MCP tool calls a minute. Wallets holding ${fmtOrvs(i.holderMin)} $ORVS (held or staked) get ${i.apiLimits.holder} and ${i.mcpLimits.holder}: sign in with the wallet and send the session token as <code class="inl">Authorization: Bearer</code>. A 429 answer says the limit was reached.</div></div>`;
  });
  const b0 = boards?.boards?.find((b) => b.markets?.[0]?.tokens?.[0]);
  if (b0) { live.boardId = b0.id; live.eventId = b0.eventId || b0.markets[0].eventId || ''; live.token = b0.markets[0].tokens[0]; }
  live.whale = whales?.positions?.[0]?.address || '';
  live.legs = (parlay?.legs || []).map((l) => ({ marketId: l.marketId, side: l.side }));
  loadTools();

  async function loadTools() {
    const el = $('#devTools', root);
    const rpc = (body, sid) => fetch('/mcp', { method: 'POST', headers: { 'content-type': 'application/json', ...(sid ? { 'mcp-session-id': sid, 'mcp-protocol-version': '2025-06-18' } : {}) }, body: JSON.stringify(body) });
    try {
      const r1 = await rpc({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'oravis-docs', version: '1.0.0' } } });
      const sid = r1.headers.get('mcp-session-id');
      await rpc({ jsonrpc: '2.0', method: 'notifications/initialized' }, sid);
      const j = await (await rpc({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, sid)).json();
      if (sid) fetch('/mcp', { method: 'DELETE', headers: { 'mcp-session-id': sid } }).catch(() => {});
      const tools = j?.result?.tools || [];
      if (!el?.isConnected) return;
      el.innerHTML = tools.length ? `<span class="lbl" style="margin-right:4px">${tools.length} live tools</span>${tools.map((t) => `<span class="pc-chip sm" title="${esc(t.description || '')}">${esc(t.name)}</span>`).join('')}` : '<span class="sub">No tools returned.</span>';
    } catch {
      if (el?.isConnected) el.innerHTML = '<span class="sub down">Could not reach /mcp.</span>';
    }
  }

  return () => {
    stopSse();
    io.disconnect();
    offs.forEach((f) => f());
    unTick();
  };
}

