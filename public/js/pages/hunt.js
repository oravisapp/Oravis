// Whale Hunt: live perp liquidation-cliff radar over tracked Hyperliquid accounts, with an account X-ray and a model-odds ticket.
import { $, esc, every, on, copyText } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { api, state, sub } from '../core/store.js';
import { pageHead, stat, seg, setSeg, empty, skelRows } from '../core/ui.js';
import { usd, px, pct, mult, num, shortAddr, ago, chg, chgClass, clamp } from '../core/format.js';
import { setQuery } from '../core/router.js';
import { toast, toastErr } from '../core/overlay.js';
import { orvs, loadOrvs, loadMyOrvs, orvsOn, isHolderNow, fmtOrvs } from '../core/orvs.js';

const ALERT_KEY = 'oravis.whaleAlerts';

export const title = 'Whale Hunt';

const EXPLORER = 'https://app.hyperliquid.xyz/explorer/address/';
const COINS = ['ALL', 'BTC', 'ETH', 'SOL', 'HYPE', 'ALTS'];
const TIERS = [['all', 'All'], ['critical', '≤5% Crit'], ['risk', '≤12% Risk'], ['mega', '≥$50K Mega']];
const SORTS = [['cliff', 'Closest cliff'], ['notional', 'Largest notional']];
const STAKES = [25, 100, 250, 500];
const PAGE = matchMedia('(max-width: 640px)').matches ? 12 : 40;
const isAddr = (a) => /^0x[0-9a-fA-F]{40}$/.test(String(a || '').trim());
const keyOf = (p) => `${p.address}|${p.coin}`;
const sideTag = (p) => `<span class="tag ${p.side === 'LONG' ? 'acc' : 'no'}">${esc(p.side)} ${esc(num(p.leverage))}x</span>`;
const tierTag = (t) => (t === 'critical' ? '<span class="tag no">Critical</span>' : t === 'risk' ? '<span class="tag warn">At risk</span>' : '<span class="tag">Safe</span>');
// The touch model floors odds at 0.2%, so very far cliffs read as "<0.5%" / ">100x" rather than a spurious exact figure.
const odds = (p) => (p == null ? '—' : p < 0.005 ? '<0.5%' : pct(p, 1));
const hx = (m) => (Number.isFinite(m) ? (m > 100 ? '>100x' : mult(m)) : '—');
const move = (p) => (p.side === 'LONG' ? 'drop' : 'squeeze');
const proxLeft = (d) => (Number.isFinite(d) ? clamp(d / 0.2, 0, 1) * 100 : 100);
const signedUsd = (v) => (Number.isFinite(v) ? `${v > 0 ? '+' : ''}${usd(v)}` : '—');
const pnlCls = (v) => (v > 0 ? 'up' : v < 0 ? 'down' : 'muted');

