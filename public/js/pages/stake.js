// Stake: the live $ORVS staking console on Robinhood Chain. Approve, stake, request an unstake, cancel it or
// withdraw after the cooldown, all signed in the visitor's own wallet. The left side shows the Season 1 ladder
// (points path and $ORVS path) and the six things $ORVS unlocks, with the connected wallet's status for each.
import { $, esc, on } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { api, state, sub, me } from '../core/store.js';
import { pageHead, stat, seg, setSeg, empty, skelRows } from '../core/ui.js';
import { openConnect, CHAIN } from '../core/wallet.js';
import { num, compact, gwei, ago, shortAddr, pct, dateUTC, left } from '../core/format.js';
import { toast, toastErr } from '../core/overlay.js';
import {
  orvs, loadOrvs, loadMyOrvs, orvsOn, fmtOrvs, parseUnits, formatUnits, allowance,
  approveStaking, stakeTx, unstakeTx, cancelUnstakeTx, withdrawTx, UTILITIES,
} from '../core/orvs.js';

export const title = 'Stake';

const PILLAR_ICON = { activity: 'activity', identity: 'user', social: 'msg', builder: 'codeBox', agents: 'agents', duels: 'swords', referral: 'users', orvs: 'coins' };

const HOW = (i) => [
  ['wallet', 'Non-custodial', `The staking contract on ${CHAIN.name} holds only what you stake. Every move is a transaction you sign in your own wallet, and nobody else can withdraw for you.`],
  ['layers', 'One ladder, two paths', 'Your tier is the higher of your points tier and your $ORVS tier. Tokens in your wallet and tokens you stake both count.'],
  ['clock', `${Math.round((i?.cooldown || 0) / 86400)}-day unstake cooldown`, 'Request an unstake and the tokens start cooling. They stop counting toward tiers and locks, and you withdraw them once the cooldown ends. You can cancel and restake at any time.'],
  ['lock', 'A lock, not a fee', `Proposing markets and registering builder codes needs ${fmtOrvs(i?.lockMin)} $ORVS staked. Nothing is spent or taken: unstake whenever you are done.`],
];

