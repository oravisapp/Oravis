// Live perp prices and the whale liquidation radar, from the public Hyperliquid info API.
import { config } from './config.js';
import { fetchJSON, logger, cached, num, isAddress, normCdf, sleep } from './util.js';

const log = logger('perps');
const HL = config.upstream.hl;
const info = (body, timeout = 12000) => fetchJSON(HL, { method: 'POST', body, timeout, retries: 1 });

export const hl = {
  mids: {}, // coin -> mid price (perps only)
  ctx: {}, // coin -> { mark, oracle, prevDay, change24Pct, dayVolume, openInterest, funding, maxLeverage }
  coins: [],
  vol: {}, // coin -> hourly sigma of log returns
  tracked: new Map(), // address -> { seen, source, notional }
  accounts: new Map(), // address -> { positions, accountValue, at }
  whales: [], // flattened positions
  updatedAt: 0,
  whalesAt: 0,
  ok: false,
};

async function pollMids() {
  try {
    const all = await info({ type: 'allMids' }, 8000);
    const mids = {};
    for (const [k, v] of Object.entries(all)) if (!k.startsWith('@') && !k.startsWith('#')) mids[k] = num(v);
    hl.mids = mids;
    hl.updatedAt = Date.now();
    hl.ok = true;
  } catch (e) {
    hl.ok = Object.keys(hl.mids).length > 0;
  }
}

async function pollCtx() {
  try {
    const [meta, ctxs] = await info({ type: 'metaAndAssetCtxs' }, 12000);
    const out = {};
    meta.universe.forEach((u, i) => {
      if (u.isDelisted) return;
      const c = ctxs[i] || {};
      const mark = num(c.markPx);
      const prev = num(c.prevDayPx);
      out[u.name] = {
        mark, oracle: num(c.oraclePx), mid: num(c.midPx, mark), prevDay: prev,
        change24Pct: prev ? ((mark - prev) / prev) * 100 : 0,
        dayVolume: num(c.dayNtlVlm), openInterest: num(c.openInterest) * mark,
        funding: num(c.funding), maxLeverage: u.maxLeverage, szDecimals: u.szDecimals,
      };
    });
    hl.ctx = out;
    hl.coins = Object.entries(out).sort((a, b) => b[1].dayVolume - a[1].dayVolume).map(([k]) => k);
  } catch (e) {
    log('ctx failed', e.message);
  }
}

export const markOf = (coin) => hl.mids[coin] || hl.ctx[coin]?.mark || 0;

// ---- Whale discovery: large recent prints + the public leaderboard ----

function track(address, source, notional = 0) {
  if (!isAddress(address)) return;
  const a = address.toLowerCase();
  const cur = hl.tracked.get(a);
  hl.tracked.set(a, { seen: Date.now(), source: cur?.source || source, notional: Math.max(notional, cur?.notional || 0) });
  if (hl.tracked.size > 700) {
    const oldest = [...hl.tracked.entries()].sort((x, y) => x[1].seen - y[1].seen).slice(0, 80);
    for (const [k] of oldest) if (!hl.accounts.get(k)?.positions?.length) hl.tracked.delete(k);
  }
}

async function pollPrints() {
  const coins = (hl.coins.length ? hl.coins : ['BTC', 'ETH', 'SOL', 'HYPE']).slice(0, 6);
  for (const coin of coins) {
    try {
      const trades = await info({ type: 'recentTrades', coin }, 8000);
      for (const t of trades || []) {
        const n = num(t.px) * num(t.sz);
        if (n >= 25000 && Array.isArray(t.users)) t.users.forEach((u) => track(u, 'print', n));
      }
    } catch {}
    await sleep(250);
  }
}

