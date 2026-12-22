// $ORVS holder utilities: on-chain reads (wallet balance, stake, supply) and the rules every utility checks.
// Holdings are the wallet's $ORVS balance plus what it has staked in the staking contract (contracts/). Both are
// read live from Robinhood Chain over JSON-RPC, so a wallet's standing always follows the chain.
// Everything here is off until config.orvs holds both the token and the staking address.
import { config } from './config.js';
import { fetchJSON, isAddress, logger, cached } from './util.js';

const log = logger('orvs');

export const orvsLive = () => isAddress(config.orvs.token) && isAddress(config.orvs.staking);

// Holding tiers, as a share of the total supply. They are the Season 1 tiers (server/points.js): a wallet sits at the
// higher of its points tier and its $ORVS tier. The Initiate amount is also the holder minimum and the proposal lock.
export const TOKEN_TIERS = [
  { name: 'Initiate', share: 0.00001 },
  { name: 'Strategist', share: 0.0001 },
  { name: 'Architect', share: 0.0005 },
  { name: 'Sovereign', share: 0.001 },
];
export const SIGNAL_DELAY_MIN = 15; // non-holders see new agent calls this many minutes after they are published
export const ARB_FREE_SETS = 3; // non-holders see this many arbitrage sets
export const MCP_LIMITS = { anon: 60, holder: 600 }; // MCP tool calls per minute
export const API_LIMITS = { anon: 120, holder: 1200 }; // REST requests per minute from outside the site
export const AGENT_LIMITS = { perWallet: 1, openCalls: 8, perTick: 2 };

// The first holder vote. It opens when the utilities switch on and runs for `days` days.
export const POLL = {
  id: 'next-desk',
  question: 'Which desk should Oravis build next?',
  days: 14,
  options: [
    { id: 'dark-pool', label: 'Dark Pool', icon: 'moon', desc: 'A sealed-bid outcome book. Orders are committed as hashes and revealed together, so nobody sees size or price before a batch clears.' },
    { id: 'zero-loss', label: 'Zero-Loss Parlays', icon: 'shieldCheck', desc: 'Principal-protected parlays. Only the yield on your deposit buys the ticket, and the principal comes back at the end of the term.' },
  ],
};

const SEL = {
  decimals: '0x313ce567',
  symbol: '0x95d89b41',
  totalSupply: '0x18160ddd',
  balanceOf: '0x70a08231',
  stakedOf: '0xaf500ba3',
  positionOf: '0xfd2d39c5',
  cooldown: '0x787a08a6',
  stakingOpen: '0x38760298',
  totalStaked: '0x817b1cd2',
  token: '0xfc0c546a',
};
const word = (a) => String(a).toLowerCase().replace(/^0x/, '').padStart(64, '0');
const call = (to, sel, arg) => ({ to, data: sel + (arg ? word(arg) : '') });
const words = (hex) => (String(hex || '0x').slice(2).match(/.{64}/g) || []).map((w) => BigInt('0x' + w));

let rpcId = 1;
// The chain's own public RPC rate-limits shared egress IPs (a Cloudflare Worker gets HTTP 429 there), so reads fall
// back to dRPC's keyless public endpoint for Robinhood Chain. Its free plan takes at most 3 calls per batch.
const RPC_FALLBACKS = [{ url: 'https://robinhood.drpc.org', batch: 3 }];
const endpoints = () => {
  const list = [{ url: config.chain.rpc, batch: 40 }, { url: config.chain.publicRpc, batch: 40 }, ...RPC_FALLBACKS];
  return list.filter((e, i) => e.url && list.findIndex((x) => x.url === e.url) === i);
};
const benched = new Map(); // url -> time until which it is skipped after failing

async function batchOn({ url, batch }, calls) {
  const parts = [];
  for (let i = 0; i < calls.length; i += batch) parts.push(calls.slice(i, i + batch));
  const answers = await Promise.all(parts.map(async (chunk) => {
    const ids = chunk.map(() => rpcId++);
    const body = chunk.map((c, k) => ({ jsonrpc: '2.0', id: ids[k], method: 'eth_call', params: [{ to: c.to, data: c.data }, 'latest'] }));
    const res = await fetchJSON(url, { method: 'POST', body, timeout: 8000, retries: 0 });
    if (!Array.isArray(res)) throw new Error(res?.error?.message || 'Robinhood Chain RPC did not answer the batch');
    const byId = new Map(res.map((r) => [r.id, r]));
    return ids.map((k) => {
      const r = byId.get(k);
      if (!r || r.error) throw new Error(r?.error?.message || 'Robinhood Chain RPC call failed');
      return r.result;
    });
  }));
  return answers.flat();
}

