// Season 1 points: every award is tied to a verified wallet action stored on the server.
import { db, save, lc } from './store.js';
import { walletInfo } from './chain.js';
import { orvsLive, holdings, lastHoldings } from './orvs.js';

export const RULES = {
  signin: { pts: 5, daily: 1, pillar: 'activity', label: 'Wallet verification' },
  checkin: { pts: 10, daily: 1, pillar: 'activity', label: 'Daily signed check-in' },
  handle: { pts: 50, once: true, pillar: 'identity', label: 'Claimed @handle' },
  post: { pts: 20, daily: 5, pillar: 'social', label: 'Signed dispatch' },
  like_received: { pts: 2, daily: 60, pillar: 'social', label: 'Like received' },
  follow_received: { pts: 5, daily: 60, pillar: 'social', label: 'New follower' },
  builder_code: { pts: 150, once: true, pillar: 'builder', label: 'Builder code registered' },
  action_link: { pts: 25, daily: 5, pillar: 'builder', label: 'Action link minted' },
  link_click: { pts: 1, daily: 250, pillar: 'builder', label: 'Action link click' },
  proposal: { pts: 60, daily: 3, pillar: 'builder', label: 'Market proposal' },
  vote_received: { pts: 3, daily: 100, pillar: 'builder', label: 'Proposal upvote' },
  agent_run: { pts: 3, daily: 20, pillar: 'agents', label: 'Agent desk run' },
  duel_open: { pts: 15, daily: 5, pillar: 'duels', label: 'Duel opened' },
  duel_accept: { pts: 15, daily: 5, pillar: 'duels', label: 'Duel accepted' },
  duel_win: { pts: 75, daily: 20, pillar: 'duels', label: 'Duel won' },
};

export const TIERS = [
  { name: 'Unranked', min: 0, bps: 0, boost: 1 },
  { name: 'Initiate', min: 250, bps: 5, boost: 1.05 },
  { name: 'Strategist', min: 2500, bps: 12, boost: 1.1 },
  { name: 'Architect', min: 12500, bps: 20, boost: 1.25 },
  { name: 'Sovereign', min: 50000, bps: 35, boost: 1.5 },
];

const day = () => new Date().toISOString().slice(0, 10);

function ledger(addr) {
  const a = lc(addr);
  if (!db.points[a]) db.points[a] = { base: 0, referral: 0, total: 0, pillars: {}, events: [], daily: {} };
  return db.points[a];
}

export function award(addr, type, meta = {}) {
  const rule = RULES[type];
  if (!rule) return 0;
  const L = ledger(addr);
  const key = `${type}:${day()}`;
  if (rule.once && L.events.some((e) => e.type === type)) return 0;
  if (rule.daily && (L.daily[key] || 0) >= rule.daily) return 0;
  L.daily[key] = (L.daily[key] || 0) + 1;
  // Daily counters older than a week are pruned.
  for (const k of Object.keys(L.daily)) if (k.split(':')[1] < new Date(Date.now() - 7 * 864e5).toISOString().slice(0, 10)) delete L.daily[k];
  const ref = db.referrals[lc(addr)];
  // The wallet's tier boost (the higher of its points tier and its $ORVS tier) and the +5% for a bound referral code.
  const boost = (ref?.referrer ? 1.05 : 1) * effectiveTier(L.total, lastHoldings(addr)?.tierIdx || 0).boost;
  const pts = rule.pts * boost;
  L.base += pts;
  L.pillars[rule.pillar] = (L.pillars[rule.pillar] || 0) + pts;
  L.events.unshift({ type, pts, at: Date.now(), label: rule.label, ...meta });
  if (L.events.length > 120) L.events.length = 120;
  if (ref?.referrer) {
    const R = ledger(ref.referrer);
    const cut = rule.pts * 0.1;
    R.referral += cut;
    R.pillars.referral = (R.pillars.referral || 0) + cut;
  }
  recompute(addr);
  if (ref?.referrer) recompute(ref.referrer);
  save();
  return pts;
}

function recompute(addr) {
  const L = ledger(addr);
  L.total = L.base + L.referral + (L.chain || 0);
}

export function tierFor(total) {
  let t = TIERS[0];
  for (const x of TIERS) if (total >= x.min) t = x;
  const next = TIERS[TIERS.indexOf(t) + 1] || null;
  return { ...t, next, progress: next ? (total - t.min) / (next.min - t.min) : 1 };
}

