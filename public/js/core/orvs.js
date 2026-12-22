// $ORVS on the client: the public token config (GET /api/v1/orvs), the connected wallet's standing
// (GET /api/v1/orvs/:address) and the staking calls the Stake page asks the wallet to sign.
// Pages subscribe to 'orvs' to repaint when either changes.
import { api, state, sub, emit, me } from './store.js';
import { ensureChain, openConnect, CHAIN } from './wallet.js';
import { sleep, esc } from './dom.js';
import { icon } from './icons.js';
import { toast } from './overlay.js';

export const orvs = { info: null, mine: null };

let infoP = null;
let infoAt = 0;
/** Token config, cached for five minutes. Resolves to { live: false } while $ORVS is not switched on. */
export function loadOrvs(force = false) {
  if (!infoP || force || Date.now() - infoAt > 5 * 60e3) {
    infoAt = Date.now();
    infoP = api('/api/v1/orvs')
      .then((i) => { orvs.info = i; emit('orvs', orvs); return i; })
      .catch(() => { infoP = null; return orvs.info || { live: false }; });
  }
  return infoP;
}

export const orvsOn = () => Boolean(orvs.info?.live);
export const ticker = () => `$${orvs.info?.ticker || state.status?.brand?.ticker || 'ORVS'}`;

let mineP = null;
let mineFor = null;
let mineAt = 0;
/** The connected wallet's balance, stake, tier and unlocks. fresh=true skips the server's 30-second cache. */
export async function loadMyOrvs({ fresh = false } = {}) {
  const a = me();
  if (!a) {
    if (orvs.mine) { orvs.mine = null; emit('orvs', orvs); }
    return null;
  }
  const info = await loadOrvs();
  if (!info.live) return null;
  if (!mineP || mineFor !== a || fresh || Date.now() - mineAt > 30e3) {
    mineFor = a;
    mineAt = Date.now();
    mineP = api(`/api/v1/orvs/${a}${fresh ? '?fresh=1' : ''}`)
      .then((m) => { if (me() === a) { orvs.mine = m; emit('orvs', orvs); } return m; })
      .catch((e) => { mineP = null; throw e; });
  }
  return mineP;
}

/** True when $ORVS is on and the connected wallet holds the holder minimum (held + staked). */
export const isHolderNow = () => Boolean(orvsOn() && orvs.mine?.holder && orvs.mine.address === me());

// Re-read the standing whenever the wallet or session changes.
sub('wallet', () => { if (orvs.info?.live) loadMyOrvs().catch(() => {}); });
sub('session', () => { if (orvs.info?.live) loadMyOrvs().catch(() => {}); });

/* ------------------------------------------------------------------ amounts */
/** "12,500.5" in whole tokens. */
export function fmtOrvs(n, d = 2) {
  if (!Number.isFinite(n)) return '—';
  return n.toLocaleString('en-US', { maximumFractionDigits: n >= 1e6 ? 0 : d });
}
/** Decimal string -> raw units (BigInt). Throws on bad input. */
export function parseUnits(str, decimals = 18) {
  const s = String(str || '').trim().replace(/,/g, '');
  if (!/^\d*\.?\d*$/.test(s) || s === '' || s === '.') throw new Error('Enter an amount');
  const [w, f = ''] = s.split('.');
  if (f.length > decimals) throw new Error(`At most ${decimals} decimals`);
  return BigInt(w || '0') * 10n ** BigInt(decimals) + BigInt((f + '0'.repeat(decimals)).slice(0, decimals) || '0');
}
/** Raw units -> plain decimal string without grouping ("1234.5"). */
export function formatUnits(raw, decimals = 18) {
  const v = BigInt(raw);
  const base = 10n ** BigInt(decimals);
  const f = (v % base).toString().padStart(decimals, '0').replace(/0+$/, '');
  return `${v / base}${f ? `.${f}` : ''}`;
}