async function loadLeaderboard() {
  try {
    const res = await fetchJSON(config.upstream.hlStats, { timeout: 60000, retries: 1 });
    const rows = (res.leaderboardRows || [])
      .map((r) => {
        const day = (r.windowPerformances || []).find((w) => w[0] === 'day')?.[1] || {};
        const month = (r.windowPerformances || []).find((w) => w[0] === 'month')?.[1] || {};
        return {
          address: r.ethAddress, accountValue: num(r.accountValue), name: r.displayName || null,
          dayPnl: num(day.pnl), dayRoi: num(day.roi), dayVolume: num(day.vlm), monthPnl: num(month.pnl), monthVolume: num(month.vlm),
        };
      })
      .filter((r) => isAddress(r.address));
    hl.leaderboard = {
      at: Date.now(),
      byDayVolume: [...rows].sort((a, b) => b.dayVolume - a.dayVolume).slice(0, 100),
      byDayPnl: [...rows].sort((a, b) => b.dayPnl - a.dayPnl).slice(0, 100),
      byAccount: [...rows].sort((a, b) => b.accountValue - a.accountValue).slice(0, 100),
      total: rows.length,
    };
    // Active high-volume traders are the ones most likely to carry leveraged size.
    hl.leaderboard.byDayVolume.slice(0, 120).forEach((r) => track(r.address, 'leaderboard', r.dayVolume));
    log('leaderboard loaded', rows.length, 'accounts');
  } catch (e) {
    log('leaderboard failed', e.message);
  }
}

function parseState(address, st) {
  const positions = (st.assetPositions || [])
    .map((ap) => ap.position)
    .filter(Boolean)
    .map((p) => {
      const szi = num(p.szi);
      const coin = p.coin;
      const mark = markOf(coin) || num(p.positionValue) / Math.abs(szi || 1);
      const liq = p.liquidationPx == null ? null : num(p.liquidationPx);
      const notional = Math.abs(szi) * mark;
      const dist = liq && mark ? Math.abs(mark - liq) / mark : null;
      return {
        address, coin, side: szi > 0 ? 'LONG' : 'SHORT', size: Math.abs(szi), entry: num(p.entryPx), mark, liq,
        notional, leverage: num(p.leverage?.value, 1), marginType: p.leverage?.type || 'cross',
        margin: num(p.marginUsed), upnl: num(p.unrealizedPnl), roe: num(p.returnOnEquity) * 100,
        funding: num(p.cumFunding?.sinceOpen), distance: dist,
      };
    });
  return {
    address, positions, at: Date.now(),
    accountValue: num(st.marginSummary?.accountValue),
    marginUsed: num(st.marginSummary?.totalMarginUsed),
    notional: num(st.marginSummary?.totalNtlPos),
    withdrawable: num(st.withdrawable),
  };
}

export const accountState = cached(5000, async (address) => {
  if (!isAddress(address)) throw new Error('invalid address');
  const a = address.toLowerCase();
  const st = await info({ type: 'clearinghouseState', user: a });
  const parsed = parseState(a, st);
  for (const p of parsed.positions) enrich(p);
  return parsed;
});

let cursor = 0;
async function pollAccounts() {
  const list = [...hl.tracked.keys()];
  if (!list.length) return;
  const batch = [];
  const n = config.light ? 14 : 36;
  for (let i = 0; i < n && i < list.length; i++) batch.push(list[(cursor + i) % list.length]);
  cursor = (cursor + n) % Math.max(list.length, 1);
  for (const a of batch) {
    try {
      const st = await info({ type: 'clearinghouseState', user: a }, 8000);
      hl.accounts.set(a, parseState(a, st));
    } catch {}
    await sleep(120);
  }
  rebuildWhales();
}

function touchProb(coin, distance, hours = 24) {
  const sigma = hl.vol[coin] || 0.006;
  if (distance == null) return null;
  const d = Math.log(1 + distance);
  const z = d / (sigma * Math.sqrt(hours));
  return Math.min(0.995, Math.max(0.002, 2 * (1 - normCdf(z))));
}

