// Portfolio: Robinhood Chain wallet balance, outcome positions (Polymarket public data) and perp positions
// (Hyperliquid public API) for the connected wallet, or any address read-only via ?address=0x…
import { $, esc, on, every, copyText } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { api, state, sub, me } from '../core/store.js';
import { pageHead, stat, seg, setSeg, empty, skel, skelRows, connectGate } from '../core/ui.js';
import { CHAIN } from '../core/wallet.js';
import { navigate } from '../core/router.js';
import { usd, usdFull, cents, num, px, pct, shortAddr, ago, chgClass, compact } from '../core/format.js';
import { toast } from '../core/overlay.js';
import { mimg } from '../core/blocks.js';

export const title = 'Portfolio';

const isAddr = (a) => /^0x[0-9a-fA-F]{40}$/.test(String(a || ''));
const plural = (n, w) => `${num(n)} ${w}${n === 1 ? '' : 's'}`;
const signed = (v, f = usd) => (Number.isFinite(v) ? `${v > 0 ? '+' : ''}${f(v)}` : '—');

// The positions feed can return zero size/price/PnL while value and percent PnL are set; derive the missing
// figures from the fields that are present (cost = value / (1 + pnl%), size = cost / avg).
function normPos(p) {
  let { size, curPrice, cashPnl } = p;
  const value = Number(p.value) || 0;
  if (!(size > 0) && p.avgPrice > 0 && Number.isFinite(p.percentPnl) && p.percentPnl > -99.999) {
    size = value / (1 + p.percentPnl / 100) / p.avgPrice;
  }
  if (!(curPrice > 0) && size > 0) curPrice = value / size;
  if (!cashPnl && size > 0 && p.avgPrice > 0) cashPnl = value - size * p.avgPrice;
  return { ...p, size, curPrice, cashPnl, value };
}

function previewHTML() {
  const rows = Array.from({ length: 6 }, () => `<tr><td>${skel(14, '70%')}</td><td>${skel(12, '40px')}</td><td class="r">${skel(12, '50px')}</td><td class="r">${skel(12, '40px')}</td><td class="r">${skel(12, '40px')}</td><td class="r">${skel(12, '60px')}</td><td class="r">${skel(12, '60px')}</td></tr>`).join('');
  return `<div class="page pc-page pf">
    ${pageHead({ icon: 'portfolio', title: 'Portfolio', tabs: seg([['all', 'Overview'], ['outcomes', 'Positions', 0], ['perps', 'Perps', 0]], 'all'), stats: stat('Total tracked value', '$0.00', 'Unrealized P&L') + stat('Robinhood Chain', '0 ETH', '$0.00') + stat('Outcome positions', '$0.00', '0 positions') + stat('Perp account', '$0.00', '0 positions') })}
    <div class="main-side"><div class="stack"><div class="card"><div class="ch"><h3>Outcome positions</h3></div><div class="tbl-wrap"><table class="tbl"><thead><tr><th>Market</th><th>Side</th><th class="r">Shares</th><th class="r">Avg</th><th class="r">Mark</th><th class="r">Value</th><th class="r">P&amp;L</th></tr></thead><tbody>${rows}</tbody></table></div></div>
    <div class="card"><div class="ch"><h3>Perp positions</h3></div>${skelRows(3)}</div></div>
    <div class="side-sticky"><div class="card"><div class="ch"><h3>Capital allocation</h3></div>${skelRows(3)}</div><div class="card"><div class="ch"><h3>Robinhood Chain account</h3></div>${skelRows(4)}</div></div></div>
  </div>`;
}