/* ------------------------------------------------------------------ contract calls */
const SEL = {
  allowance: '0xdd62ed3e', approve: '0x095ea7b3',
  stake: '0xa694fc3a', requestUnstake: '0x23095721', cancelUnstake: '0x4ab17969', withdraw: '0x3ccfd60b',
};
const ERRORS = {
  '0x1f2a2005': 'Enter an amount above zero.',
  '0x5e0ff495': 'Staking is paused by the contract owner. Unstaking and withdrawals still work.',
  '0x45be0a26': 'That is more than you have staked.',
  '0xd0d04f60': 'Nothing is ready to withdraw yet.',
  '0xdfc0d595': 'Nothing is cooling down.',
  '0x3739eed0': 'The cooldown has not ended yet.',
  '0xe450d38c': 'Your wallet does not hold that much $ORVS.',
  '0xfb8f41b2': 'Approve the staking contract to move that amount first.',
};
const word = (v) => BigInt(v).toString(16).padStart(64, '0');
const addrWord = (a) => String(a).toLowerCase().replace(/^0x/, '').padStart(64, '0');

function wallet() {
  const p = state.wallet.provider;
  if (!p || !state.wallet.address) throw new Error('Connect a wallet first');
  return p;
}

// The revert data a wallet or RPC error carries, wherever it is nested.
function revertData(e) {
  const seen = new Set();
  const walk = (x) => {
    if (!x || seen.has(x)) return null;
    if (typeof x === 'string') return /^0x[0-9a-f]{8}/i.test(x) ? x : null;
    if (typeof x !== 'object') return null;
    seen.add(x);
    for (const k of ['data', 'error', 'cause', 'originalError', 'info']) { const r = walk(x[k]); if (r) return r; }
    return null;
  };
  const d = walk(e);
  if (d) return d;
  const m = /0x[0-9a-f]{8}/i.exec(String(e?.message || ''));
  return m ? m[0] : null;
}
function friendly(e, fallback) {
  if (e?.code === 4001 || /user rejected|denied|cancel/i.test(e?.message || '')) return 'The request was rejected in the wallet.';
  const d = revertData(e);
  if (d && ERRORS[d.slice(0, 10).toLowerCase()]) return ERRORS[d.slice(0, 10).toLowerCase()];
  return e?.message ? `${fallback}: ${e.message}` : fallback;
}

async function readCall(to, data) {
  const body = { jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to, data }, 'latest'] };
  if (state.wallet.provider && state.wallet.chainId === CHAIN.id) return state.wallet.provider.request({ method: body.method, params: body.params });
  const r = await fetch(CHAIN.rpc, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then((x) => x.json());
  if (r.error) throw new Error(r.error.message);
  return r.result;
}

/** How much the staking contract may move from the wallet (raw units). */
export async function allowance(owner = me()) {
  const i = orvs.info;
  return BigInt(await readCall(i.token, SEL.allowance + addrWord(owner) + addrWord(i.staking)));
}

/**
 * Sends one transaction from the connected wallet and waits for it to be mined.
 * onStep('wallet' | 'pending', hash?) reports progress. Resolves to { hash }.
 */
async function sendTx(to, data, label, onStep = () => {}) {
  if (!state.wallet.provider && !(await openConnect())) throw new Error('Connect a wallet first');
  if (!(await ensureChain())) throw new Error(`Switch your wallet to ${CHAIN.name} (ID ${CHAIN.id})`);
  const p = wallet();
  const tx = { from: state.wallet.address, to, data };
  try {
    await p.request({ method: 'eth_estimateGas', params: [tx] });
  } catch (e) {
    throw new Error(friendly(e, `${label} would fail`));
  }
  onStep('wallet');
  let hash;
  try {
    hash = await p.request({ method: 'eth_sendTransaction', params: [tx] });
  } catch (e) {
    throw new Error(friendly(e, `${label} failed`));
  }
  onStep('pending', hash);
  for (let i = 0; i < 160; i++) {
    await sleep(i < 10 ? 800 : 1500);
    const r = await p.request({ method: 'eth_getTransactionReceipt', params: [hash] }).catch(() => null);
    if (r?.blockNumber) {
      if (r.status === '0x1' || r.status === 1) return { hash };
      throw Object.assign(new Error(`${label} was reverted on-chain`), { hash });
    }
  }
  throw Object.assign(new Error(`${label} is still pending. Check it in the explorer.`), { hash });
}