/** The tier a wallet earns at: its points tier, or its $ORVS tier (held + staked) when that one is higher. */
export function effectiveTier(total, tokenTierIdx = 0) {
  const byPoints = tierFor(total);
  const idx = TIERS.findIndex((t) => t.name === byPoints.name);
  if (!(tokenTierIdx > idx)) return { ...byPoints, via: 'points' };
  const t = TIERS[Math.min(tokenTierIdx, TIERS.length - 1)];
  return { ...byPoints, name: t.name, bps: t.bps, boost: t.boost, via: 'orvs' };
}

export function referralCode(addr) {
  const a = lc(addr);
  if (!db.referrals[a]) db.referrals[a] = {};
  if (!db.referrals[a].code) {
    db.referrals[a].code = `OR-${a.slice(2, 8).toUpperCase()}`;
    save();
  }
  return db.referrals[a].code;
}

export function bindReferral(addr, code) {
  const a = lc(addr);
  const c = String(code || '').trim().toUpperCase();
  const owner = Object.entries(db.referrals).find(([, r]) => r.code === c)?.[0]
    || Object.keys(db.users).find((u) => `OR-${u.slice(2, 8).toUpperCase()}` === c);
  if (!owner) throw new Error('referral code not found');
  if (owner === a) throw new Error('you cannot use your own code');
  if (!db.referrals[a]) db.referrals[a] = {};
  if (db.referrals[a].referrer) throw new Error('a referral code is already bound to this wallet');
  db.referrals[a].referrer = owner;
  db.referrals[a].boundAt = Date.now();
  save();
  return owner;
}

export async function pointsFor(addr) {
  const a = lc(addr);
  // Read-only for wallets that never signed in: nothing is stored for them.
  const known = Boolean(db.points[a] || db.users[a]);
  const L = known ? ledger(a) : { base: 0, referral: 0, total: 0, pillars: {}, events: [], daily: {} };
  // On-chain pillar: Robinhood Chain transaction history of the wallet (read live).
  let chain = null;
  try {
    chain = await walletInfo(a);
    L.chain = Math.min(2500, chain.txCount * 4);
  } catch {}
  if (known) recompute(a);
  else L.total = L.base + L.referral + (L.chain || 0);
  const standings = standingsList();
  const rank = standings.findIndex((s) => s.address === a) + 1;
  // $ORVS path: what the wallet holds and stakes, read live from Robinhood Chain.
  let orvs = null;
  if (orvsLive()) {
    try {
      const h = await holdings(a);
      orvs = { held: h.held, staked: h.staked, total: h.total, tier: h.tier, tierIdx: h.tierIdx, holder: h.holder };
    } catch {
      const h = lastHoldings(a);
      if (h) orvs = { held: h.held, staked: h.staked, total: h.total, tier: h.tier, tierIdx: h.tierIdx, holder: h.holder, stale: true };
    }
  }
  const tier = effectiveTier(L.total, orvs?.tierIdx || 0);
  const referees = Object.values(db.referrals).filter((r) => r.referrer === a).length;
  return {
    address: a,
    total: L.total,
    base: L.base,
    referral: L.referral,
    chainPts: L.chain || 0,
    chain,
    pillars: L.pillars,
    events: L.events.slice(0, 30),
    tier,
    orvs,
    rank: rank || null,
    of: standings.length,
    referralCode: db.referrals[a]?.code || `OR-${a.slice(2, 8).toUpperCase()}`,
    referrer: db.referrals[a]?.referrer || null,
    referees,
  };
}

export function standingsList() {
  return Object.entries(db.points)
    .map(([address, L]) => ({ address, total: L.total || 0, pillars: L.pillars, handle: db.users[address]?.handle || null }))
    .filter((r) => r.total > 0)
    .sort((a, b) => b.total - a.total);
}

export function seasonStats() {
  const list = standingsList();
  return {
    wallets: list.length,
    totalPoints: list.reduce((s, r) => s + r.total, 0),
    events: Object.values(db.points).reduce((s, L) => s + (L.events?.length || 0), 0),
    referrals: Object.values(db.referrals).filter((r) => r.referrer).length,
  };
}
