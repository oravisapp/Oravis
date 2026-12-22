// Stake: $ORVS staking console. The token is not deployed yet, so the console is a disabled form with a
// clear "Coming soon" state. Everything else is live: the Season 1 tier ladder, the connected wallet's standing
// and Robinhood Chain status from the SSE tick.
import { $, esc, on } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { api, state, sub, me } from '../core/store.js';
import { pageHead, stat, seg, setSeg, empty, skelRows } from '../core/ui.js';
import { openConnect, CHAIN } from '../core/wallet.js';
import { num, compact, gwei, ago, shortAddr, pct } from '../core/format.js';
import { toastErr } from '../core/overlay.js';

export const title = 'Stake';

const PILLAR_ICON = { activity: 'activity', identity: 'user', social: 'msg', builder: 'codeBox', agents: 'agents', duels: 'swords', referral: 'users' };

const HOW = [
  ['wallet', 'Non-custodial by design', 'Staking will run through a contract on Robinhood Chain. Tokens move only when you sign a transaction in your own wallet, and unstaking is a wallet action too.'],
  ['layers', 'One ladder for points and stake', 'Season 1 tiers are earned today with verified wallet actions. Staked $ORVS is planned to count toward the same ladder, so both paths lift the same tier.'],
  ['percent', 'Perks come from the live config', 'Each tier\'s fee rebate and points boost below is read from the season config the server enforces, not from a brochure. If the config changes, this page changes.'],
  ['lock', 'Published before it opens', 'The token address, staking contract and any warmup or lockup rules will be published here and in Docs before a single deposit is accepted.'],
];

const DESKS = [
  ['/feed', 'feed', 'Feeds'],
  ['/builders', 'codeBox', 'Builder Codes'],
  ['/create', 'plusSquare', 'Builder Studio'],
  ['/duels', 'swords', 'PvP Duels'],
  ['/agents', 'agents', 'Agents'],
  ['/points', 'medal', 'Season Points'],
];