export const approveStaking = (raw, onStep) => sendTx(orvs.info.token, SEL.approve + addrWord(orvs.info.staking) + word(raw), 'Approval', onStep);
export const stakeTx = (raw, onStep) => sendTx(orvs.info.staking, SEL.stake + word(raw), 'Stake', onStep);
export const unstakeTx = (raw, onStep) => sendTx(orvs.info.staking, SEL.requestUnstake + word(raw), 'Unstake request', onStep);
export const cancelUnstakeTx = (onStep) => sendTx(orvs.info.staking, SEL.cancelUnstake, 'Cancel', onStep);
export const withdrawTx = (onStep) => sendTx(orvs.info.staking, SEL.withdraw, 'Withdrawal', onStep);

/* ------------------------------------------------------------------ shared UI bits */
/** The six things $ORVS does on Oravis, with where each one lives. */
export const UTILITIES = [
  { n: 1, icon: 'bolt', title: 'Unlock the desk', href: '/agents', text: (i) => `Agent calls the moment they fire (others wait ${i?.signalDelayMin || 15} minutes), Whale Hunt alerts, the full arbitrage scanner and ${i?.mcpLimits?.holder || 600} MCP calls a minute.` },
  { n: 2, icon: 'medal', title: 'Tier boost', href: '/points', text: () => 'Held and staked $ORVS place you on the Season 1 ladder: 1.05×, 1.10×, 1.25× or 1.50× on every point you earn.' },
  { n: 3, icon: 'stake', title: 'Staking', href: '/stake', text: (i) => `Stake from your own wallet. Staked tokens count toward the same tiers. Unstaking has a ${Math.round((i?.cooldown || 0) / 86400)}-day cooldown.` },
  { n: 4, icon: 'lock', title: 'Builder lock', href: '/create', text: (i) => `Stake ${fmtOrvs(i?.lockMin)} $ORVS to propose markets and register builder codes. It is a lock, not a fee: unstake whenever you are done.` },
  { n: 5, icon: 'vote', title: 'Holder vote', href: '/vote', text: () => 'One wallet, one signed vote, weighted by what it holds and stakes. First vote: the next desk Oravis builds.' },
  { n: 6, icon: 'agents', title: 'Agents and duels', href: '/agents', text: () => 'Publish your own agent to the public ledger. $ORVS is your duel entry pass. It is never wagered.' },
];

/** A small "holders" badge for features gated on $ORVS. */
export const holderTag = (txt = 'Holders') => `<span class="tag acc orvs-tag">${txt}</span>`;

/* ------------------------------------------------------------------ gated forms */
const NEEDS = {
  lock: (i) => `${fmtOrvs(i.lockMin)} $ORVS staked as a lock`,
  holder: (i) => `${fmtOrvs(i.holderMin)} $ORVS held or staked`,
};
/**
 * Checked before a form asks for a signature, so nobody signs for nothing. kind 'lock' needs the stake lock,
 * 'holder' the holder minimum. Resolves true when the wallet qualifies (or when the read fails: the server checks).
 */
export async function checkOrvs(kind, what) {
  const i = await loadOrvs();
  if (!i.live) return true;
  const m = await loadMyOrvs({ fresh: true }).catch(() => null);
  if (!m) return true;
  if (kind === 'lock' ? m.canLock : m.holder) return true;
  const has = kind === 'lock' ? `This wallet has ${fmtOrvs(m.staked)} staked.` : `This wallet has ${fmtOrvs(m.total)}.`;
  toast(`${what} needs ${NEEDS[kind](i)}. ${has}${kind === 'lock' ? ' Stake on the Stake page; it is a lock, not a fee.' : ''}`, 'err', 8000);
  return false;
}
/** A short line under a gated form: what it needs and whether the connected wallet has it. '' while $ORVS is off. */
export function orvsLine(kind, what) {
  const i = orvs.info;
  if (!i?.live) return '';
  const m = orvs.mine && orvs.mine.address === me() ? orvs.mine : null;
  const ok = m && (kind === 'lock' ? m.canLock : m.holder);
  return `<div class="notice ${ok ? 'acc' : ''} orvs-line">${icon(ok ? 'check' : 'lock')}<div>${esc(what)} needs <b>${esc(NEEDS[kind](i))}</b>.${kind === 'lock' ? ' It is a lock, not a fee: unstake whenever you are done.' : ' Nothing is wagered or spent.'} ${m ? (ok ? 'Your wallet qualifies.' : `<a href="/stake">${kind === 'lock' ? 'Stake' : 'Hold or stake'} $ORVS ${icon('arrowR')}</a>`) : ''}</div></div>`;
}