function enrich(p) {
  p.mark = markOf(p.coin) || p.mark;
  if (p.liq) p.distance = Math.abs(p.mark - p.liq) / p.mark;
  p.notional = p.size * p.mark;
  p.tier = p.distance == null ? 'safe' : p.distance <= 0.05 ? 'critical' : p.distance <= 0.12 ? 'risk' : 'safe';
  p.touch24 = touchProb(p.coin, p.distance);
  p.harpoon = p.touch24 ? 1 / p.touch24 : null;
  p.shield = p.touch24 ? 1 / (1 - p.touch24) : null;
  p.sigmaH = hl.vol[p.coin] || null;
  return p;
}

function rebuildWhales() {
  const out = [];
  for (const acc of hl.accounts.values()) {
    for (const p of acc.positions) {
      if (p.notional < 5000 || !p.liq) continue;
      out.push(enrich({ ...p, accountValue: acc.accountValue }));
    }
  }
  hl.whales = out.sort((a, b) => (a.distance ?? 9) - (b.distance ?? 9));
  hl.whalesAt = Date.now();
}

async function pollVol() {
  const coins = [...new Set(['BTC', 'ETH', 'SOL', 'HYPE', ...hl.whales.slice(0, 40).map((w) => w.coin)])].slice(0, 14);
  const end = Date.now();
  for (const coin of coins) {
    try {
      const candles = await info({ type: 'candleSnapshot', req: { coin, interval: '1h', startTime: end - 72 * 3600e3, endTime: end } });
      const closes = (candles || []).map((c) => num(c.c)).filter(Boolean);
      if (closes.length > 10) {
        const r = [];
        for (let i = 1; i < closes.length; i++) r.push(Math.log(closes[i] / closes[i - 1]));
        const mean = r.reduce((s, x) => s + x, 0) / r.length;
        const varr = r.reduce((s, x) => s + (x - mean) ** 2, 0) / (r.length - 1);
        hl.vol[coin] = Math.sqrt(varr);
      }
    } catch {}
    await sleep(200);
  }
}

export const candles = cached(30000, async (key) => {
  const [coin, interval = '1h', hours = '48'] = key.split('|');
  const end = Date.now();
  const res = await info({ type: 'candleSnapshot', req: { coin, interval, startTime: end - Number(hours) * 3600e3, endTime: end } });
  return (res || []).map((c) => ({ t: c.t, o: num(c.o), h: num(c.h), l: num(c.l), c: num(c.c), v: num(c.v) }));
});

export function whaleSummary() {
  const w = hl.whales;
  return {
    tracked: hl.tracked.size,
    scanned: hl.accounts.size,
    positions: w.length,
    notional: w.reduce((s, x) => s + x.notional, 0),
    critical: w.filter((x) => x.tier === 'critical').length,
    risk: w.filter((x) => x.tier !== 'safe').length,
    mega: w.filter((x) => x.notional >= 50000).length,
    nearest: w[0]?.distance ?? null,
    // Best payout among positions genuinely near their cliff (deep-out-of-range ones floor at 1/0.002).
    topHarpoon: Math.min(100, w.filter((x) => x.tier === 'critical').reduce((m, x) => Math.max(m, x.harpoon || 0), 0)),
    at: hl.whalesAt,
  };
}

export function startPerps() {
  pollMids();
  pollCtx().then(() => pollVol());
  setInterval(pollMids, config.light ? 5000 : 3000);
  setInterval(pollCtx, 15000);
  setTimeout(loadLeaderboard, 1500);
  setInterval(loadLeaderboard, 6 * 3600e3);
  setTimeout(pollPrints, 3000);
  setInterval(pollPrints, config.light ? 90000 : 30000);
  setTimeout(pollAccounts, 6000);
  setInterval(pollAccounts, 15000);
  setInterval(pollVol, 15 * 60e3);
  setInterval(() => hl.whales.forEach(enrich), 3000);
}