export default async function render(root, { query, isCurrent }) {
  const st = {
    coin: COINS.includes(String(query.coin || '').toUpperCase()) ? String(query.coin).toUpperCase() : 'ALL',
    sort: query.sort === 'notional' ? 'notional' : 'cliff',
    tier: ['critical', 'risk', 'mega'].includes(query.tier) ? query.tier : 'all',
    focus: isAddr(query.focus) ? String(query.focus).toLowerCase() : null,
    sel: null, // { address, coin }
    list: [],
    summary: null,
    at: 0,
    shown: PAGE,
    xray: null, // { address, data, at, error }
    mode: 'harpoon',
    stake: 100,
    tick: 0,
    loaded: false,
  };
  if (st.focus) st.sel = { address: st.focus, coin: null };

  root.innerHTML = `<div class="page bpage hunt">
    ${pageHead({
      icon: 'crosshair',
      title: 'Whale Hunt',
      tabs: seg(SORTS, st.sort, 'data-sort'),
      actions: `<button class="btn sm hunt-alerts" type="button" data-alerts hidden></button><span class="live-pill hunt-live"><span class="dot"></span><span id="huntAge">5s</span></span><button class="icon-btn" type="button" data-refresh aria-label="Refresh">${icon('refresh')}</button>`,
      below: `<div class="hunt-filters">
          ${seg(COINS, st.coin, 'data-coin')}
          ${seg(TIERS, st.tier, 'data-tier')}
          <form class="search hunt-scan" id="huntScan" autocomplete="off">${icon('search')}<input class="input mono" name="a" placeholder="Scan any Hyperliquid 0x address" aria-label="Hyperliquid address" spellcheck="false" value="${esc(st.focus || '')}"><button class="btn xs acc" type="submit">Target</button></form>
        </div>`,
      stats: [
        stat('Tracked perp notional', '—', '—', { id: 'hsNotional', dot: true }),
        stat('Critical ≤5% cliffs', '—', '—', { id: 'hsCritical' }),
        stat('Nearest cliff buffer', '—', '—', { id: 'hsNearest' }),
        stat('Accounts scanned', '—', '—', { id: 'hsScanned' }),
      ].join(''),
    })}
    <div class="main-side">
      <div class="stack">
        <div class="card hunt-detail" id="huntDetail">${skelRows(5)}</div>
        <div class="card">
          <div class="ch"><span class="ic">${icon('layers')}</span><div class="grow"><h3>Live perp whale radar</h3><div class="hint">Positions with a liquidation price, ranked by the selected order</div></div><span class="tag" id="huntCount">—</span></div>
          <div class="hunt-head"><span>Target · side</span><span>Notional · cliff</span><span>Cliff proximity</span><span class="r">24h touch</span><span>Harpoon / shield</span><span class="r">uPnL</span><span></span></div>
          <div id="huntList">${skelRows(6, 34)}</div>
          <div class="cf hunt-foot"><span class="sub">Perp positions: Hyperliquid public API · touch odds use a driftless barrier model on 72h hourly volatility.</span><span class="sp"></span><button class="btn sm hide" type="button" id="huntMore">Show more</button></div>
        </div>
      </div>
      <div class="side-sticky">
        <div class="card" id="huntTicket"></div>
        <div class="card">
          <div class="ch"><span class="ic">${icon('target')}</span><div class="grow"><h3>Cliff map by coin</h3><div class="hint">Positions in the current filter</div></div></div>
          <div id="huntMap">${skelRows(4, 22)}</div>
        </div>
      </div>
    </div>
  </div>`;

  const els = {
    detail: $('#huntDetail', root),
    list: $('#huntList', root),
    count: $('#huntCount', root),
    more: $('#huntMore', root),
    ticket: $('#huntTicket', root),
    map: $('#huntMap', root),
    age: $('#huntAge', root),
  };

  const selected = () => {
    if (!st.sel) return null;
    const { address, coin } = st.sel;
    const xp = st.xray?.address === address ? st.xray.data?.positions || [] : [];
    const fromX = coin ? xp.find((p) => p.coin === coin) : null;
    const fromL = st.list.find((p) => p.address === address && (!coin || p.coin === coin));
    return fromX ? { ...fromL, ...fromX } : fromL || null;
  };

  /* ---------------------------------------------------------- stats */
  const setStat = (id, val, sub) => {
    const c = $(`#${id}`, root);
    if (!c) return;
    c.querySelector('.val').innerHTML = val;
    const s = c.querySelector('.sub');
    if (s) s.innerHTML = sub;
  };
  const paintStats = () => {
    const s = st.summary;
    if (!s) return;
    setStat('hsNotional', usd(s.notional), `${num(s.positions)} positions · ${num(s.mega)} ≥$50K`);
    setStat('hsCritical', `<span class="${s.critical ? 'down' : ''}">${num(s.critical)}</span>`, `${num(s.risk)} endangered ≤12%`);
    const top = st.list.reduce((m, p) => Math.max(m, p.harpoon && p.harpoon < 100 ? p.harpoon : 0), 0);
    setStat('hsNearest', Number.isFinite(s.nearest) ? pct(s.nearest, 2) : '—', top ? `Top harpoon in view ${mult(top)}` : 'No cliff in range');
    setStat('hsScanned', `${num(s.scanned)}<span class="dim">/${num(s.tracked)}</span>`, s.at ? `Snapshot ${ago(s.at)}` : 'Warming up');
  };

  /* ---------------------------------------------------------- radar list */
  const rowHTML = (p) => {
    const k = keyOf(p);
    const on = st.sel && st.sel.address === p.address && (!st.sel.coin || st.sel.coin === p.coin);
    return `<div class="hunt-row${on ? ' sel' : ''}" data-key="${esc(k)}" tabindex="0" role="button" aria-label="${esc(`${p.coin} ${p.side} ${shortAddr(p.address)}`)}">
      <div class="hunt-tgt"><div class="row gap4 wrap"><b class="mono">${esc(p.coin)}</b>${sideTag(p)}${p.tier !== 'safe' ? tierTag(p.tier) : ''}</div>
        <a class="hunt-addr mono priv" href="${EXPLORER}${esc(p.address)}" target="_blank" rel="noopener" title="Open on the Hyperliquid explorer">${esc(shortAddr(p.address))}${icon('ext')}</a></div>
      <div class="hunt-not"><b class="mono">${usd(p.notional)}</b><span class="sub mono">Liq $${px(p.liq)}</span></div>
      <div class="hunt-prox"><div class="row"><span class="mono tier-${esc(p.tier)}">${pct(p.distance, 2)}</span><span class="sp"></span><span class="dim">${move(p)}</span></div><div class="prox"><i style="left:${proxLeft(p.distance).toFixed(1)}%"></i></div></div>
      <div class="hunt-odds r"><b class="mono">${odds(p.touch24)}</b><span class="sub">24h touch</span></div>
      <div class="hunt-hs mono"><span class="down">Harpoon ${hx(p.harpoon)}</span><span class="up">Shield ${mult(p.shield)}</span></div>
      <div class="hunt-pnl r mono ${pnlCls(p.upnl)}">${signedUsd(p.upnl)}</div>
      <div class="hunt-act"><a class="btn xs" href="/hedge?address=${esc(p.address)}&coin=${esc(p.coin)}" title="Hedge this position with outcome rails">${icon('shield')}Hedge</a></div>
    </div>`;
  };
  const paintList = () => {
    const list = st.list;
    els.count.textContent = list.length >= 200 ? 'Top 200' : `${num(list.length)} targets`;
    if (!list.length) {
      els.list.innerHTML = empty(st.loaded ? 'No tracked position matches this filter right now. Try another coin or tier.' : 'Scanning tracked accounts…', 'crosshair');
      els.more.classList.add('hide');
      return;
    }
    els.list.innerHTML = list.slice(0, st.shown).map(rowHTML).join('');
    els.more.classList.toggle('hide', list.length <= st.shown);
    els.more.textContent = `Show more (${num(list.length - st.shown)})`;
  };

  /* ---------------------------------------------------------- coin map */
  const paintMap = () => {
    const by = new Map();
    for (const p of st.list) {
      const c = by.get(p.coin) || { coin: p.coin, n: 0, notional: 0, crit: 0, nearest: null, long: 0, short: 0 };
      c.n += 1;
      c.notional += p.notional || 0;
      if (p.tier === 'critical') c.crit += 1;
      if (p.side === 'LONG') c.long += p.notional || 0; else c.short += p.notional || 0;
      if (Number.isFinite(p.distance) && (c.nearest === null || p.distance < c.nearest)) c.nearest = p.distance;
      by.set(p.coin, c);
    }
    const rows = [...by.values()].sort((a, b) => b.notional - a.notional).slice(0, 8);
    if (!rows.length) { els.map.innerHTML = empty('No positions in view.', 'target'); return; }
    els.map.innerHTML = `<div class="hunt-map">${rows.map((c) => {
      const lp = c.long + c.short ? (c.long / (c.long + c.short)) * 100 : 50;
      const live = state.live?.perps?.[c.coin];
      return `<button type="button" class="hunt-mrow" data-coinpick="${esc(c.coin)}">
        <span class="hunt-mc"><b class="mono">${esc(c.coin)}</b><span class="sub mono">${live ? `$${px(live.px)}` : `${num(c.n)} pos`}</span></span>
        <span class="hunt-mb"><span class="row"><span class="sub mono">${usd(c.notional)}</span><span class="sp"></span>${c.crit ? `<span class="mono down" style="font-size:11.5px">${num(c.crit)} crit</span>` : `<span class="mono dim" style="font-size:11.5px">${pct(c.nearest, 1)}</span>`}</span>
          <span class="bar split hunt-ls"><i style="width:${lp.toFixed(1)}%;background:var(--yes)"></i><i style="width:${(100 - lp).toFixed(1)}%;background:var(--no)"></i></span></span>
      </button>`;
    }).join('')}</div><div class="cf"><span class="sub"><span class="up">■</span> long notional <span class="down" style="margin-left:8px">■</span> short notional</span></div>`;
  };

  /* ---------------------------------------------------------- detail */
  const paintDetail = () => {
    const p = selected();
    const x = st.xray;
    if (!st.sel) {
      els.detail.innerHTML = empty('Pick a target from the radar, or scan any Hyperliquid address.', 'crosshair');
      return;
    }
    if (!p) {
      if (x && x.address === st.sel.address && (x.error || x.data)) {
        els.detail.innerHTML = `<div class="ch"><span class="ic">${icon('crosshair')}</span><div class="grow"><h3 class="mono priv">${esc(shortAddr(st.sel.address, 6))}</h3><div class="hint">Account X-ray</div></div><a class="btn sm" href="${EXPLORER}${esc(st.sel.address)}" target="_blank" rel="noopener">Explorer ${icon('ext')}</a></div>
          ${empty(x.error ? `Could not read this account: ${esc(x.error)}` : 'This address has no open perp positions on Hyperliquid right now.', 'info')}`;
      } else els.detail.innerHTML = skelRows(5);
      return;
    }
    const live = state.live?.perps?.[p.coin];
    const mark = live?.px || p.mark;
    const dist = p.liq && mark ? Math.abs(mark - p.liq) / mark : p.distance;
    const tier = dist == null ? 'safe' : dist <= 0.05 ? 'critical' : dist <= 0.12 ? 'risk' : 'safe';
    const t24 = p.touch24;
    const acc = x?.address === p.address ? x.data : null;
    const others = (acc?.positions || []).filter((q) => q.coin !== p.coin);
    els.detail.innerHTML = `
      <div class="ch hunt-dh"><span class="ic hunt-tic tier-${tier}">${icon('crosshair')}</span>
        <div class="grow row wrap gap4"><a class="mono priv hunt-dt" href="${EXPLORER}${esc(p.address)}" target="_blank" rel="noopener">${esc(shortAddr(p.address, 5))} ${icon('ext')}</a>${tierTag(tier)}<span class="tag ${p.side === 'LONG' ? 'acc' : 'no'}">${esc(p.coin)} ${esc(p.side)} ${esc(num(p.leverage))}x</span></div>
        <div class="row wrap gap4 hunt-dacts">
          <a class="btn sm" href="/hedge?address=${esc(p.address)}&coin=${esc(p.coin)}">${icon('shield')}Hedge</a>
          <a class="btn sm" href="${EXPLORER}${esc(p.address)}" target="_blank" rel="noopener">Explorer ${icon('ext')}</a>
          <button class="btn sm" type="button" data-copyaddr="${esc(p.address)}">${icon('copy')}Copy</button>
        </div>
      </div>
      <div class="cb col gap12">
        <div class="box hunt-sr statrow" style="--n:4;padding:0">
          <div><span class="lbl">Position size</span><span class="val">${usd(p.notional)}</span><span class="sub mono">${esc(num(p.size, p.size < 10 ? 4 : 2))} ${esc(p.coin)} · ${esc(p.marginType || 'cross')}</span></div>
          <div><span class="lbl">Entry / mark</span><span class="val">$${px(mark)}</span><span class="sub mono">Entry $${px(p.entry)}</span></div>
          <div><span class="lbl">Liq cliff price</span><span class="val tier-${tier}">${p.liq ? `$${px(p.liq)}` : '—'}</span><span class="sub mono">${dist != null ? `${pct(dist, 2)} from mark` : 'No liquidation price'}</span></div>
          <div><span class="lbl">Unrealized PnL</span><span class="val ${pnlCls(p.upnl)}">${signedUsd(p.upnl)}</span><span class="sub mono">Margin ${usd(p.margin)} (${chg(p.roe)} ROE)</span></div>
        </div>
        <div class="box">
          <div class="row wrap"><span class="lbl">Liquidation cliff proximity</span><span class="sp"></span><span class="tag">${dist != null ? `${pct(dist, 2)} buffer` : 'No cliff'}</span><span class="mono sub">${dist != null ? `${p.side === 'LONG' ? '−' : '+'}${pct(dist, 2)} ${move(p)} triggers liquidation` : ''}</span></div>
          <div class="prox mt12"><i style="left:${proxLeft(dist).toFixed(1)}%"></i></div>
          <div class="row mt8 hunt-scale mono dim"><span>0%</span><span class="sp"></span><span>5%</span><span class="sp"></span><span>10%</span><span class="sp"></span><span>15%</span><span class="sp"></span><span>20%+</span></div>
          ${t24 != null ? `<div class="row wrap mt12 hunt-hsline"><span class="lbl">Wipeout · harpoon <b class="down mono">${odds(t24)} · ${hx(p.harpoon)}</b></span><span class="sp"></span><span class="lbl">Survival · shield <b class="up mono">${pct(1 - t24, 1)} · ${mult(p.shield)}</b></span></div>
          <div class="bar split thick mt8"><i style="width:${(t24 * 100).toFixed(1)}%;background:var(--no)"></i><i style="width:${(100 - t24 * 100).toFixed(1)}%;background:var(--yes)"></i></div>` : ''}
        </div>
        <div class="hunt-oracle mono"><span class="dot"></span><b>${esc(p.coin)}</b><span>Mark $${px(mark)}</span><span class="dim">·</span><span class="${chgClass(live?.ch)}">${chg(live?.ch, 2)} 24h</span><span class="dim">·</span><span>σ1h ${p.sigmaH ? pct(p.sigmaH, 2) : '—'}</span><span class="dim">·</span><span>Cum. funding ${usd(p.funding)}</span>${acc ? `<span class="dim">·</span><span>Account ${usd(acc.accountValue)}</span>` : ''}</div>
        ${others.length ? `<div><div class="lbl" style="margin-bottom:8px">Other positions on this account (${others.length})</div><div class="mini">${others.slice(0, 8).map((q) => `<button type="button" class="mini-row hunt-orow" data-pick="${esc(q.address)}|${esc(q.coin)}">${sideTag(q)}<b class="mono">${esc(q.coin)}</b><span class="mono sub">${usd(q.notional)}</span><span class="sp"></span><span class="mono sub">${q.liq ? `liq $${px(q.liq)}` : 'no liq'}</span><span class="mono tier-${esc(q.tier || 'safe')}" style="font-size:12px;min-width:52px;text-align:right">${q.distance != null ? pct(q.distance, 1) : '—'}</span><span class="mono ${pnlCls(q.upnl)}" style="font-size:12px;min-width:64px;text-align:right">${signedUsd(q.upnl)}</span></button>`).join('')}</div></div>` : ''}
      </div>`;
  };

  /* ---------------------------------------------------------- ticket */
  // Ticket: the shell (mode tabs, stake input) is built once; computed rows update in place so typing keeps focus.
  const paintTicket = () => {
    if (!els.ticket.firstChild) {
      els.ticket.innerHTML = `
        <div class="ch"><span class="dot"></span><h3 class="grow">Cliff ticket</h3><span class="tag v">Model odds</span></div>
        <div class="cb col gap12">
          <div class="seg hunt-modes">${[['harpoon', 'target', 'Wipeout · Harpoon'], ['shield', 'shield', 'Survival · Shield']].map(([v, ic, l]) => `<button type="button" data-mode="${v}">${icon(ic)}${l}</button>`).join('')}</div>
          <div class="field"><label>Stake <small>USDC</small></label>
            <div class="hunt-stake"><span class="mono dim">$</span><input class="input mono" id="huntStake" type="number" min="1" step="1" inputmode="decimal" value="${esc(st.stake)}" aria-label="Stake in USDC"><span class="mono dim">USDC</span></div>
            <div class="hunt-presets">${STAKES.map((v) => `<button type="button" class="btn sm" data-stake="${v}">$${v}</button>`).join('')}</div>
          </div>
          <div class="box">
            <b style="font-weight:500" id="htHead"></b>
            <div class="sub" style="margin:3px 0 8px" id="htDesc"></div>
            <div class="kv"><span>Trigger</span><span id="htTrig"></span></div>
            <div class="kv"><span>Implied odds</span><span id="htOdds"></span></div>
            <div class="kv"><span>Fair multiplier</span><span id="htMult"></span></div>
            <div class="kv"><span>Max return</span><span id="htRet"></span></div>
            <div class="kv"><span>Net if right</span><span class="up" id="htNet"></span></div>
          </div>
          <div class="notice">${icon('info')}<div>Odds come from live volatility, not a tradable book. Real outcome rails that pay on this cliff are priced in the Perp Hedger.</div></div>
          <a class="btn primary block" id="htHedge" href="/hedge">${icon('shield')}Find live rails in Perp Hedger</a>
          <button class="btn block" type="button" disabled title="On-chain settlement contracts are not deployed yet">${icon('lock')}<span id="htLock">Lock harpoon on Oravis</span><span class="soon">SOON</span></button>
        </div>`;
    }
    const p = selected();
    const t24 = p?.touch24;
    const harpoon = st.mode === 'harpoon';
    const prob = t24 == null ? null : harpoon ? t24 : 1 - t24;
    const m = prob ? 1 / prob : null;
    const stake = Number(st.stake) || 0;
    const set = (id, html) => { const n = $(`#${id}`, els.ticket); if (n) n.innerHTML = html; };
    for (const b of els.ticket.querySelectorAll('[data-mode]')) {
      const onNow = b.dataset.mode === st.mode;
      b.classList.toggle('on', onNow);
      b.classList.toggle('hunt-on-no', onNow && b.dataset.mode === 'harpoon');
      b.classList.toggle('acc', onNow && b.dataset.mode === 'shield');
    }
    for (const b of els.ticket.querySelectorAll('[data-stake]')) b.classList.toggle('acc', Number(b.dataset.stake) === stake);
    set('htHead', p ? `${harpoon ? 'Harpoon' : 'Shield'} <span class="mono priv">${esc(shortAddr(p.address))}</span> · ${esc(p.coin)} ${esc(p.side)}` : 'No target selected');
    set('htDesc', harpoon ? 'Pays if the mark touches this liquidation cliff within 24h.' : 'Pays if the position survives the next 24h without touching its cliff.');
    set('htTrig', p?.liq ? `${harpoon ? '' : 'No touch: '}${esc(p.coin)} ${p.side === 'LONG' ? '≤' : '≥'} $${px(p.liq)}` : '—');
    set('htOdds', odds(prob));
    set('htMult', `<span class="${harpoon ? 'down' : 'up'}">${hx(m)}</span>`);
    set('htRet', m ? usd(stake * m) : '—');
    set('htNet', m ? `+${usd(stake * m - stake)}` : '—');
    set('htLock', `Lock ${harpoon ? 'harpoon' : 'shield'} on Oravis`);
    const a = $('#htHedge', els.ticket);
    if (a) a.setAttribute('href', p ? `/hedge?address=${encodeURIComponent(p.address)}&coin=${encodeURIComponent(p.coin)}&budget=${encodeURIComponent(stake)}` : '/hedge');
  };
  const ticketVals = paintTicket;

  const paintAll = () => {
    paintStats();
    paintList();
    paintMap();
    paintDetail();
    paintTicket();
  };

  /* ---------------------------------------------------------- data */
  let loading = false;
  const loadXray = async (address) => {
    try {
      const data = await api(`perps/xray/${address}`);
      if (!isCurrent() || st.sel?.address !== address) return;
      st.xray = { address, data, at: Date.now() };
      if (!st.sel.coin) {
        const best = [...(data.positions || [])].sort((a, b) => (a.distance ?? 9) - (b.distance ?? 9) || b.notional - a.notional)[0];
        if (best) st.sel.coin = best.coin;
      }
    } catch (e) {
      if (!isCurrent() || st.sel?.address !== address) return;
      st.xray = { address, data: null, error: e.message, at: Date.now() };
    }
  };
  const load = async (force = false) => {
    if (loading && !force) return;
    loading = true;
    try {
      const qs = new URLSearchParams({ coin: st.coin, sort: st.sort, limit: '200' });
      if (st.tier !== 'all') qs.set('tier', st.tier);
      const r = await api(`whales?${qs}`);
      if (!isCurrent()) return;
      st.list = r.positions || [];
      checkAlerts(st.list);
      st.summary = r.summary;
      st.at = r.at;
      st.loaded = true;
      if (!st.sel && st.list[0]) st.sel = { address: st.list[0].address, coin: st.list[0].coin };
      const a = st.sel?.address;
      if (a && (st.xray?.address !== a || st.tick % 3 === 0 || force)) await loadXray(a);
      st.tick += 1;
      if (!isCurrent()) return;
      paintAll();
    } finally {
      loading = false;
    }
  };

  const select = async (address, coin) => {
    st.sel = { address, coin: coin || null };
    setQuery({ focus: address });
    for (const r of root.querySelectorAll('.hunt-row')) r.classList.toggle('sel', r.dataset.key === `${address}|${coin}`);
    paintDetail();
    paintTicket();
    if (st.xray?.address !== address) {
      await loadXray(address);
      if (!isCurrent()) return;
      paintDetail();
      paintTicket();
      paintList();
    }
  };

  /* ---------------------------------------------------------- events */
  const offs = [
    on(root, 'click', '[data-sort]', (e, b) => { st.sort = b.dataset.sort; setSeg(root, 'data-sort', st.sort); setQuery({ sort: st.sort === 'cliff' ? null : st.sort }); st.shown = PAGE; load(true); }),
    on(root, 'click', '[data-coin]', (e, b) => { st.coin = b.dataset.coin; setSeg(root, 'data-coin', st.coin); setQuery({ coin: st.coin === 'ALL' ? null : st.coin }); st.shown = PAGE; load(true); }),
    on(root, 'click', '[data-tier]', (e, b) => { st.tier = b.dataset.tier; setSeg(root, 'data-tier', st.tier); setQuery({ tier: st.tier === 'all' ? null : st.tier }); st.shown = PAGE; load(true); }),
    on(root, 'click', '[data-coinpick]', (e, b) => {
      const c = b.dataset.coinpick;
      st.coin = COINS.includes(c) ? c : 'ALL';
      setSeg(root, 'data-coin', st.coin);
      setQuery({ coin: st.coin === 'ALL' ? null : st.coin });
      if (!COINS.includes(c)) { const p = st.list.find((x) => x.coin === c); if (p) select(p.address, p.coin); return; }
      load(true);
    }),
    on(root, 'click', '[data-refresh]', async (e, b) => { b.classList.add('loading'); try { await load(true); } catch (err) { toastErr(err); } b.classList.remove('loading'); }),
    on(root, 'click', '.hunt-row', (e, row) => {
      if (e.target.closest('a,button')) return;
      const [a, c] = row.dataset.key.split('|');
      select(a, c);
    }),
    on(root, 'keydown', '.hunt-row', (e, row) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      e.preventDefault();
      const [a, c] = row.dataset.key.split('|');
      select(a, c);
    }),
    on(root, 'click', '[data-pick]', (e, b) => { const [a, c] = b.dataset.pick.split('|'); select(a, c); }),
    on(root, 'click', '[data-copyaddr]', async (e, b) => { await copyText(b.dataset.copyaddr); toast('Address copied'); }),
    on(root, 'click', '[data-mode]', (e, b) => { st.mode = b.dataset.mode; paintTicket(); }),
    on(root, 'click', '[data-stake]', (e, b) => { st.stake = Number(b.dataset.stake); const i = $('#huntStake', root); if (i) i.value = st.stake; ticketVals(); }),
    on(root, 'input', '#huntStake', (e, inp) => { st.stake = Math.max(0, Number(inp.value) || 0); ticketVals(); }),
    on(root, 'submit', '#huntScan', (e, f) => {
      e.preventDefault();
      const a = f.a.value.trim();
      if (!isAddr(a)) { toast('Enter a valid 0x address (42 characters)', 'err'); return; }
      st.focus = a.toLowerCase();
      select(st.focus, null);
    }),
  ];
  els.more.addEventListener('click', () => { st.shown += PAGE; paintList(); });

  // live mark and age between polls
  const unTick = sub('tick', () => {
    if (st.at) els.age.textContent = ago(st.at) === 'now' ? 'live' : ago(st.at);
    const p = selected();
    if (p && state.live?.perps?.[p.coin]) paintDetail();
  });

  /* ---------------------------------------------------------- holder alerts */
  // $ORVS holders can switch on alerts: a toast (and a browser notification when allowed) when a position crosses
  // into the critical band (5% or less from liquidation) or a new $1M+ position appears in the current view.
  let alertsOn = localStorage.getItem(ALERT_KEY) === '1';
  let seen = null; // key -> position, from the previous poll
  function paintAlertBtn() {
    const b = $('[data-alerts]', root);
    if (!b) return;
    b.hidden = !orvsOn();
    const live = alertsOn && isHolderNow();
    b.className = `btn sm hunt-alerts ${live ? 'acc' : ''}`;
    b.setAttribute('aria-pressed', String(live));
    b.innerHTML = `${icon(live ? 'bolt' : 'lock')}${live ? 'Alerts on' : 'Whale alerts'}`;
  }
  function notify(text) {
    toast(text, 'info', 9000);
    try { if (document.hidden && 'Notification' in window && Notification.permission === 'granted') new Notification('Oravis Whale Hunt', { body: text, icon: '/img/logo.svg' }); } catch { /* optional */ }
  }
  let seenView = '';
  function checkAlerts(list) {
    const view = `${st.coin}|${st.tier}|${st.sort}`;
    if (view !== seenView) { seen = null; seenView = view; } // a new filter is not a new whale
    const now = new Map(list.map((p) => [`${p.address}|${p.coin}`, p]));
    if (alertsOn && isHolderNow() && seen) {
      const out = [];
      for (const [k, p] of now) {
        const was = seen.get(k);
        if (p.tier === 'critical' && was && was.tier !== 'critical') out.push(`${p.coin} ${p.side} ${usd(p.notional)} is now ${pct(p.distance, 1)} from liquidation (${shortAddr(p.address)})`);
        else if (!was && p.notional >= 1e6) out.push(`New ${p.coin} ${p.side} whale: ${usd(p.notional)}, liquidation ${p.distance != null ? `${pct(p.distance, 1)} away` : 'not set'}`);
      }
      out.slice(0, 3).forEach(notify);
      if (out.length > 3) notify(`${out.length - 3} more whale moves in view`);
    }
    seen = now;
  }
  offs.push(on(root, 'click', '[data-alerts]', async () => {
    await loadMyOrvs().catch(() => null);
    if (!isHolderNow()) {
      toast(`Whale alerts are on the holder desk: ${fmtOrvs(orvs.info?.holderMin)} $ORVS held or staked.${state.wallet.address ? '' : ' Connect a wallet first.'}`, 'info', 7000);
      return;
    }
    alertsOn = !alertsOn;
    localStorage.setItem(ALERT_KEY, alertsOn ? '1' : '0');
    if (alertsOn && 'Notification' in window && Notification.permission === 'default') Notification.requestPermission().catch(() => {});
    toast(alertsOn ? 'Whale alerts on: new $1M+ positions and fresh critical cliffs in this view' : 'Whale alerts off', 'info');
    paintAlertBtn();
  }));
  const unOrvs = sub('orvs', paintAlertBtn);
  loadOrvs().then(() => { paintAlertBtn(); return loadMyOrvs(); }).catch(() => null);

  paintTicket();
  if (st.focus) loadXray(st.focus);
  const stop = every(5000, () => load());

  return () => {
    stop();
    unTick();
    unOrvs();
    offs.forEach((f) => f());
  };
}