export default async function render(root, { isCurrent }) {
  let season = null; // /api/v1/points
  let mine = null; // /api/v1/points/:address
  let tab = 'ladder';
  let side = 'stake';

  root.innerHTML = `<div class="page pc-page stk">
    ${pageHead({
      icon: 'stake',
      title: 'Stake',
      tabs: `<span id="stkTabs">${seg([['ladder', 'Staking'], ['matrix', 'Tier Matrix'], ['routes', 'Earn Routes']], tab)}</span>`,
      actions: `<span class="tag warn">${icon('clock')} Coming soon</span><button class="icon-btn" type="button" data-act="refresh" aria-label="Refresh">${icon('refresh')}</button>`,
      below: `<div class="pc-below">
        ${state.status?.brand?.contract ? `<span class="pc-chip" data-copy="${esc(state.status.brand.contract)}" style="cursor:pointer" title="Copy contract address">${icon('lock')}$${esc(state.status?.brand?.ticker || 'ORVS')}<b class="mono">${esc(shortAddr(state.status.brand.contract))}</b>${icon('copy')}</span>` : `<span class="pc-chip">${icon('lock')}$${esc(state.status?.brand?.ticker || 'ORVS')}<b class="warn">CA: Coming soon</b></span>`}
        <span class="pc-chip">${icon('stake')}Staking contract<b class="warn">Not deployed</b></span>
        <span class="sp"></span>
        <a class="pc-chip" id="stkHead" href="${CHAIN.explorer}" target="_blank" rel="noopener"><span class="dot"></span><span>Block —</span></a>
      </div>`,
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
          <div class="cb col gap12" id="stkConsole"></div>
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
    const s = season?.stats;
    const first = season?.tiers?.find((x) => x.min > 0);
    return stat('Your tier', t ? esc(t.name) : '—', mine ? `<span class="priv">${num(mine.total, 0)} pts${mine.rank ? ` · rank #${num(mine.rank)} of ${num(mine.of)}` : ''}</span>` : 'Connect wallet to track')
      + stat('To next tier', t?.next ? `<span class="priv">${num(Math.max(0, t.next.min - mine.total))}</span> pts` : t ? 'Top tier' : first ? `${num(first.min)} pts` : '—', t?.next ? `to ${esc(t.next.name)}` : t ? 'Every perk unlocked' : first ? `${esc(first.name)} is the first tier` : '')
      + stat('Season wallets', s ? num(s.wallets) : '—', s ? `${compact(s.totalPoints)} pts issued · ${num(s.referrals)} referrals` : 'Loading season stats', { dot: true })
      + stat('Staking', 'Coming soon', state.status?.brand?.contract ? `$ORVS CA ${esc(shortAddr(state.status.brand.contract))}` : 'Token CA pending · no deposits', { cls: 'warn' });
  }

  const paintStats = () => { const el = $('.statgrid', root); if (el) el.innerHTML = statsHTML(); };

  /* ---------------- left panel ---------------- */
  function tierCards() {
    const tiers = season.tiers || [];
    const ranked = tiers.filter((t) => t.min > 0);
    const base = tiers.find((t) => t.min === 0);
    const cur = mine?.tier?.name;
    const nextName = mine?.tier?.next?.name;
    const cards = ranked.map((t, i) => {
      const isCur = cur === t.name;
      const isNext = nextName === t.name;
      const reached = mine && mine.total >= t.min;
      return `<div class="stk-tier ${isCur ? 'cur' : ''}">
        <div class="row"><span class="lbl">Tier ${String(i + 1).padStart(2, '0')}</span><span class="sp"></span>${isCur ? '<span class="tag solid">You</span>' : reached ? `<span class="tag acc">${icon('check')}Reached</span>` : isNext ? '<span class="tag">Next</span>' : ''}</div>
        <div class="stk-tname">${esc(t.name)}</div>
        <div class="stk-tmin mono">${num(t.min)} PTS</div>
        <div class="stk-big"><b>${num(t.bps)}</b><span>bps fee rebate</span></div>
        <ul class="stk-perks">
          <li>${icon('check')}${(t.boost || 1).toFixed(2)}× points boost</li>
          <li>${icon('check')}Planned: staked $ORVS counts toward ${esc(t.name)}</li>
        </ul>
        ${isNext ? `<div class="col gap4"><div class="bar"><i style="width:${(Math.max(0, Math.min(1, mine.tier.progress)) * 100).toFixed(1)}%"></i></div><span class="sub priv">${num(mine.total)} / ${num(t.min)} pts · ${pct(mine.tier.progress)}</span></div>` : ''}
        <a class="btn sm block" href="/points">${reached ? 'View my points' : `Earn ${compact(t.min)} pts`} ${icon('arrowR')}</a>
      </div>`;
    }).join('');
    const howHTML = HOW.map(([ic, h, t]) => `<div class="box stk-how"><div class="row">${icon(ic)}<b>${esc(h)}</b></div><p>${esc(t)}</p></div>`).join('');
    return `
      ${base ? `<div class="notice" style="margin-bottom:12px">${icon('info')}<div>Every wallet starts at <b>${esc(base.name)}</b> (${num(base.min)} pts, no rebate). Tiers are non-cumulative: you hold the highest tier your total reaches.${mine && mine.tier?.name === base.name ? ` Your wallet is at ${esc(base.name)} today.` : ''}</div></div>` : ''}
      <div class="stk-tiers">${cards}</div>
      <div class="pc-sec mt16"><span class="lbl">How staking will work</span></div>
      <div class="grid g2 stk-hows">${howHTML}</div>
      <div class="pc-sec mt16"><span class="lbl">Desks that earn tier points today</span></div>
      <div class="row wrap gap4 stk-desks">${DESKS.map(([href, ic, label]) => `<a class="btn sm" href="${href}">${icon(ic)}${esc(label)}${icon('arrowR')}</a>`).join('')}</div>`;
  }

  function matrix() {
    const tiers = season.tiers || [];
    const total = mine?.total;
    return `<div class="tbl-wrap"><table class="tbl">
      <thead><tr><th>Tier</th><th class="r">Min points</th><th class="r">Fee rebate</th><th class="r">Points boost</th><th class="r">Staking path</th><th class="r">${mine ? 'Your status' : 'Status'}</th></tr></thead>
      <tbody>${tiers.map((t) => {
        const reached = Number.isFinite(total) && total >= t.min;
        const isCur = mine?.tier?.name === t.name;
        return `<tr class="${isCur ? 'sel' : ''}"><td><b>${esc(t.name)}</b></td><td class="r m">${num(t.min)}</td><td class="r m">${t.bps ? `${num(t.bps)} bps` : '—'}</td><td class="r m">${(t.boost || 1).toFixed(2)}×</td><td class="r"><span class="tag warn">Soon</span></td><td class="r">${!mine ? '<span class="dim">Connect wallet</span>' : isCur ? '<span class="tag solid">Current</span>' : reached ? '<span class="tag acc">Reached</span>' : `<span class="mono muted priv">${num(t.min - total)} pts to go</span>`}</td></tr>`;
      }).join('')}</tbody></table></div>
      <p class="sub mt12">Points path: live now, from verified wallet actions. Staking path: opens when $ORVS and the staking contract are deployed on Robinhood Chain.</p>`;
  }

  function routes() {
    const rules = Object.entries(season.rules || {});
    if (!rules.length) return empty('No earn routes are configured for this season.');
    return `<div class="tbl-wrap"><table class="tbl">
      <thead><tr><th>Verified action</th><th>Pillar</th><th class="r">Points</th><th class="r">Cap</th></tr></thead>
      <tbody>${rules.map(([, r]) => `<tr><td>${esc(r.label)}</td><td><span class="row gap4 muted">${icon(PILLAR_ICON[r.pillar] || 'dot')}${esc(r.pillar)}</span></td><td class="r m up">+${num(r.pts)}</td><td class="r m muted">${r.once ? 'once' : r.daily ? `${num(r.daily)}/day` : '—'}</td></tr>`).join('')}</tbody></table></div>
      <p class="sub mt12">Every award is tied to a wallet-signed action stored on the server. Referred wallets earn a 1.05× boost and their referrer earns 10% of base points.</p>`;
  }

  function paintPanel() {
    const el = $('#stkPanel', root);
    if (!el) return;
    if (!season) { el.innerHTML = skelRows(4, 60); return; }
    $('#stkPanelTitle', root).textContent = tab === 'matrix' ? 'Tier matrix: points path today, staking path next' : tab === 'routes' ? 'Earn routes that move you up the ladder' : 'Stake $ORVS to climb the same ladder points climb';
    el.innerHTML = tab === 'matrix' ? matrix() : tab === 'routes' ? routes() : tierCards();
  }

  /* ---------------- console (disabled) ---------------- */
  function paintConsole() {
    const el = $('#stkConsole', root);
    if (!el) return;
    const addr = me();
    const tk = state.status?.brand?.ticker || 'ORVS';
    const l = state.live?.chain || {};
    el.innerHTML = `
      <div class="seg stk-side">${[['stake', 'Stake'], ['unstake', 'Unstake']].map(([v, lab]) => `<button type="button" data-side="${v}" class="${side === v ? 'on' : ''}">${lab}</button>`).join('')}</div>
      <div class="field">
        <label>Amount to ${side} <small>Wallet: ${addr ? `<span class="priv">${esc(shortAddr(addr))}</span>` : 'not connected'}</small></label>
        <div class="pc-amt is-off"><input class="input mono" type="text" inputmode="decimal" placeholder="0.00" disabled aria-disabled="true"><span class="mono">$${esc(tk)}</span></div>
      </div>
      <div class="pc-quick">${['25%', '50%', '75%', 'Max'].map((q) => `<button class="btn sm" type="button" disabled>${q}</button>`).join('')}</div>
      <div>
        <div class="kv"><span>Token contract</span>${state.status?.brand?.contract ? `<a class="mono" href="${CHAIN.explorer}/token/${esc(state.status.brand.contract)}" target="_blank" rel="noopener">${esc(shortAddr(state.status.brand.contract))}</a>` : '<span class="warn">Coming soon</span>'}</div>
        <div class="kv"><span>Staking contract</span><span class="warn">Not deployed</span></div>
        <div class="kv"><span>Network</span><span>${esc(CHAIN.name)} · ${CHAIN.id}</span></div>
        <div class="kv"><span>Network gas</span><span id="stkGas">${gwei(l.gasGwei)}</span></div>
        <div class="kv"><span>Counts toward</span><span>Season 1 tier</span></div>
      </div>
      <button class="btn lg block pc-off" type="button" disabled>${icon('lock')} ${side === 'stake' ? 'Staking' : 'Unstaking'} opens at token launch</button>
      ${addr ? '' : `<button class="btn white block" type="button" data-act="connect">${icon('wallet')} Connect wallet to track your tier</button>`}
      <p class="sub" style="margin:0">Nothing on this page can move funds. The form unlocks once the $ORVS contract address is published.</p>`;
  }

  function paintMine() {
    const el = $('#stkMine', root);
    if (!el) return;
    const addr = me();
    if (!addr) {
      el.innerHTML = `<div class="ch"><span class="ic">${icon('medal')}</span><div class="grow"><h3>Your standing</h3><div class="hint">Tier, points and on-chain activity</div></div></div>
        <div class="cb">${empty('Connect a wallet to see your Season 1 tier, rank and Robinhood Chain activity.', 'wallet')}</div>`;
      return;
    }
    if (!mine) { el.innerHTML = `<div class="ch"><span class="ic">${icon('medal')}</span><h3>Your standing</h3></div>${skelRows(3)}`; return; }
    const t = mine.tier;
    el.innerHTML = `<div class="ch"><span class="ic">${icon('medal')}</span><div class="grow"><h3>Your standing</h3><div class="hint mono priv">${esc(shortAddr(addr, 6))}</div></div><span class="tag solid">${esc(t.name)}</span></div>
      <div class="cb">
        <div class="row" style="align-items:flex-end"><span class="val lg priv">${num(mine.total, 0)}</span><span class="sub" style="margin-bottom:3px">pts</span><span class="sp"></span><span class="sub">${mine.rank ? `Rank #${num(mine.rank)} of ${num(mine.of)}` : 'Unranked'}</span></div>
        ${t.next ? `<div class="bar thick mt8"><i style="width:${(Math.max(0, Math.min(1, t.progress)) * 100).toFixed(1)}%"></i></div><div class="sub mt8 priv">${num(Math.max(0, t.next.min - mine.total))} pts to ${esc(t.next.name)} (${num(t.next.bps)} bps · ${t.next.boost.toFixed(2)}×)</div>` : '<div class="sub mt8">Top tier reached.</div>'}
        <div class="mt12">
          <div class="kv"><span>Base points</span><span class="priv">${num(mine.base, 0)}</span></div>
          <div class="kv"><span>Referral points</span><span class="priv">${num(mine.referral, 0)}</span></div>
          <div class="kv"><span>On-chain pillar</span><span class="priv">${num(mine.chainPts, 0)} <span class="dim">(${num(mine.chain?.txCount)} tx)</span></span></div>
          <div class="kv"><span>ETH on Robinhood Chain</span><span class="priv">${mine.chain ? `${mine.chain.balanceEth.toFixed(5)} ETH` : '—'}</span></div>
        </div>
      </div>
      <div class="cf"><a class="btn sm" href="/points">${icon('medal')} Points</a><a class="btn sm" href="/portfolio">${icon('portfolio')} Portfolio</a><span class="sp"></span><a class="btn sm ghost" href="${CHAIN.explorer}/address/${esc(addr)}" target="_blank" rel="noopener">Explorer ${icon('ext')}</a></div>`;
  }

  function paintChain(l = state.live) {
    const c = l?.chain || {};
    const head = $('#stkHead', root);
    if (head) head.innerHTML = `<span class="dot ${c.ok === false ? 'off' : ''}"></span><span>${esc(CHAIN.name)} #${num(c.block)}</span><b>${gwei(c.gasGwei)}</b>${icon('ext')}`;
    const ok = $('#stkOk', root);
    if (ok) { ok.className = `tag ${c.ok === false ? 'no' : 'acc'}`; ok.textContent = c.ok === false ? 'Degraded' : 'Live'; }
    const g = $('#stkGas', root);
    if (g) g.textContent = gwei(c.gasGwei);
    const el = $('#stkChain', root);
    if (!el) return;
    el.innerHTML = `<div class="kv"><span>Head block</span><span>#${num(c.block)}</span></div>
      <div class="kv"><span>Gas price</span><span>${gwei(c.gasGwei)}</span></div>
      <div class="kv"><span>Block rate</span><span>${c.bps ? `${c.bps.toFixed(2)} blocks/s` : '—'}</span></div>
      <div class="kv"><span>Stack</span><span>Arbitrum Orbit L2 · ETH gas</span></div>
      <div class="kv"><span>Last update</span><span>${c.at ? ago(c.at) : '—'}</span></div>`;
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
    if (!addr) { mine = null; paintStats(); paintMine(); paintPanel(); return; }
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

  paintConsole();
  paintMine();
  paintChain();
  await Promise.all([loadSeason(), loadMine()]);
  if (!isCurrent()) return undefined;

  /* ---------------- events ---------------- */
  const offs = [
    on(root, 'click', '#stkTabs [data-tab]', (e, b) => { tab = b.dataset.tab; setSeg($('#stkTabs', root), 'data-tab', tab); paintPanel(); }),
    on(root, 'click', '[data-side]', (e, b) => { side = b.dataset.side; paintConsole(); }),
    on(root, 'click', '[data-act="connect"]', () => openConnect()),
    on(root, 'click', '[data-act="refresh"]', async (e, b) => { b.classList.add('loading'); await Promise.all([loadSeason(), loadMine()]); b.classList.remove('loading'); }),
  ];
  const unsubs = [
    sub('tick', (l) => paintChain(l)),
    sub('wallet', () => { paintConsole(); loadMine(); }),
    sub('session', () => { paintConsole(); loadMine(); }),
  ];
  const refresh = setInterval(() => { if (!document.hidden) loadMine(); }, 60000);

  return () => {
    offs.forEach((f) => f());
    unsubs.forEach((f) => f());
    clearInterval(refresh);
  };
}