export default async function render(root, { query, isCurrent }) {
  const qAddr = isAddr(query.address) ? query.address.toLowerCase() : null;
  const badQuery = query.address && !qAddr;
  let shown = null; // address currently rendered
  let stopPoll = null;
  let offs = [];

  function teardown() {
    stopPoll?.();
    stopPoll = null;
    offs.forEach((f) => f());
    offs = [];
  }

  function mount() {
    const addr = qAddr || me();
    if (addr === shown && root.querySelector('.pf')) return;
    teardown();
    shown = addr;
    if (!addr) return gate();
    mountAddress(addr);
  }

  function gate() {
    connectGate(root, { title: 'Portfolio', text: 'Connect your wallet to view your Robinhood Chain balance, outcome positions and perp exposure.', preview: previewHTML() });
    const card = $('.gcard', root);
    if (!card) return;
    const f = document.createElement('form');
    f.className = 'pf-view';
    f.innerHTML = `<span class="pf-or">or view any address read-only</span><div class="row" style="gap:6px;width:100%"><input class="input mono" name="a" placeholder="0x…" autocomplete="off" spellcheck="false" aria-label="Address to view"><button class="btn" type="submit">${icon('eye')}</button></div>${badQuery ? '<span class="sub down">That address is not a valid 0x address.</span>' : ''}`;
    card.appendChild(f);
    offs.push(on(root, 'submit', '.pf-view', (e, form) => {
      e.preventDefault();
      const v = form.a.value.trim();
      if (!isAddr(v)) { toast('Enter a 0x address with 40 hex characters', 'err'); return; }
      navigate(`/portfolio?address=${v.toLowerCase()}`);
    }));
  }

  function mountAddress(addr) {
    const mine = me() && me() === addr;
    const readOnly = !mine;
    let data = null;
    let err = '';
    let tab = 'all';
    let filter = 'all';
    let showAll = false;

    root.innerHTML = `<div class="page pc-page pf">
      ${pageHead({
        icon: 'portfolio',
        title: 'Portfolio',
        tabs: `<span id="pfTabs">${seg([['all', 'Overview'], ['outcomes', 'Positions', '—'], ['perps', 'Perps', '—']], tab)}</span>`,
        actions: `${readOnly ? `<span class="tag v">${icon('eye')} Read-only</span>` : '<span class="tag acc">Your wallet</span>'}<button class="icon-btn" type="button" data-act="refresh" aria-label="Refresh">${icon('refresh')}</button>`,
        below: `<div class="pc-below">
          <button class="pc-chip" type="button" data-copy="${esc(addr)}" title="Copy address">${icon('wallet')}<span class="priv">${esc(shortAddr(addr, 6))}</span>${icon('copy')}</button>
          <a class="pc-chip" href="${CHAIN.explorer}/address/${esc(addr)}" target="_blank" rel="noopener">${icon('link')}Blockscout${icon('ext')}</a>
          <span class="pc-chip" id="pfUpd"><span class="dot"></span>Loading…</span>
          <span class="sp"></span>
          <form class="pf-go" autocomplete="off"><input class="input mono" name="a" placeholder="View another 0x address" spellcheck="false" aria-label="View another address"><button class="btn sm" type="submit">${icon('arrowR')}</button></form>
        </div>`,
        stats: statsHTML(),
      })}
      <div class="main-side">
        <div class="stack" id="pfMain">${skelRows(6)}</div>
        <div class="side-sticky" id="pfSide"></div>
      </div>
    </div>`;

    function totals() {
      if (!data) return null;
      const w = data.wallet && !data.wallet.error ? data.wallet : null;
      const ethUsd = Number(data.ethUsd) || 0;
      const walletUsd = w ? w.balanceEth * ethUsd : 0;
      const pos = data.positions;
      const outVal = pos.reduce((s, p) => s + (p.value || 0), 0);
      const outPnl = pos.reduce((s, p) => s + (p.cashPnl || 0), 0);
      const perps = data.perps?.positions || [];
      const perpVal = Number(data.perps?.accountValue) || 0;
      const perpPnl = perps.reduce((s, p) => s + (p.upnl || 0), 0);
      return { w, ethUsd, walletUsd, pos, outVal, outPnl, perps, perpVal, perpPnl, total: walletUsd + outVal + perpVal, upnl: outPnl + perpPnl };
    }

    function statsHTML() {
      const t = totals();
      if (!t) return stat('Total tracked value', '—', 'Loading…') + stat('Robinhood Chain', '—', '') + stat('Outcome positions', '—', '') + stat('Perp account', '—', '');
      return stat('Total tracked value', `<span class="priv">${usdFull(t.total)}</span>`, `<span class="${chgClass(t.upnl)} priv">${signed(t.upnl, usdFull)}</span> unrealized P&amp;L`, { dot: true })
        + stat('Robinhood Chain', t.w ? `<span class="priv">${t.w.balanceEth.toFixed(t.w.balanceEth >= 1 ? 3 : 5)} ETH</span>` : '<span class="down">RPC error</span>', t.w ? `<span class="priv">${usdFull(t.walletUsd)}</span> · ${num(t.w.txCount)} tx` : esc(data.wallet?.error || ''))
        + stat('Outcome positions', `<span class="priv">${usd(t.outVal)}</span>`, `${plural(t.pos.length, 'position')} · <span class="${chgClass(t.outPnl)} priv">${signed(t.outPnl)}</span>`)
        + stat('Perp account', `<span class="priv">${usd(t.perpVal)}</span>`, `${plural(t.perps.length, 'position')} · <span class="priv">${usd(data.perps?.notional || 0)}</span> notional`);
    }

    /* ---------- outcome positions ---------- */
    function filtered() {
      const pos = data.positions;
      if (filter === 'win') return pos.filter((p) => p.cashPnl > 0);
      if (filter === 'lose') return pos.filter((p) => p.cashPnl < 0);
      if (filter === 'redeem') return pos.filter((p) => p.redeemable);
      return pos;
    }
    function outcomesCard(limit) {
      const pos = data.positions;
      const list = filtered();
      const counts = { all: pos.length, win: pos.filter((p) => p.cashPnl > 0).length, lose: pos.filter((p) => p.cashPnl < 0).length, redeem: pos.filter((p) => p.redeemable).length };
      const max = showAll || !limit ? list.length : limit;
      const body = !pos.length
        ? empty(`No open outcome positions for this address on Polymarket.${readOnly ? '' : ' Browse live books to find a position worth taking.'}<div class="mt12"><a class="btn sm" href="/markets">${icon('markets')} Browse markets</a></div>`, 'markets')
        : !list.length ? empty('No positions match this filter.')
          : `<div class="tbl-wrap"><table class="tbl pf-tbl">
          <thead><tr><th>Market</th><th class="r">Shares</th><th class="r">Avg</th><th class="r">Mark</th><th class="r">Value</th><th class="r">P&amp;L</th></tr></thead>
          <tbody>${list.slice(0, max).map((p) => {
            const pctPnl = Number.isFinite(p.percentPnl) ? p.percentPnl : (p.size * p.avgPrice ? (p.cashPnl / (p.size * p.avgPrice)) * 100 : null);
            const href = p.eventSlug ? `https://polymarket.com/event/${encodeURIComponent(p.eventSlug)}` : null;
            return `<tr>
              <td><div class="row pf-mkt">${mimg(p.icon, 'sm')}<div class="col" style="gap:3px;min-width:0">${href ? `<a class="ellipsis" href="${esc(href)}" target="_blank" rel="noopener">${esc(p.title)}</a>` : `<span class="ellipsis">${esc(p.title)}</span>`}<span class="row gap4"><span class="tag ${/^no$/i.test(p.outcome) ? 'no' : /^yes$/i.test(p.outcome) ? 'acc' : ''}">${esc(p.outcome || '—')}</span>${p.redeemable ? '<span class="tag warn">Redeemable</span>' : ''}${p.endDate ? `<span class="sub mono" title="Market end date (UTC)">ends ${esc(String(p.endDate).slice(0, 10))} UTC</span>` : ''}</span></div></div></td>
              <td class="r m priv">${p.size > 0 ? compact(p.size, 1) : '<span class="dim">—</span>'}</td>
              <td class="r m">${cents(p.avgPrice)}</td>
              <td class="r m">${p.size > 0 || p.curPrice > 0 ? cents(p.curPrice) : '<span class="dim">—</span>'}</td>
              <td class="r m priv">${usdFull(p.value)}</td>
              <td class="r m ${chgClass(p.cashPnl || pctPnl)}"><span class="priv">${p.size > 0 || p.cashPnl ? signed(p.cashPnl) : '<span class="dim">—</span>'}</span><div class="sub ${chgClass(pctPnl)}">${Number.isFinite(pctPnl) ? `${pctPnl > 0 ? '+' : ''}${pctPnl.toFixed(1)}%` : ''}</div></td>
            </tr>`;
          }).join('')}</tbody></table></div>`;
      return `<div class="card">
        <div class="ch"><span class="ic">${icon('markets')}</span><div class="grow"><h3>Outcome positions</h3><div class="hint">Polymarket public positions for this address · sorted by value</div></div>
          <span id="pfFilter" class="hide-s">${seg([['all', 'All', counts.all], ['win', 'Winning', counts.win], ['lose', 'Losing', counts.lose], ['redeem', 'Redeemable', counts.redeem]], filter, 'data-filter')}</span></div>
        ${body}
        ${pos.length && list.length > max ? `<div class="cf"><span class="sub">Showing ${num(max)} of ${num(list.length)}</span><span class="sp"></span><button class="btn sm" type="button" data-act="all">Show all ${icon('chev')}</button></div>` : ''}
      </div>`;
    }

    /* ---------- perps ---------- */
    function perpsCard() {
      const ps = data.perps?.positions || [];
      const body = !data.perps
        ? empty('Perp account data is unavailable right now.', 'alert')
        : !ps.length ? empty('No open Hyperliquid perp positions for this address.', 'activity')
          : `<div class="tbl-wrap"><table class="tbl pf-tbl">
        <thead><tr><th>Coin</th><th class="r">Size</th><th class="r">Entry</th><th class="r">Mark</th><th class="r">Liq.</th><th style="min-width:150px">Distance to liq.</th><th class="r">uPnL</th></tr></thead>
        <tbody>${ps.map((p) => {
          const d = Number(p.distance);
          const left = Number.isFinite(d) ? Math.max(2, Math.min(98, (d / 0.25) * 100)) : 98;
          return `<tr>
            <td><div class="col" style="gap:3px"><b class="mono">${esc(p.coin)}</b><span class="row gap4"><span class="tag ${p.side === 'LONG' ? 'acc' : 'no'}">${esc(p.side)}</span><span class="sub mono">${num(p.leverage)}x ${esc(p.marginType || '')}</span></span></div></td>
            <td class="r m priv">${compact(p.size, 2)}<div class="sub">${usd(p.notional)}</div></td>
            <td class="r m">${px(p.entry)}</td>
            <td class="r m">${px(p.mark)}</td>
            <td class="r m ${p.tier === 'critical' ? 'down' : p.tier === 'risk' ? 'warn' : ''}">${p.liq ? px(p.liq) : '—'}</td>
            <td>${Number.isFinite(d) && p.liq ? `<div class="prox"><i style="left:${left.toFixed(1)}%"></i></div><div class="sub mono mt8 tier-${esc(p.tier || 'safe')}">${(d * 100).toFixed(2)}% away · ${esc(p.tier || 'safe')}</div>` : '<span class="sub">No liquidation price</span>'}</td>
            <td class="r m ${chgClass(p.upnl)}"><span class="priv">${signed(p.upnl)}</span><div class="sub ${chgClass(p.roe)}">${Number.isFinite(p.roe) ? `${p.roe > 0 ? '+' : ''}${p.roe.toFixed(1)}% ROE` : ''}</div></td>
          </tr>`;
        }).join('')}</tbody></table></div>`;
      return `<div class="card">
        <div class="ch"><span class="ic">${icon('activity')}</span><div class="grow"><h3>Perp positions</h3><div class="hint">Hyperliquid public account state · liquidation distance from mark</div></div>${ps.length ? `<a class="btn sm" href="/hedge?address=${esc(addr)}">${icon('shield')} Hedge</a>` : ''}</div>
        ${body}
      </div>`;
    }

    /* ---------- sidebar ---------- */
    function sideHTML() {
      const t = totals();
      if (!t) return `<div class="card">${skelRows(5)}</div>`;
      const parts = [
        ['Robinhood Chain ETH', t.walletUsd, 'var(--accent)', t.w ? `${t.w.balanceEth.toFixed(4)} ETH` : 'RPC error'],
        ['Outcome positions', t.outVal, 'var(--violet)', plural(t.pos.length, 'position')],
        ['Perp account', t.perpVal, 'var(--muted)', plural(t.perps.length, 'position')],
      ];
      const sum = parts.reduce((s, p) => s + Math.max(0, p[1]), 0);
      const w = t.w;
      const perp = data.perps;
      return `<div class="card">
        <div class="ch"><span class="ic">${icon('layers')}</span><h3 class="grow">Capital allocation</h3><span class="val priv" style="font-size:15px">${usd(t.total)}</span></div>
        <div class="cb col gap12">
          ${sum > 0 ? `<div class="bar split thick">${parts.filter((p) => p[1] > 0).map((p) => `<i style="width:${((p[1] / sum) * 100).toFixed(2)}%;background:${p[2]}"></i>`).join('')}</div>` : '<div class="bar thick"></div>'}
          ${parts.map((p) => `<div class="pf-alloc"><span class="pf-sw" style="background:${p[2]}"></span><div class="grow"><div>${esc(p[0])}</div><div class="sub priv">${esc(p[3])}</div></div><div class="right"><div class="mono priv">${usdFull(p[1])}</div><div class="sub mono">${sum > 0 ? pct(Math.max(0, p[1]) / sum) : '0%'}</div></div></div>`).join('')}
          ${sum === 0 ? '<p class="sub" style="margin:0">Nothing tracked yet for this address across Robinhood Chain, outcome books and perps.</p>' : ''}
        </div>
      </div>
      <div class="card">
        <div class="ch"><span class="ic">${icon('blocks')}</span><div class="grow"><h3>Robinhood Chain account</h3><div class="hint">Read live from the chain RPC</div></div>${w ? `<span class="tag ${w.isContract ? 'v' : ''}">${w.isContract ? 'Contract' : 'EOA'}</span>` : ''}</div>
        <div class="cb">
          ${w ? `<div class="kv"><span>Address</span><span class="priv">${esc(shortAddr(addr, 6))}</span></div>
          <div class="kv"><span>Balance</span><span class="priv">${w.balanceEth.toFixed(6)} ETH</span></div>
          <div class="kv"><span>USD value</span><span class="priv">${usdFull(t.walletUsd)}</span></div>
          <div class="kv"><span>ETH mark</span><span>${t.ethUsd ? usdFull(t.ethUsd) : '—'}</span></div>
          <div class="kv"><span>Transactions sent</span><span>${num(w.txCount)}</span></div>
          <div class="kv"><span>Read at block</span><span>#${num(w.block)}</span></div>` : `<div class="notice warn">${icon('alert')}<div>Robinhood Chain RPC did not answer: ${esc(data.wallet?.error || 'unknown error')}</div></div>`}
        </div>
        <div class="cf"><a class="btn sm" href="${CHAIN.explorer}/address/${esc(addr)}" target="_blank" rel="noopener">Explorer ${icon('ext')}</a><a class="btn sm" href="/precompiles?q=${encodeURIComponent(`balance of ${addr}`)}">${icon('cpu')} Chain Studio</a></div>
      </div>
      ${perp && perp.positions?.length ? `<div class="card">
        <div class="ch"><span class="ic">${icon('scale')}</span><h3>Perp margin</h3></div>
        <div class="cb">
          <div class="kv"><span>Account value</span><span class="priv">${usdFull(perp.accountValue)}</span></div>
          <div class="kv"><span>Margin used</span><span class="priv">${usdFull(perp.marginUsed)}</span></div>
          <div class="kv"><span>Withdrawable</span><span class="priv">${usdFull(perp.withdrawable)}</span></div>
          <div class="kv"><span>Notional</span><span class="priv">${usdFull(perp.notional)}</span></div>
          <div class="kv"><span>Effective leverage</span><span>${perp.accountValue > 0 ? `${(perp.notional / perp.accountValue).toFixed(2)}x` : '—'}</span></div>
        </div>
      </div>` : ''}
      <div class="card"><div class="cb col gap12"><div class="row">${icon('ghost')}<b style="font-weight:500">Ghost mode</b><span class="sp"></span><span class="tag ${state.ghost ? 'v' : ''}" id="pfGhost">${state.ghost ? 'On' : 'Off'}</span></div><p class="sub" style="margin:0">Use the eye toggle in the header to blur balances and addresses on screen. Hover a blurred value to peek.</p><p class="sub" style="margin:0">Outcome positions: Polymarket public data API. Perps: Hyperliquid public API. Balances: Robinhood Chain RPC.</p></div></div>`;
    }

    function paint() {
      const main = $('#pfMain', root);
      if (!main) return;
      const sg = $('.statgrid', root);
      if (sg) sg.innerHTML = statsHTML();
      const upd = $('#pfUpd', root);
      if (upd) upd.innerHTML = data ? `<span class="dot"></span>Updated <b>${ago(data.at)}</b>` : err ? `<span class="dot off"></span><span class="down">${esc(err)}</span>` : '<span class="dot"></span>Loading…';
      if (!data) {
        main.innerHTML = err ? `<div class="card">${empty(`Could not load this portfolio: ${esc(err)}`, 'alert')}</div>` : `<div class="card">${skelRows(6)}</div>`;
        $('#pfSide', root).innerHTML = `<div class="card">${skelRows(5)}</div>`;
        return;
      }
      const pc = $('#pfTabs [data-tab="outcomes"] .ct', root);
      if (pc) pc.textContent = String(data.positions.length);
      const pp = $('#pfTabs [data-tab="perps"] .ct', root);
      if (pp) pp.textContent = String(data.perps?.positions?.length || 0);
      main.innerHTML = tab === 'outcomes' ? outcomesCard(0) : tab === 'perps' ? perpsCard() : `${outcomesCard(10)}${perpsCard()}`;
      $('#pfSide', root).innerHTML = sideHTML();
    }

    async function load() {
      try {
        const r = await api(`portfolio/${addr}`);
        if (!isCurrent() || shown !== addr) return;
        r.positions = (r.outcomes || []).map(normPos).sort((a, b) => b.value - a.value);
        data = r;
        err = '';
      } catch (e) {
        if (!isCurrent() || shown !== addr) return;
        err = e.message;
      }
      paint();
    }

    paint();
    stopPoll = every(15000, load);
    offs.push(
      on(root, 'click', '#pfTabs [data-tab]', (e, b) => { tab = b.dataset.tab; setSeg($('#pfTabs', root), 'data-tab', tab); showAll = false; paint(); }),
      on(root, 'click', '[data-filter]', (e, b) => { filter = b.dataset.filter; showAll = false; paint(); }),
      on(root, 'click', '[data-act="all"]', () => { showAll = true; paint(); }),
      on(root, 'click', '[data-act="refresh"]', async (e, b) => { b.classList.add('loading'); await load(); b.classList.remove('loading'); }),
      on(root, 'click', '[data-copy]', async (e, b) => { await copyText(b.dataset.copy); toast('Address copied'); }),
      on(root, 'submit', '.pf-go', (e, form) => {
        e.preventDefault();
        const v = form.a.value.trim();
        if (!isAddr(v)) { toast('Enter a 0x address with 40 hex characters', 'err'); return; }
        navigate(`/portfolio?address=${v.toLowerCase()}`);
      }),
    );
  }

  mount();
  const unsubs = [
    sub('wallet', () => { if (!qAddr) mount(); }),
    sub('session', () => { if (!qAddr) mount(); }),
    sub('ghost', (g) => { const t = $('#pfGhost', root); if (t) { t.className = `tag ${g ? 'v' : ''}`; t.textContent = g ? 'On' : 'Off'; } }),
  ];

  return () => {
    teardown();
    unsubs.forEach((f) => f());
  };
}