export default async function render(root, { isCurrent }) {
  let season = null; // /api/v1/points
  let mine = null; // /api/v1/points/:address
  let tab = 'ladder';
  let side = 'stake';
  let amount = '';
  let busy = false;
  let step = ''; // console progress line
  let lastTx = null;
  let allow = null; // BigInt allowance for the staking contract
  let infoErr = null;

  const info = () => orvs.info;
  const my = () => (orvs.mine && orvs.mine.address === me() ? orvs.mine : null);
  const tk = () => `$${info()?.ticker || 'ORVS'}`;

  root.innerHTML = `<div class="page pc-page stk">
    ${pageHead({
      icon: 'stake',
      title: 'Stake',
      tabs: `<span id="stkTabs">${seg([['ladder', 'Staking'], ['matrix', 'Tier Matrix'], ['routes', 'Earn Routes']], tab)}</span>`,
      actions: `<span class="tag acc" id="stkLive">${icon('dot')} Live</span><button class="icon-btn" type="button" data-act="refresh" aria-label="Refresh">${icon('refresh')}</button>`,
      below: '<div class="pc-below" id="stkBelow"></div>',
      stats: statsHTML(),
    })}
    <div class="main-side">
      <div class="stack">
        <div class="card">
          <div class="ch col stk-ch">
            <div class="row" style="width:100%"><span class="lbl">Season 1 tiers &amp; boosts</span><span class="sp"></span><span class="pc-chip sm">${icon('database')}Live config</span></div>
            <h3 id="stkPanelTitle">Stake $ORVS to climb the same ladder points climb</h3>
          </div>
          <div class="cb" id="stkPanel">${skelRows(4, 60)}</div>
        </div>
      </div>
      <div class="side-sticky">
        <div class="card stk-console">
          <div class="ch col stk-ch">
            <span class="lbl">Non-custodial staking console</span>
            <h3>Stake $ORVS</h3>
          </div>
          <div class="cb col gap12" id="stkConsole">${skelRows(4)}</div>
        </div>
        <div class="card" id="stkMine"></div>
        <div class="card">
          <div class="ch"><span class="ic">${icon('blocks')}</span><div class="grow"><h3>Robinhood Chain</h3><div class="hint">Live head from the server's RPC poller</div></div><span class="tag acc" id="stkOk">Live</span></div>
          <div class="cb" id="stkChain"></div>
        </div>
      </div>
    </div>
  </div>`;

  function statsHTML() {
    const t = mine?.tier;
    const i = info();
    const m = my();
    return stat('Your tier', t ? esc(t.name) : '—', t ? (t.via === 'orvs' ? `Via ${esc(tk())} · ${(t.boost || 1).toFixed(2)}× boost` : `<span class="priv">${num(mine.total, 0)} pts</span> · ${(t.boost || 1).toFixed(2)}× boost`) : 'Connect wallet to track')
      + stat(`Your ${esc(tk())}`, m ? `<span class="priv">${fmtOrvs(m.total)}</span>` : '—', m ? `<span class="priv">${fmtOrvs(m.held)} held · ${fmtOrvs(m.staked)} staked</span>` : 'Held + staked')
      + stat('Total staked', i?.live ? fmtOrvs(i.totalStaked) : '—', i?.live && i.supply ? `${pct(i.totalStaked / i.supply, 2)} of supply` : 'Read from the contract', { dot: true })
      + stat('Holder minimum', i?.live ? `${fmtOrvs(i.holderMin)}` : '—', i?.live ? `${esc(tk())} held or staked` : '');
  }
  const paintStats = () => { const el = $('.statgrid', root); if (el) el.innerHTML = statsHTML(); };

  function paintBelow() {
    const el = $('#stkBelow', root);
    if (!el) return;
    const i = info();
    const c = state.live?.chain || {};
    const chip = (label, addr) => (addr
      ? `<span class="pc-chip">${icon('lock')}${label}<a class="mono" href="${CHAIN.explorer}/address/${esc(addr)}" target="_blank" rel="noopener">${esc(shortAddr(addr))}</a><button class="icon-btn xs" type="button" data-copy="${esc(addr)}" aria-label="Copy">${icon('copy')}</button></span>`
      : '');
    el.innerHTML = `${chip(esc(tk()), i?.token)}${chip('Staking contract', i?.staking)}
      <span class="sp"></span>
      <a class="pc-chip" id="stkHead" href="${CHAIN.explorer}" target="_blank" rel="noopener"><span class="dot ${c.ok === false ? 'off' : ''}"></span><span>${esc(CHAIN.name)} #${num(c.block)}</span>${icon('ext')}</a>`;
  }

  /* ---------------- left panel ---------------- */
  function utilityStatus(u) {
    const m = my();
    const i = info();
    if (!m) return '';
    const yes = (t) => `<span class="tag acc">${icon('check')}${t}</span>`;
    const no = (t) => `<span class="tag">${t}</span>`;
    switch (u.n) {
      case 1: return m.holder ? yes('Unlocked') : no(`Needs ${fmtOrvs(i.holderMin)}`);
      case 2: return m.tierIdx >= 1 ? yes(esc(m.tier)) : no(`Needs ${fmtOrvs(i.holderMin)}`);
      case 3: return m.staked > 0 ? yes(`${fmtOrvs(m.staked)} staked`) : no('Nothing staked');
      case 4: return m.canLock ? yes('Lock ready') : no(`Stake ${fmtOrvs(i.lockMin)}`);
      case 5: return m.vote ? yes('Voted') : m.total > 0 ? no('Not voted') : no('Hold to vote');
      case 6: return m.agent ? yes('Agent live') : m.holder ? no('Pass ready') : no(`Needs ${fmtOrvs(i.holderMin)}`);
      default: return '';
    }
  }

  function tierCards() {
    const tiers = season.tiers || [];
    const ranked = tiers.filter((t) => t.min > 0);
    const base = tiers.find((t) => t.min === 0);
    const tokenTiers = info()?.live ? info().tiers : [];
    const cur = mine?.tier?.name;
    const m = my();
    const cards = ranked.map((t, i) => {
      const isCur = cur === t.name;
      const tt = tokenTiers[i];
      const byPts = mine && mine.total >= t.min;
      const byOrvs = m && tt && m.total >= tt.min;
      const reached = byPts || byOrvs;
      return `<div class="stk-tier ${isCur ? 'cur' : ''}">
        <div class="row"><span class="lbl">Tier ${String(i + 1).padStart(2, '0')}</span><span class="sp"></span>${isCur ? '<span class="tag solid">You</span>' : reached ? `<span class="tag acc">${icon('check')}Reached</span>` : ''}</div>
        <div class="stk-tname">${esc(t.name)}</div>
        <div class="stk-tmin mono">${num(t.min)} PTS${tt ? ` <span class="dim">or</span> ${fmtOrvs(tt.min)} ${esc(tk())}` : ''}</div>
        <div class="stk-big"><b>${(t.boost || 1).toFixed(2)}×</b><span>points boost</span></div>
        <ul class="stk-perks">
          <li>${icon('check')}${num(t.bps)} bps fee rebate</li>
          ${tt ? `<li>${icon('check')}${fmtOrvs(tt.min)} ${esc(tk())} held or staked</li>` : ''}
          ${i === 0 ? `<li>${icon('check')}Holder desk: live calls, alerts, full scanner</li>` : ''}
        </ul>
        ${tt && m && !byOrvs ? `<div class="col gap4"><div class="bar"><i style="width:${(Math.max(0, Math.min(1, m.total / tt.min)) * 100).toFixed(1)}%"></i></div><span class="sub priv">${fmtOrvs(m.total)} / ${fmtOrvs(tt.min)} ${esc(tk())}</span></div>` : ''}
      </div>`;
    }).join('');
    const utils = UTILITIES.map((u) => `<a class="box stk-util" href="${u.href}">
        <div class="row"><span class="stk-un mono">${String(u.n).padStart(2, '0')}</span>${icon(u.icon)}<b>${esc(u.title)}</b><span class="sp"></span>${utilityStatus(u)}</div>
        <p>${esc(u.text(info()))}</p></a>`).join('');
    const howHTML = HOW(info()).map(([ic, hd, t]) => `<div class="box stk-how"><div class="row">${icon(ic)}<b>${esc(hd)}</b></div><p>${esc(t)}</p></div>`).join('');
    return `
      ${base ? `<div class="notice" style="margin-bottom:12px">${icon('info')}<div>Every wallet starts at <b>${esc(base.name)}</b>. You hold the highest tier that either your points or your ${esc(tk())} (held + staked) reach.${mine?.tier?.via === 'orvs' ? ` Your wallet is at <b>${esc(mine.tier.name)}</b> through ${esc(tk())}.` : ''}</div></div>` : ''}
      <div class="stk-tiers">${cards}</div>
      <div class="pc-sec mt16"><span class="lbl">What ${esc(tk())} unlocks</span></div>
      <div class="grid g2 stk-utils">${utils}</div>
      <div class="pc-sec mt16"><span class="lbl">How staking works</span></div>
      <div class="grid g2 stk-hows">${howHTML}</div>`;
  }

  function matrix() {
    const tiers = season.tiers || [];
    const tokenTiers = info()?.live ? info().tiers : [];
    const m = my();
    let k = -1;
    return `<div class="tbl-wrap"><table class="tbl">
      <thead><tr><th>Tier</th><th class="r">Min points</th><th class="r">Min ${esc(tk())}</th><th class="r">Fee rebate</th><th class="r">Points boost</th><th class="r">${mine ? 'Your status' : 'Status'}</th></tr></thead>
      <tbody>${tiers.map((t) => {
        const tt = t.min > 0 ? tokenTiers[++k] : null;
        const reached = (Number.isFinite(mine?.total) && mine.total >= t.min) || (m && tt && m.total >= tt.min);
        const isCur = mine?.tier?.name === t.name;
        return `<tr class="${isCur ? 'sel' : ''}"><td><b>${esc(t.name)}</b></td><td class="r m">${num(t.min)}</td><td class="r m">${tt ? fmtOrvs(tt.min) : t.min === 0 ? '0' : '—'}</td><td class="r m">${t.bps ? `${num(t.bps)} bps` : '—'}</td><td class="r m">${(t.boost || 1).toFixed(2)}×</td><td class="r">${!mine ? '<span class="dim">Connect wallet</span>' : isCur ? '<span class="tag solid">Current</span>' : reached ? '<span class="tag acc">Reached</span>' : `<span class="mono muted priv">${num(t.min - mine.total)} pts to go</span>`}</td></tr>`;
      }).join('')}</tbody></table></div>
      <p class="sub mt12">Both paths are live. Points come from verified wallet actions; the ${esc(tk())} column counts tokens held in your wallet plus tokens staked in the contract. Tokens cooling after an unstake request count toward neither.</p>`;
  }

  function routes() {
    const rules = Object.entries(season.rules || {});
    if (!rules.length) return empty('No earn routes are configured for this season.');
    return `<div class="tbl-wrap"><table class="tbl">
      <thead><tr><th>Verified action</th><th>Pillar</th><th class="r">Points</th><th class="r">Cap</th></tr></thead>
      <tbody>${rules.map(([, r]) => `<tr><td>${esc(r.label)}</td><td><span class="row gap4 muted">${icon(PILLAR_ICON[r.pillar] || 'dot')}${esc(r.pillar)}</span></td><td class="r m up">+${num(r.pts)}</td><td class="r m muted">${r.once ? 'once' : r.daily ? `${num(r.daily)}/day` : '—'}</td></tr>`).join('')}</tbody></table></div>
      <p class="sub mt12">Every award is tied to a wallet-signed action stored on the server and multiplied by your tier boost. Referred wallets earn a further 1.05× and their referrer earns 10% of base points.</p>`;
  }

  function paintPanel() {
    const el = $('#stkPanel', root);
    if (!el) return;
    if (!season) { el.innerHTML = skelRows(4, 60); return; }
    $('#stkPanelTitle', root).textContent = tab === 'matrix' ? 'Tier matrix: the points path and the $ORVS path' : tab === 'routes' ? 'Earn routes that move you up the ladder' : 'Stake $ORVS to climb the same ladder points climb';
    el.innerHTML = tab === 'matrix' ? matrix() : tab === 'routes' ? routes() : tierCards();
  }

  /* ---------------- console ---------------- */
  function rawOf(key) {
    const m = my();
    try { return m ? BigInt(m[key] || '0') : 0n; } catch { return 0n; }
  }

  function paintConsole() {
    const el = $('#stkConsole', root);
    if (!el) return;
    const i = info();
    if (!i) { el.innerHTML = skelRows(4); return; }
    if (!i.live) {
      el.innerHTML = `<div class="notice warn">${icon('alert')}<div>${infoErr ? `Could not read ${esc(tk())} from ${esc(CHAIN.name)}: ${esc(infoErr)}` : `Reading ${esc(tk())} from ${esc(CHAIN.name)}…`}</div></div>
        <button class="btn block" type="button" data-act="refresh">${icon('refresh')} Try again</button>`;
      return;
    }
    const addr = me();
    const m = my();
    const dec = i.decimals;
    const l = state.live?.chain || {};
    const bal = side === 'stake' ? rawOf('heldRaw') : rawOf('stakedRaw');
    let raw = null;
    let bad = '';
    if (amount) {
      try { raw = parseUnits(amount, dec); } catch (e) { bad = e.message; }
      if (raw !== null && raw <= 0n) bad = 'Enter an amount above zero';
      if (raw !== null && m && raw > bal) bad = side === 'stake' ? `Your wallet holds ${fmtOrvs(m.held)} ${tk()}` : `You have ${fmtOrvs(m.staked)} ${tk()} staked`;
    }
    const needsApprove = side === 'stake' && raw !== null && !bad && (allow === null || allow < raw); // unknown allowance: assume an approval is needed
    const closed = side === 'stake' && !i.stakingOpen;
    let label;
    if (!addr) label = `${icon('wallet')} Connect wallet`;
    else if (closed) label = `${icon('lock')} Staking is paused`;
    else if (side === 'stake') label = needsApprove ? `${icon('check')} Approve and stake` : `${icon('stake')} Stake`;
    else label = `${icon('clock')} Request unstake`;
    const cooling = m && m.cooling > 0;
    const ready = cooling && m.unlockAt && Date.now() >= m.unlockAt;
    el.innerHTML = `
      <div class="seg stk-side">${[['stake', 'Stake'], ['unstake', 'Unstake']].map(([v, lab]) => `<button type="button" data-side="${v}" class="${side === v ? 'on' : ''}" ${busy ? 'disabled' : ''}>${lab}</button>`).join('')}</div>
      <div class="field">
        <label>Amount to ${side} <small>${m ? `${side === 'stake' ? 'Wallet' : 'Staked'}: <span class="priv">${fmtOrvs(side === 'stake' ? m.held : m.staked)}</span>` : addr ? 'Reading balance…' : 'Wallet not connected'}</small></label>
        <div class="pc-amt ${addr ? '' : 'is-off'}"><input class="input mono" id="stkAmt" type="text" inputmode="decimal" placeholder="0.00" autocomplete="off" value="${esc(amount)}" ${addr && !busy ? '' : 'disabled'}><span class="mono">${esc(tk())}</span></div>
        ${bad ? `<div class="sub down mt4">${esc(bad)}</div>` : ''}
      </div>
      <div class="pc-quick">${[[25, '25%'], [50, '50%'], [75, '75%'], [100, 'Max']].map(([q, t]) => `<button class="btn sm" type="button" data-q="${q}" ${m && bal > 0n && !busy ? '' : 'disabled'}>${t}</button>`).join('')}</div>
      <div>
        <div class="kv"><span>In your wallet</span><span class="priv">${m ? `${fmtOrvs(m.held)} ${esc(tk())}` : '—'}</span></div>
        <div class="kv"><span>Staked</span><span class="priv">${m ? `${fmtOrvs(m.staked)} ${esc(tk())}` : '—'}</span></div>
        <div class="kv"><span>Cooldown</span><span>${Math.round(i.cooldown / 86400)} days</span></div>
        <div class="kv"><span>Network</span><span>${esc(CHAIN.name)} · ${CHAIN.id}</span></div>
        <div class="kv"><span>Network gas</span><span id="stkGas">${gwei(l.gasGwei)}</span></div>
      </div>
      <button class="btn white lg block ${busy ? 'loading' : ''}" type="button" data-act="${addr ? 'submit' : 'connect'}" ${busy || closed || (addr && (!raw || bad)) ? 'disabled' : ''}>${label}</button>
      ${step ? `<div class="notice ${step.startsWith('✓') ? 'acc' : ''}">${icon(step.startsWith('✓') ? 'check' : 'clock')}<div>${esc(step.replace(/^✓ /, ''))}${lastTx ? ` <a href="${CHAIN.explorer}/tx/${esc(lastTx)}" target="_blank" rel="noopener">View transaction ${icon('ext')}</a>` : ''}</div></div>` : ''}
      ${side === 'unstake' ? `<p class="sub" style="margin:0">Unstaking starts a ${Math.round(i.cooldown / 86400)}-day cooldown. Cooling tokens stop counting toward tiers and locks. A new request adds to the cooling amount and restarts the timer.</p>` : `<p class="sub" style="margin:0">The first stake asks for two signatures: an approval for the exact amount, then the stake itself.</p>`}
      ${cooling ? `<div class="box stk-cool">
        <div class="row"><span class="ic">${icon('clock')}</span><b class="priv">${fmtOrvs(m.cooling)} ${esc(tk())} cooling</b><span class="sp"></span><span class="tag ${ready ? 'acc' : ''}">${ready ? 'Ready' : esc(left(m.unlockAt))}</span></div>
        <div class="sub">${ready ? 'The cooldown has ended. Withdraw to your wallet.' : `Withdrawable from ${esc(dateUTC(m.unlockAt))}.`}</div>
        <div class="row gap8"><button class="btn sm white" type="button" data-act="withdraw" ${ready && !busy ? '' : 'disabled'}>${icon('arrowDown')} Withdraw</button><button class="btn sm" type="button" data-act="cancel" ${!busy && i.stakingOpen ? '' : 'disabled'}>${icon('repeat')} Cancel and restake</button></div>
      </div>` : ''}`;
  }

  async function refreshAllowance() {
    const i = info();
    if (!i?.live || !me()) { allow = null; return; }
    try { allow = await allowance(me()); } catch { allow = null; }
  }

  async function run(kind) {
    const i = info();
    if (busy || !i?.live) return;
    const dec = i.decimals;
    busy = true;
    lastTx = null;
    const progress = (what) => (s, hash) => {
      if (hash) lastTx = hash;
      step = s === 'wallet' ? `Confirm the ${what} in your wallet…` : `${what[0].toUpperCase()}${what.slice(1)} submitted. Waiting for ${CHAIN.name}…`;
      paintConsole();
    };
    try {
      if (kind === 'submit' && side === 'stake') {
        const raw = parseUnits(amount, dec);
        await refreshAllowance();
        if (allow === null || allow < raw) {
          await approveStaking(raw, progress('approval'));
          allow = raw;
        }
        await stakeTx(raw, progress('stake'));
        step = `✓ Staked ${fmtOrvs(Number(formatUnits(raw, dec)))} ${tk()}.`;
        toast(`Staked ${fmtOrvs(Number(formatUnits(raw, dec)))} ${tk()}`);
        amount = '';
      } else if (kind === 'submit') {
        const raw = parseUnits(amount, dec);
        await unstakeTx(raw, progress('unstake request'));
        step = `✓ ${fmtOrvs(Number(formatUnits(raw, dec)))} ${tk()} is cooling for ${Math.round(i.cooldown / 86400)} days.`;
        toast('Unstake requested');
        amount = '';
      } else if (kind === 'withdraw') {
        await withdrawTx(progress('withdrawal'));
        step = '✓ Withdrawn to your wallet.';
        toast('Withdrawn');
      } else if (kind === 'cancel') {
        await cancelUnstakeTx(progress('cancel'));
        step = '✓ Cooling tokens are staked again.';
        toast('Unstake cancelled');
      }
    } catch (e) {
      if (e?.hash) lastTx = e.hash;
      step = '';
      toastErr(e);
    } finally {
      busy = false;
    }
    await Promise.all([loadMyOrvs({ fresh: true }).catch(() => null), loadOrvs(true), refreshAllowance()]);
    loadMine();
    paintAll();
  }

  /* ---------------- side cards ---------------- */
  function paintMine() {
    const el = $('#stkMine', root);
    if (!el) return;
    const addr = me();
    if (!addr) {
      el.innerHTML = `<div class="ch"><span class="ic">${icon('medal')}</span><div class="grow"><h3>Your standing</h3><div class="hint">Tier, points and ${esc(tk())}</div></div></div>
        <div class="cb">${empty(`Connect a wallet to see your Season 1 tier, points and ${esc(tk())}.`, 'wallet')}</div>`;
      return;
    }
    if (!mine) { el.innerHTML = `<div class="ch"><span class="ic">${icon('medal')}</span><h3>Your standing</h3></div>${skelRows(3)}`; return; }
    const t = mine.tier;
    const m = my();
    el.innerHTML = `<div class="ch"><span class="ic">${icon('medal')}</span><div class="grow"><h3>Your standing</h3><div class="hint mono priv">${esc(shortAddr(addr, 6))}</div></div><span class="tag solid">${esc(t.name)}</span></div>
      <div class="cb">
        <div class="row" style="align-items:flex-end"><span class="val lg priv">${num(mine.total, 0)}</span><span class="sub" style="margin-bottom:3px">pts</span><span class="sp"></span><span class="sub">${mine.rank ? `Rank #${num(mine.rank)} of ${num(mine.of)}` : 'Unranked'}</span></div>
        <div class="sub mt8">${t.via === 'orvs' ? `${esc(t.name)} through ${esc(tk())} · ${(t.boost || 1).toFixed(2)}× on every award` : `${esc(t.name)} through points · ${(t.boost || 1).toFixed(2)}× on every award`}</div>
        <div class="mt12">
          <div class="kv"><span>${esc(tk())} held</span><span class="priv">${m ? fmtOrvs(m.held) : '—'}</span></div>
          <div class="kv"><span>${esc(tk())} staked</span><span class="priv">${m ? fmtOrvs(m.staked) : '—'}</span></div>
          <div class="kv"><span>Holder desk</span><span>${m ? (m.holder ? '<span class="up">Unlocked</span>' : `<span class="muted">Needs ${fmtOrvs(info()?.holderMin)}</span>`) : '—'}</span></div>
          <div class="kv"><span>Base points</span><span class="priv">${num(mine.base, 0)}</span></div>
          <div class="kv"><span>Referral points</span><span class="priv">${num(mine.referral, 0)}</span></div>
        </div>
      </div>
      <div class="cf"><a class="btn sm" href="/points">${icon('medal')} Points</a><a class="btn sm" href="/vote">${icon('vote')} Vote</a><span class="sp"></span><a class="btn sm ghost" href="${CHAIN.explorer}/address/${esc(addr)}" target="_blank" rel="noopener">Explorer ${icon('ext')}</a></div>`;
  }

  function paintChain(l = state.live) {
    const c = l?.chain || {};
    const head = $('#stkHead', root);
    if (head) head.innerHTML = `<span class="dot ${c.ok === false ? 'off' : ''}"></span><span>${esc(CHAIN.name)} #${num(c.block)}</span>${icon('ext')}`;
    const ok = $('#stkOk', root);
    if (ok) { ok.className = `tag ${c.ok === false ? 'no' : 'acc'}`; ok.textContent = c.ok === false ? 'Degraded' : 'Live'; }
    const g = $('#stkGas', root);
    if (g) g.textContent = gwei(c.gasGwei);
    const el = $('#stkChain', root);
    if (!el) return;
    el.innerHTML = `<div class="kv"><span>Head block</span><span>#${num(c.block)}</span></div>
      <div class="kv"><span>Gas price</span><span>${gwei(c.gasGwei)}</span></div>
      <div class="kv"><span>Block rate</span><span>${c.bps ? `${c.bps.toFixed(2)} blocks/s` : '—'}</span></div>
      <div class="kv"><span>${esc(tk())} supply</span><span>${info()?.live ? compact(info().supply) : '—'}</span></div>
      <div class="kv"><span>Last update</span><span>${c.at ? ago(c.at) : '—'}</span></div>`;
  }

  function paintAll() {
    paintBelow();
    paintStats();
    paintPanel();
    paintConsole();
    paintMine();
    paintChain();
  }

  /* ---------------- data ---------------- */
  async function loadSeason() {
    try {
      season = await api('/api/v1/points');
    } catch (e) {
      if (!isCurrent()) return;
      const el = $('#stkPanel', root);
      if (el) el.innerHTML = empty(`Could not load the season config: ${esc(e.message)}`, 'alert');
      return;
    }
    if (!isCurrent()) return;
    paintStats();
    paintPanel();
  }
  async function loadMine() {
    const addr = me();
    if (!addr) { mine = null; paintAll(); return; }
    paintMine();
    try {
      const r = await api(`/api/v1/points/${addr}`);
      if (!isCurrent() || me() !== addr) return;
      mine = r;
    } catch (e) {
      if (!isCurrent()) return;
      mine = null;
      toastErr(e);
    }
    paintStats();
    paintMine();
    if (season) paintPanel();
  }
  async function loadToken(force = false) {
    infoErr = null;
    const i = await loadOrvs(force);
    if (!i.live) infoErr = 'the token config did not load';
    if (me()) await Promise.all([loadMyOrvs().catch((e) => { infoErr = e.message; }), refreshAllowance()]);
    if (isCurrent()) paintAll();
  }

  paintAll();
  await Promise.all([loadSeason(), loadMine(), loadToken()]);
  if (!isCurrent()) return undefined;

  /* ---------------- events ---------------- */
  const offs = [
    on(root, 'click', '#stkTabs [data-tab]', (e, b) => { tab = b.dataset.tab; setSeg($('#stkTabs', root), 'data-tab', tab); paintPanel(); }),
    on(root, 'click', '[data-side]', (e, b) => { side = b.dataset.side; amount = ''; step = ''; paintConsole(); }),
    on(root, 'click', '[data-act="connect"]', () => openConnect()),
    on(root, 'click', '[data-act="submit"]', () => run('submit')),
    on(root, 'click', '[data-act="withdraw"]', () => run('withdraw')),
    on(root, 'click', '[data-act="cancel"]', () => run('cancel')),
    on(root, 'click', '[data-q]', (e, b) => {
      const i = info();
      const bal = side === 'stake' ? rawOf('heldRaw') : rawOf('stakedRaw');
      amount = formatUnits((bal * BigInt(b.dataset.q)) / 100n, i.decimals);
      paintConsole();
    }),
    on(root, 'input', '#stkAmt', (e, inp) => {
      amount = inp.value;
      const pos = inp.selectionStart;
      paintConsole();
      const again = $('#stkAmt', root);
      if (again) { again.focus(); again.setSelectionRange(pos, pos); }
    }),
    on(root, 'click', '[data-act="refresh"]', async (e, b) => {
      b.classList.add('loading');
      await Promise.all([loadSeason(), loadMine(), loadToken(true), loadMyOrvs({ fresh: true }).catch(() => null)]);
      b.classList.remove('loading');
      paintAll();
    }),
  ];
  const unsubs = [
    sub('tick', (l) => paintChain(l)),
    sub('orvs', () => { paintStats(); paintPanel(); if (!busy) paintConsole(); paintMine(); }),
    sub('wallet', () => { amount = ''; step = ''; loadMine(); loadToken(); }),
    sub('session', () => { loadMine(); }),
  ];
  const refresh = setInterval(() => { if (!document.hidden && !busy) { loadMine(); loadMyOrvs().catch(() => null); } }, 60000);

  return () => {
    offs.forEach((f) => f());
    unsubs.forEach((f) => f());
    clearInterval(refresh);
  };
}