/** eth_call for each { to, data }, sent as JSON-RPC batches. Returns the result hex of each call, in order. */
export async function ethCalls(calls) {
  if (!calls.length) return [];
  const all = endpoints();
  const now = Date.now();
  const order = [...all.filter((e) => !(benched.get(e.url) > now)), ...all.filter((e) => benched.get(e.url) > now)];
  let first;
  for (const e of order) {
    try {
      const out = await batchOn(e, calls);
      benched.delete(e.url);
      return out;
    } catch (err) {
      first ||= err;
      benched.set(e.url, Date.now() + 5 * 60e3);
    }
  }
  throw first;
}

function decodeString(hex) {
  try {
    const h = String(hex).slice(2);
    const len = Number(BigInt('0x' + h.slice(64, 128)));
    const bytes = new Uint8Array((h.slice(128, 128 + len * 2).match(/.{2}/g) || []).map((x) => parseInt(x, 16)));
    return new TextDecoder().decode(bytes);
  } catch {
    return '';
  }
}

// Whole-token amount rounded to two significant figures: 9,998.7 and 10,000.5 both become 10,000.
function nice(x) {
  if (!(x > 0)) return 0;
  const p = 10 ** Math.max(0, Math.floor(Math.log10(x)) - 1);
  return Math.max(1, Math.round(x / p) * p);
}
const toRaw = (tokens, decimals) => BigInt(Math.round(tokens)) * 10n ** BigInt(decimals);
export const units = (raw, decimals) => Number(BigInt(raw)) / 10 ** decimals;

/** Token and staking contract facts, refreshed every 5 minutes. */
export const orvsMeta = cached(60e3, async () => {
  const { token, staking } = config.orvs;
  const [dec, sym, supply, cooldown, open, totalStaked, stakingToken] = await ethCalls([
    call(token, SEL.decimals), call(token, SEL.symbol), call(token, SEL.totalSupply),
    call(staking, SEL.cooldown), call(staking, SEL.stakingOpen), call(staking, SEL.totalStaked), call(staking, SEL.token),
  ]);
  const decimals = Number(BigInt(dec));
  const supplyRaw = BigInt(supply);
  const supplyTokens = units(supplyRaw, decimals);
  const tiers = TOKEN_TIERS.map((t) => {
    const min = nice(supplyTokens * t.share);
    return { name: t.name, share: t.share, min, minRaw: toRaw(min, decimals).toString() };
  });
  const linked = '0x' + words(stakingToken)[0]?.toString(16).padStart(40, '0') === token.toLowerCase();
  if (!linked) log('the staking contract does not stake', token);
  return {
    token, staking, chainId: config.chain.id, symbol: decodeString(sym) || config.brand.ticker, decimals,
    supply: supplyTokens, totalStaked: units(totalStaked, decimals), cooldown: Number(BigInt(cooldown)),
    stakingOpen: BigInt(open) === 1n, linked, tiers, holderMin: tiers[0].min, lockMin: tiers[0].min, at: Date.now(),
  };
}, { swr: true });

const holdingsCache = new Map(); // address -> last reading (kept when a later read fails)

function standing(meta, address, heldRaw, stakedRaw, extra = {}) {
  const totalRaw = heldRaw + stakedRaw;
  let tierIdx = 0;
  meta.tiers.forEach((t, i) => { if (totalRaw >= BigInt(t.minRaw)) tierIdx = i + 1; });
  const r = {
    address, held: units(heldRaw, meta.decimals), staked: units(stakedRaw, meta.decimals), total: units(totalRaw, meta.decimals),
    totalRaw: totalRaw.toString(), tierIdx, tier: tierIdx ? meta.tiers[tierIdx - 1].name : null,
    holder: tierIdx >= 1, canLock: meta.linked && stakedRaw >= BigInt(meta.tiers[0].minRaw), at: Date.now(), ...extra,
  };
  holdingsCache.set(address, r);
  if (holdingsCache.size > 5000) holdingsCache.delete(holdingsCache.keys().next().value);
  return r;
}

/** One wallet's $ORVS standing straight from the chain: balance, stake, cooldown and the utilities it unlocks. */
export async function readHoldings(addr) {
  if (!orvsLive()) throw new Error('$ORVS is not configured on this server');
  const address = String(addr).toLowerCase();
  if (!isAddress(address)) throw new Error('invalid address');
  const meta = await orvsMeta();
  const [bal, pos] = await ethCalls([call(meta.token, SEL.balanceOf, address), call(meta.staking, SEL.positionOf, address)]);
  const [staked = 0n, cooling = 0n, unlockAt = 0n, since = 0n] = words(pos);
  return standing(meta, address, BigInt(bal), staked, {
    cooling: units(cooling, meta.decimals), coolingRaw: cooling.toString(), heldRaw: BigInt(bal).toString(), stakedRaw: staked.toString(),
    unlockAt: Number(unlockAt) * 1000 || null, since: Number(since) * 1000 || null,
  });
}

/** readHoldings, cached for 30 seconds per wallet. fresh=true reads the chain now and replaces the cached reading. */
const reads = new Map(); // address -> { at, p }
export function holdings(addr, { fresh = false } = {}) {
  const a = String(addr || '').toLowerCase();
  const hit = reads.get(a);
  if (!fresh && hit && Date.now() - hit.at < 30e3) return hit.p;
  const p = readHoldings(a);
  reads.set(a, { at: Date.now(), p });
  if (reads.size > 5000) reads.delete(reads.keys().next().value);
  p.catch(() => { if (reads.get(a)?.p === p) reads.delete(a); });
  return p;
}

/** The last reading for a wallet without touching the chain (null when it was never read). */
export const lastHoldings = (addr) => holdingsCache.get(String(addr || '').toLowerCase()) || null;

/** Re-reads many wallets at once (balance and stake), in batches. Returns a Map of address -> standing. */
export async function refreshHoldings(addrs) {
  const list = [...new Set(addrs.map((a) => String(a).toLowerCase()).filter(isAddress))];
  const out = new Map();
  if (!orvsLive() || !list.length) return out;
  const meta = await orvsMeta();
  const res = await ethCalls(list.flatMap((a) => [call(meta.token, SEL.balanceOf, a), call(meta.staking, SEL.stakedOf, a)]));
  list.forEach((a, i) => out.set(a, standing(meta, a, BigInt(res[2 * i]), BigInt(res[2 * i + 1]))));
  return out;
}

/** True when the wallet holds at least the holder minimum (held + staked). Any read failure counts as not a holder. */
export async function isHolder(addr) {
  if (!orvsLive() || !addr) return false;
  try {
    return (await holdings(addr)).holder;
  } catch (e) {
    log('holder check failed', e.message);
    return lastHoldings(addr)?.holder || false;
  }
}

/** Throws (status 403) unless the wallet holds the holder minimum. Does nothing while $ORVS is off. */
export async function requireHolder(addr, what) {
  if (!orvsLive()) return null;
  const meta = await orvsMeta();
  const h = await holdings(addr).catch(() => lastHoldings(addr));
  if (!h) throw Object.assign(new Error('Could not read your $ORVS balance from Robinhood Chain. Try again in a moment.'), { code: 503 });
  if (!h.holder) throw Object.assign(new Error(`${what} needs ${meta.holderMin.toLocaleString('en-US')} $ORVS, held or staked. This wallet has ${h.total.toLocaleString('en-US', { maximumFractionDigits: 2 })}.`), { code: 403 });
  return h;
}

/** Throws (status 403) unless the wallet has the lock amount staked. Does nothing while $ORVS is off. */
export async function requireLock(addr, what) {
  if (!orvsLive()) return null;
  const meta = await orvsMeta();
  if (!meta.linked) throw Object.assign(new Error('The staking contract is not linked to $ORVS.'), { code: 503 });
  const h = await holdings(addr).catch(() => null);
  if (!h) throw Object.assign(new Error('Could not read your stake from Robinhood Chain. Try again in a moment.'), { code: 503 });
  if (!h.canLock) throw Object.assign(new Error(`${what} needs ${meta.lockMin.toLocaleString('en-US')} $ORVS staked as a lock. This wallet has ${h.staked.toLocaleString('en-US', { maximumFractionDigits: 2 })} staked. Stake on the Stake page; you can unstake it later.`), { code: 403 });
  return h;
}

/** The public $ORVS config the pages read (GET /api/v1/orvs). */
export async function orvsInfo() {
  if (!orvsLive()) return { live: false, ticker: config.brand.ticker };
  const meta = await orvsMeta();
  return {
    live: true, ...meta, ticker: config.brand.ticker, chain: config.chain.name, explorer: config.chain.explorer,
    signalDelayMin: SIGNAL_DELAY_MIN, arbFreeSets: ARB_FREE_SETS, mcpLimits: MCP_LIMITS, apiLimits: API_LIMITS, agentLimits: AGENT_LIMITS,
    poll: { id: POLL.id, question: POLL.question, days: POLL.days, options: POLL.options },
  };
}

// Per-minute limiter keyed by wallet (holders) or IP. Returns null when allowed, or the limit that was hit.
const hits = new Map();
export function overLimit(key, max) {
  const now = Date.now();
  const h = (hits.get(key) || []).filter((t) => now - t < 60e3);
  if (h.length >= max) return max;
  h.push(now);
  hits.set(key, h);
  if (hits.size > 20000) hits.clear();
  return null;
}
