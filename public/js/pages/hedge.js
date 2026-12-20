// Perp Hedger: load any Hyperliquid position, then compare the outcome-market rails that pay out near its liquidation cliff.
import { $, esc, every, on, debounce } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { api, state, sub, me } from '../core/store.js';
import { pageHead, stat, seg, setSeg, empty, skelRows, skel } from '../core/ui.js';
import { usd, px, pct, mult, num, shortAddr, chg, chgClass, cents, left, dateUTC, clamp } from '../core/format.js';
import { areaChart } from '../core/chart.js';
import { setQuery } from '../core/router.js';
import { toast, toastErr } from '../core/overlay.js';
import { openConnect } from '../core/wallet.js';
import { toggleLeg, inSlip } from '../core/slip.js';

export const title = 'Perp Hedger';

const EXPLORER = 'https://app.hyperliquid.xyz/explorer/address/';
const VENUE = 'https://polymarket.com/event/';
const RAIL_COINS = ['BTC', 'ETH', 'SOL', 'XRP'];
const RANGES = [['1h|48', '48h'], ['15m|12', '12h'], ['4h|168', '7d']];
const KIND = {
  touch: { short: 'Touch', label: 'Touch shield', ic: 'target' },
  strike: { short: 'Strike', label: 'Settlement strike', ic: 'scale' },
  range: { short: 'Range', label: 'Range tail corridor', ic: 'range' },
};
const isAddr = (a) => /^0x[0-9a-fA-F]{40}$/.test(String(a || '').trim());
const signedUsd = (v) => (Number.isFinite(v) ? `${v > 0 ? '+' : ''}${usd(v)}` : '—');
const pnlCls = (v) => (v > 0 ? 'up' : v < 0 ? 'down' : 'muted');
const tierOf = (d) => (d == null ? 'safe' : d <= 0.05 ? 'critical' : d <= 0.12 ? 'risk' : 'safe');
const tierTag = (t) => (t === 'critical' ? '<span class="tag no">Critical</span>' : t === 'risk' ? '<span class="tag warn">At risk</span>' : '<span class="tag">Safe</span>');
// Square-root slider: fine control for small budgets, still reaches the full margin.
const toSlider = (b, max) => Math.round(Math.sqrt(clamp((b - 10) / (max - 10), 0, 1)) * 1000);
const fromSlider = (v, max) => { const b = 10 + (max - 10) * (v / 1000) ** 2; return b < 200 ? Math.round(b) : Math.round(b / 10) * 10; };
const railDesc = (r, coin) => {
  const end = r.endDate ? dateUTC(r.endDate) : 'expiry';
  if (r.kind === 'touch') return `Pays $1 a share if ${coin} trades through ${r.trigger.replace(/^\S+\s/, '')} before ${end}.`;
  if (r.kind === 'strike') return `Pays $1 a share if ${coin} settles ${r.trigger.replace(/^\S+\s/, '')} at ${end}.`;
  return `Buys ${r.label} beyond the cliff; one of them pays $1 a share if ${coin} settles ${r.trigger.replace(/^\S+\s/, '')} at ${end}.`;
};

export default async function render(root, { query, isCurrent }) {
  const st = {
    address: isAddr(query.address) ? String(query.address).toLowerCase() : null,
    coin: query.coin ? String(query.coin).toUpperCase().slice(0, 12) : null,
    budget: clamp(Number(query.budget) || 500, 1, 1e6),
    tab: 'whales',
    example: false,
    data: null, // /hedge response
    acct: null, // /perps/xray response
    whales: [],
    railIdx: 0,
    range: '1h|48',
    candles: [],
    candlesKey: '',
    err: '',
    loading: false,
  };
  if (!st.address && me()) { st.address = me().toLowerCase(); st.tab = 'wallet'; }

  root.innerHTML = `<div class="page bpage hedge">
    ${pageHead({
      icon: 'shield',
      title: 'Perp Hedger',
      tabs: seg([['whales', 'Live whales'], ['wallet', 'My wallet']], st.tab, 'data-tab'),
      actions: `<button class="icon-btn" type="button" data-refresh aria-label="Refresh">${icon('refresh')}</button>`,
      below: `<div class="hdg-bar">
          <form class="search hdg-scan" id="hdgScan" autocomplete="off">${icon('search')}<input class="input mono" name="a" placeholder="Paste any Hyperliquid 0x address" aria-label="Hyperliquid address" spellcheck="false" value="${esc(st.address || '')}"><button class="btn xs acc" type="submit">Scan</button></form>
          <div class="row gap4 hdg-target" id="hdgTarget"></div>
        </div>`,
      stats: [
        stat('Position notional', '—', '—', { id: 'hgNot', dot: true }),
        stat('Liq cliff distance', '—', '—', { id: 'hgDist' }),
        stat('Optimal hedge rail', '—', '—', { id: 'hgRail' }),
        stat('Cliff payoff offset', '—', '—', { id: 'hgRec' }),
      ].join(''),
    })}
    <div class="main-side">
      <div class="stack">
        <div class="card" id="hdgPick"></div>
        <div class="card" id="hdgPos">${skelRows(4)}</div>
        <div class="card" id="hdgRails">${skelRows(3, 60)}</div>
      </div>
      <div class="side-sticky">
        <div class="card" id="hdgTicket">${skelRows(6)}</div>
        <div class="card pad hdg-how">
          <div class="lbl" style="margin-bottom:8px">How a rail hedges a perp</div>
          <p class="sub" style="margin:0 0 6px">A long loses everything at its liquidation price. A rail is an outcome share that pays $1 when price reaches that zone, so a small budget turns into a payout exactly when the margin is wiped.</p>
          <p class="sub" style="margin:0">Recovery = rail payout ÷ margin at risk. Rails are live outcome books (Polymarket public order books); perp positions come from the Hyperliquid public API.</p>
        </div>
      </div>
    </div>
  </div>`;

  const els = {
    pick: $('#hdgPick', root),
    pos: $('#hdgPos', root),
    rails: $('#hdgRails', root),
    ticket: $('#hdgTicket', root),
    target: $('#hdgTarget', root),
  };
  const setStat = (id, val, sub) => {
    const c = $(`#${id}`, root);
    if (!c) return;
    c.querySelector('.val').innerHTML = val;
    c.querySelector('.sub').innerHTML = sub;
  };
  const rail = () => st.data?.rails?.[st.railIdx] || null;
  const pos = () => st.data?.position || null;

  /* ---------------------------------------------------------- picker (whales / my wallet) */
  const paintPick = () => {
    if (st.tab === 'wallet') {
      const a = me();
      if (!a) {
        els.pick.innerHTML = `<div class="ch"><span class="ic">${icon('wallet')}</span><div class="grow"><h3>My wallet</h3><div class="hint">Hedge your own Hyperliquid positions</div></div></div>
          <div class="empty">${icon('wallet')}<div>Connect the wallet you trade perps with. Hyperliquid accounts use the same 0x address, so its open positions load here.</div><button class="btn white" type="button" data-connect>${icon('wallet')}Connect Wallet</button></div>`;
        return;
      }
      const mine = st.acct && st.acct.address === a.toLowerCase() ? st.acct.positions || [] : null;
      els.pick.innerHTML = `<div class="ch"><span class="ic">${icon('wallet')}</span><div class="grow"><h3>My wallet</h3><div class="hint mono priv">${esc(shortAddr(a, 6))}</div></div>${st.address !== a.toLowerCase() ? `<button class="btn sm acc" type="button" data-load="${esc(a.toLowerCase())}|">Load my positions</button>` : ''}</div>
        ${mine === null ? (st.address === a.toLowerCase() ? skelRows(2) : `<div class="empty" style="padding:22px">${icon('info')}<div>Load your address to list its open perp positions.</div></div>`)
          : mine.length ? `<div class="hdg-list">${mine.map((p) => pickRow(p)).join('')}</div>`
            : `<div class="empty">${icon('info')}<div>This wallet has no open perp positions on Hyperliquid. Pick a live whale position to see how rails work.</div><button class="btn sm" type="button" data-tab="whales">Browse live whales</button></div>`}`;
      return;
    }
    const list = st.whales || [];
    els.pick.innerHTML = `<div class="ch"><span class="ic">${icon('crosshair')}</span><div class="grow"><h3>Endangered whales <span class="lbl" style="margin-left:6px">Hyperliquid mainnet</span></h3><div class="hint">Pick any live position to load its cliff X-ray, or open the <a href="/hunt" class="hdg-link">Whale Hunt radar ${icon('arrowR')}</a></div></div></div>
      ${list.length ? `<div class="hdg-head"><span>Whale</span><span>Position</span><span class="r">Notional</span><span class="r">Liq cliff</span><span class="r">Proximity · 24h</span><span></span></div><div class="hdg-list">${list.map((p) => pickRow(p, true)).join('')}</div>`
        : empty(st.whales === null ? 'Could not load the whale tape.' : 'Scanning tracked whales…', 'crosshair')}`;
  };
  const pickRow = (p, whale = false) => {
    const onNow = st.address === p.address && pos()?.coin === p.coin;
    const ok = RAIL_COINS.includes(p.coin);
    return `<div class="hdg-row${onNow ? ' sel' : ''}">
      <a class="mono priv hdg-addr" href="${EXPLORER}${esc(p.address)}" target="_blank" rel="noopener">${esc(shortAddr(p.address))}${icon('ext')}</a>
      <div class="hdg-pp"><span class="row gap4"><b class="mono">${esc(p.coin)}</b><span class="mono ${p.side === 'LONG' ? 'up' : 'down'}" style="font-size:12px">${esc(p.side)} ${esc(num(p.leverage))}x</span></span><span class="sub mono ${pnlCls(p.upnl)}">uPnL ${signedUsd(p.upnl)}</span></div>
      <div class="r hdg-pn"><span class="mono">${usd(p.notional)}</span><span class="sub mono">Margin ${usd(p.margin)}</span></div>
      <div class="r hdg-pl"><span class="mono down">${p.liq ? `$${px(p.liq)}` : '—'}</span><span class="sub mono">${p.distance != null ? `${pct(p.distance, 1)} away` : 'no cliff'}</span></div>
      <div class="r hdg-pt">${tierTag(p.tier || tierOf(p.distance))}<span class="mono sub">${p.touch24 != null ? pct(p.touch24, 1) : ''}</span></div>
      <div class="r"><button class="btn xs ${onNow ? 'acc' : ''}" type="button" data-load="${esc(p.address)}|${esc(p.coin)}" ${ok ? '' : 'title="No outcome rails list this coin yet"'}>${icon(onNow ? 'check' : 'shield')}${onNow ? 'Loaded' : whale ? 'Hedge' : 'Load'}</button></div>
    </div>`;
  };

  /* ---------------------------------------------------------- target pill + stats */
  const paintTarget = () => {
    const p = pos();
    els.target.innerHTML = st.address
      ? `<span class="hdg-pill ${st.example ? 'v' : ''}"><span class="dot ${st.example ? 'v' : ''}"></span><span class="lbl">${st.example ? 'Example whale' : st.address === me()?.toLowerCase() ? 'My wallet' : 'Target'}</span><span class="mono priv">${esc(shortAddr(st.address))}</span></span>
         <a class="btn xs" href="${EXPLORER}${esc(st.address)}" target="_blank" rel="noopener">Explorer ${icon('ext')}</a>
         ${p ? `<a class="btn xs" href="/hunt?focus=${esc(st.address)}">${icon('crosshair')}Hunt X-ray</a>` : ''}`
      : '';
  };
  const paintStats = () => {
    const p = pos();
    const r = st.data?.rails?.find((x) => x.optimal);
    if (!p) {
      ['hgNot', 'hgDist', 'hgRail', 'hgRec'].forEach((id) => setStat(id, '—', st.address ? 'No open position' : 'Load an address'));
      return;
    }
    const tier = tierOf(p.distance);
    setStat('hgNot', usd(p.notional), `${esc(p.coin)} ${esc(p.side)} ${esc(num(p.leverage))}x`);
    setStat('hgDist', `<span class="tier-${tier}">${p.distance != null ? `${p.side === 'LONG' ? '−' : '+'}${pct(p.distance, 2)}` : '—'}</span>`, p.liq ? `Cliff $${px(p.liq)} · ${tier === 'critical' ? 'Critical' : tier === 'risk' ? 'At risk' : 'Safe'}` : 'No liquidation price');
    if (r) {
      const payout = st.budget / r.price;
      setStat('hgRail', `${mult(r.multiplier)} · ${esc(KIND[r.kind]?.short || r.kind)}`, esc(r.event));
      setStat('hgRec', `${p.margin ? pct(payout / p.margin, payout / p.margin < 0.1 ? 1 : 0) : '—'} <span class="dim" style="font-size:13px">recovery</span>`, `Max ${usd(payout)} payout on ${usd(st.budget)}`);
    } else {
      setStat('hgRail', '—', st.data?.supported === false ? `No rails list ${esc(p.coin)} yet` : 'No open rail');
      setStat('hgRec', '—', '—');
    }
  };

  /* ---------------------------------------------------------- position x-ray */
  const paintPos = () => {
    const p = pos();
    if (!st.address) { els.pos.innerHTML = empty('Paste a Hyperliquid address or pick a live whale to load its position.', 'shield'); return; }
    if (!p) {
      els.pos.innerHTML = st.loading && !st.data ? skelRows(4) : `<div class="ch"><span class="ic">${icon('shield')}</span><h3 class="grow">Position X-ray</h3></div>${empty(st.err ? `Could not read this account: ${esc(st.err)}` : `No open perp position${st.coin ? ` in ${esc(st.coin)}` : ''} on <span class="mono priv">${esc(shortAddr(st.address))}</span>.`, 'info')}`;
      return;
    }
    const live = state.live?.perps?.[p.coin];
    const mark = live?.px || p.mark;
    const tier = tierOf(p.distance);
    const others = (st.acct?.address === st.address ? st.acct.positions : []) || [];
    els.pos.innerHTML = `
      <div class="ch"><span class="ic">${icon('shield')}</span><div class="grow"><h3>Combined perp + shield X-ray</h3><div class="hint">${esc(p.coin)} ${esc(p.side)} ${esc(num(p.leverage))}x · compare the hedge rails below</div></div>${tierTag(tier)}</div>
      <div class="cb col gap12">
        ${others.length > 1 ? `<div class="row wrap gap4 hdg-coins"><span class="lbl" style="margin-right:4px">Account positions</span>${others.map((q) => `<button type="button" class="btn xs ${q.coin === p.coin ? 'acc' : ''}" data-coinsel="${esc(q.coin)}">${esc(q.coin)} <span class="mono ${q.side === 'LONG' ? 'up' : 'down'}">${q.side === 'LONG' ? 'L' : 'S'}</span></button>`).join('')}</div>` : ''}
        <div class="hdg-sr">
          <div class="box"><span class="lbl">Asset / side / lev</span><span class="val">${esc(p.coin)} <span class="${p.side === 'LONG' ? 'up' : 'down'}">${esc(p.side)} ${esc(num(p.leverage))}x</span></span><span class="sub mono">${esc(num(p.size, p.size < 10 ? 4 : 2))} ${esc(p.coin)} · ${esc(p.marginType || 'cross')}</span></div>
          <div class="box"><span class="lbl">Mark vs entry</span><span class="val" id="hdgMark">$${px(mark)}</span><span class="sub mono">Entry $${px(p.entry)} · ${usd(p.notional)}</span></div>
          <div class="box"><span class="lbl">Liquidation cliff</span><span class="val tier-${tier}">${p.liq ? `$${px(p.liq)}` : '—'}</span><span class="sub mono">${p.distance != null ? `${p.side === 'LONG' ? '−' : '+'}${pct(p.distance, 2)} from mark` : 'No liquidation price'}</span></div>
          <div class="box"><span class="lbl">Unrealized PnL</span><span class="val ${pnlCls(p.upnl)}">${signedUsd(p.upnl)}</span><span class="sub mono">ROE ${chg(p.roe)} · Margin ${usd(p.margin)}</span></div>
        </div>
        <div class="box hdg-chartbox">
          <div class="row wrap"><span class="lbl">${esc(p.coin)} perp mark</span><span class="mono sub">$${px(mark)} <span class="${chgClass(live?.ch)}">${chg(live?.ch, 2)}</span></span><span class="sp"></span>${seg(RANGES, st.range, 'data-range')}</div>
          <div class="hdg-chart mt12" id="hdgChart">${skel(240)}</div>
          <div class="row wrap hdg-legend mono"><span><i style="background:var(--violet)"></i>Entry $${px(p.entry)}</span><span><i style="background:var(--no)"></i>Liquidation $${p.liq ? px(p.liq) : '—'}</span>${rail() ? `<span><i style="background:var(--warn)"></i>Rail trigger $${px(rail().level)}${p.liq && Math.abs(rail().level - p.liq) / mark <= 0.0015 ? ' (at the cliff)' : ''}</span>` : ''}<span class="sp"></span><span class="dim" id="hdgOff"></span></div>
        </div>
      </div>`;
    drawChart();
  };

  const drawChart = () => {
    const el = $('#hdgChart', root);
    const p = pos();
    if (!el || !p) return;
    if (!st.candles.length) { el.innerHTML = st.candlesKey ? empty('No candles for this coin right now.', 'activity') : skel(240); return; }
    const pts = st.candles.map((c) => ({ t: c.t, v: c.c }));
    const vals = pts.map((x) => x.v);
    let lo = Math.min(...vals);
    let hi = Math.max(...vals);
    const mark = pts[pts.length - 1].v;
    const refs = [];
    const off = [];
    const want = (v, label, color) => {
      if (!Number.isFinite(v) || !v) return;
      if (Math.abs(v - mark) / mark <= 0.15) { lo = Math.min(lo, v); hi = Math.max(hi, v); refs.push({ v, label, color }); } else off.push(label);
    };
    want(p.entry, `Entry $${px(p.entry)}`, 'var(--violet)');
    want(p.liq, `Liq $${px(p.liq)}`, 'var(--no)');
    const r = rail();
    if (r && r.level && Math.abs(r.level - (p.liq || 0)) / mark > 0.0015) want(r.level, `Rail $${px(r.level)}`, 'var(--warn)');
    const pad = (hi - lo) * 0.1 || mark * 0.002;
    areaChart(el, pts, { color: p.side === 'LONG' ? 'var(--accent)' : 'var(--no)', fmt: (v) => `$${px(v)}`, tfmt: (t) => dateUTC(t), yMin: lo - pad, yMax: hi + pad, refLines: refs });
    const o = $('#hdgOff', root);
    if (o) o.textContent = off.length ? `Off chart (>15% away): ${off.join(', ')}` : 'Hyperliquid candles';
  };

  /* ---------------------------------------------------------- rails */
  const paintRails = () => {
    const p = pos();
    const d = st.data;
    if (!p) { els.rails.innerHTML = ''; els.rails.classList.add('hide'); return; }
    els.rails.classList.remove('hide');
    const rails = d?.rails || [];
    const head = `<div class="ch"><span class="ic">${icon('layers')}</span><div class="grow"><h3>Hedge rail comparison</h3><div class="hint">Live outcome markets that pay near this cliff · select a rail to size it</div></div><span class="tag">${num(rails.length)} rails</span></div>`;
    if (!rails.length) {
      els.rails.innerHTML = `${head}${empty(d?.supported === false ? `No outcome rails list ${esc(p.coin)} yet. Rails exist for ${RAIL_COINS.join(', ')}.` : `No open ${esc(p.coin)} outcome market pays between the mark and this cliff right now. Rails refresh as new books list.`, 'layers')}`;
      return;
    }
    els.rails.innerHTML = `${head}<div class="cb"><div class="hdg-rails">${rails.map((r, i) => {
      const payout = st.budget / r.price;
      const rec = p.margin ? payout / p.margin : 0;
      return `<button type="button" class="hdg-rail${i === st.railIdx ? ' sel' : ''}" data-rail="${i}">
        <span class="row"><span class="lbl">${esc(KIND[r.kind]?.label || r.kind)}</span><span class="sp"></span>${r.optimal ? '<span class="tag acc">Optimal</span>' : ''}</span>
        <b class="hdg-rn">${esc(r.event)}</b>
        <span class="sub">${r.endDate ? `${esc(left(r.endDate))} · ${esc(dateUTC(r.endDate))}` : ''}</span>
        <span class="hdg-trig mono">${esc(r.trigger)} · ${esc(r.side)} @ ${cents(r.price)}</span>
        <span class="hdg-rm"><span><b class="mono">${mult(r.multiplier)}</b><span class="lbl">Mult</span></span><span><b class="mono">${usd(payout)}</b><span class="lbl">Payout</span></span><span><b class="mono ${rec >= 0.5 ? 'up' : ''}">${pct(rec, rec < 0.1 ? 1 : 0)}</b><span class="lbl">Recovery</span></span></span>
      </button>`;
    }).join('')}</div></div>`;
  };

  /* ---------------------------------------------------------- ticket */
  const paintTicket = () => {
    const p = pos();
    const r = rail();
    if (!p || !r) {
      els.ticket.innerHTML = `<div class="ch"><span class="ic">${icon('shield')}</span><h3 class="grow">Cliff shield ticket</h3></div>${empty(p ? 'No rail is open for this position yet.' : 'Load a position to size a shield.', 'shield')}`;
      return;
    }
    const maxB = Math.max(1000, Math.ceil((p.margin || 1000) / 100) * 100);
    if (!els.ticket.querySelector('#hdgBudget') || els.ticket.dataset.k !== `${st.address}|${p.coin}|${st.railIdx}|${maxB}`) {
      els.ticket.dataset.k = `${st.address}|${p.coin}|${st.railIdx}|${maxB}`;
      const single = r.kind !== 'range';
      els.ticket.innerHTML = `
        <div class="ch"><span class="ic">${icon('shield')}</span><div class="grow"><h3>Cliff shield ticket</h3><div class="hint ellipsis">${esc(KIND[r.kind]?.label || r.kind)} · ${esc(r.event)}</div></div>${r.optimal ? '<span class="tag acc">Optimal</span>' : ''}</div>
        <div class="cb col gap12">
          <div class="field"><label>Hedge budget <small id="hdgPctN"></small></label>
            <div class="b-stake"><span class="mono dim">$</span><input id="hdgBudget" type="number" min="1" step="1" inputmode="decimal" value="${esc(st.budget)}" aria-label="Hedge budget in USDC"><span class="mono dim">USDC</span></div>
            <input class="range-input" id="hdgSlider" type="range" min="0" max="1000" step="1" value="${toSlider(st.budget, maxB)}" aria-label="Hedge budget slider" data-max="${maxB}">
            <div class="b-presets">${[0.05, 0.1, 0.25, 0.5].map((f) => `<button type="button" class="btn sm" data-bpct="${f}">${f * 100}%</button>`).join('')}</div>
            <span class="sub">Presets are a share of the ${usd(p.margin)} margin at risk.</span>
          </div>
          <div class="box">
            <div class="kv"><span>Trigger zone</span><span>${esc(r.trigger)}</span></div>
            <div class="kv"><span>Buys</span><span>${esc(r.side)} @ ${cents(r.price)}</span></div>
            <div class="kv"><span>Multiplier</span><span class="up">${mult(r.multiplier)}</span></div>
            <div class="kv"><span>Max hedge payout</span><span id="hdgPay"></span></div>
            <div class="kv"><span>Net if triggered</span><span class="up" id="hdgNet"></span></div>
            <div class="kv"><span>Liq margin offset</span><span id="hdgRecv"></span></div>
            <div class="kv"><span>Settles</span><span>${r.endDate ? `${esc(dateUTC(r.endDate))} · ${esc(left(r.endDate))}` : '—'}</span></div>
          </div>
          <p class="sub" style="margin:0">${esc(railDesc(r, p.coin))}</p>
          ${r.slug ? `<a class="btn primary block" href="${VENUE}${esc(encodeURIComponent(r.slug))}" target="_blank" rel="noopener">Open rail on source venue ${icon('ext')}</a>` : ''}
          <div class="row gap4">
            <button class="btn block ${single && inSlip(r.marketId || '') ? 'acc' : ''}" type="button" data-addslip ${single ? '' : 'disabled title="A range corridor is a basket of buckets in one event; the slip holds one leg per event"'}>${icon('plus')}Add to slip</button>
            <button class="btn block" type="button" disabled title="On-chain settlement contracts are not deployed yet">${icon('lock')}Lock shield<span class="soon">SOON</span></button>
          </div>
        </div>`;
    }
    const payout = st.budget / r.price;
    const set = (id, v) => { const n = $(`#${id}`, els.ticket); if (n) n.textContent = v; };
    set('hdgPay', usd(payout));
    set('hdgNet', `+${usd(payout - st.budget)}`);
    set('hdgRecv', p.margin ? `${pct(payout / p.margin, 1)} of ${usd(p.margin)}` : '—');
    set('hdgPctN', p.margin ? `${pct(st.budget / p.margin, 1)} of margin` : '');
    for (const b of els.ticket.querySelectorAll('[data-bpct]')) b.classList.toggle('acc', Math.round(Number(b.dataset.bpct) * p.margin) === Math.round(st.budget));
  };

  const paintAll = () => {
    paintTarget();
    paintStats();
    paintPick();
    paintPos();
    paintRails();
    paintTicket();
  };

  /* ---------------------------------------------------------- data */
  const loadCandles = async (force = false) => {
    const p = pos();
    if (!p) return;
    const key = `${p.coin}|${st.range}`;
    if (!force && key === st.candlesKey && st.candles.length) return;
    const [iv, hours] = st.range.split('|');
    try {
      const r = await api(`perps/candles/${encodeURIComponent(p.coin)}?interval=${iv}&hours=${hours}`);
      if (!isCurrent() || `${pos()?.coin}|${st.range}` !== key) return;
      st.candles = r.candles || [];
    } catch {
      if (!isCurrent()) return;
      st.candles = [];
    }
    st.candlesKey = key;
    drawChart();
  };

  let seq = 0;
  const loadHedge = async () => {
    if (!st.address) { paintAll(); return; }
    const id = ++seq;
    st.loading = true;
    const qs = new URLSearchParams({ address: st.address, budget: String(Math.round(st.budget)) });
    if (st.coin) qs.set('coin', st.coin);
    try {
      const [h, acct] = await Promise.all([api(`hedge?${qs}`, { timeout: 40000 }), api(`perps/xray/${st.address}`).catch(() => null)]);
      if (!isCurrent() || id !== seq) return;
      const prevCoin = st.data?.position?.coin;
      st.data = h;
      st.acct = acct;
      st.err = '';
      if (h.position && !st.coin) st.coin = h.position.coin;
      if (prevCoin !== h.position?.coin) st.railIdx = Math.max(0, (h.rails || []).findIndex((r) => r.optimal));
      if (st.railIdx >= (h.rails || []).length) st.railIdx = 0;
    } catch (e) {
      if (!isCurrent() || id !== seq) return;
      st.data = null;
      st.err = e.message;
    }
    st.loading = false;
    paintAll();
    loadCandles();
  };

  const loadWhales = async () => {
    try {
      const r = await api('whales?sort=cliff&limit=120');
      if (!isCurrent()) return;
      const list = (r.positions || []).filter((p) => RAIL_COINS.includes(p.coin));
      st.whales = list.slice(0, matchMedia('(max-width: 640px)').matches ? 5 : 8);
      if (!st.address && st.whales[0]) {
        st.address = st.whales[0].address;
        st.coin = st.whales[0].coin;
        st.example = true;
        loadHedge();
      }
    } catch {
      if (!isCurrent()) return;
      if (!st.whales.length) st.whales = null;
    }
    if (st.tab === 'whales') paintPick();
  };

  const loadTarget = (address, coin) => {
    st.address = address.toLowerCase();
    st.coin = coin || null;
    st.example = false;
    st.data = null;
    st.acct = null;
    st.candles = [];
    st.candlesKey = '';
    st.railIdx = 0;
    const inp = $('#hdgScan input', root);
    if (inp) inp.value = st.address;
    setQuery({ address: st.address, coin: st.coin });
    paintAll();
    loadHedge();
  };

  const syncBudget = debounce(() => setQuery({ budget: Math.round(st.budget) }), 400);
  const setBudget = (v, from) => {
    st.budget = clamp(Number(v) || 0, 0, 1e6);
    if (from !== 'input') { const i = $('#hdgBudget', root); if (i) i.value = Math.round(st.budget); }
    if (from !== 'slider') { const s = $('#hdgSlider', root); if (s) s.value = toSlider(st.budget, Number(s.dataset.max)); }
    paintTicket();
    paintStats();
    paintRails();
    syncBudget();
  };

  /* ---------------------------------------------------------- events */
  const offs = [
    on(root, 'submit', '#hdgScan', (e, f) => {
      e.preventDefault();
      const a = f.a.value.trim();
      if (!isAddr(a)) { toast('Enter a valid 0x address (42 characters)', 'err'); return; }
      loadTarget(a, null);
    }),
    on(root, 'click', '[data-load]', (e, b) => {
      const [a, c] = b.dataset.load.split('|');
      loadTarget(a, c || null);
      if (matchMedia('(max-width: 1180px)').matches) els.pos.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }),
    on(root, 'click', '[data-tab]', (e, b) => {
      st.tab = b.dataset.tab;
      setSeg(root, 'data-tab', st.tab);
      if (st.tab === 'wallet' && me() && st.address !== me().toLowerCase()) loadTarget(me(), null);
      paintPick();
    }),
    on(root, 'click', '[data-connect]', () => openConnect()),
    on(root, 'click', '[data-coinsel]', (e, b) => { st.coin = b.dataset.coinsel; setQuery({ coin: st.coin }); st.candles = []; st.candlesKey = ''; loadHedge(); }),
    on(root, 'click', '[data-range]', (e, b) => { st.range = b.dataset.range; setSeg(root, 'data-range', st.range); st.candles = []; drawChart(); loadCandles(true); }),
    on(root, 'click', '[data-rail]', (e, b) => {
      st.railIdx = Number(b.dataset.rail);
      for (const x of root.querySelectorAll('[data-rail]')) x.classList.toggle('sel', x === b);
      paintTicket();
      drawChart();
      paintPos();
    }),
    on(root, 'input', '#hdgBudget', (e, i) => setBudget(i.value, 'input')),
    on(root, 'input', '#hdgSlider', (e, i) => setBudget(fromSlider(Number(i.value), Number(i.dataset.max)), 'slider')),
    on(root, 'click', '[data-bpct]', (e, b) => { const p = pos(); if (p?.margin) setBudget(Math.max(1, Math.round(Number(b.dataset.bpct) * p.margin))); }),
    on(root, 'click', '[data-refresh]', async (e, b) => { b.classList.add('loading'); await Promise.all([loadHedge(), loadWhales()]); b.classList.remove('loading'); }),
    on(root, 'click', '[data-addslip]', async (e, b) => {
      const r = rail();
      if (!r || r.kind === 'range') return;
      b.classList.add('loading');
      try {
        let marketId = r.marketId;
        let side = r.side === 'NO' ? 1 : 0;
        if (!marketId) {
          const ev = await api(`events/${encodeURIComponent(r.eventId)}`);
          const m = (ev.markets || []).find((x) => (x.tokens || []).includes(String(r.token)));
          if (!m) throw new Error('This rail market is no longer listed');
          marketId = m.id;
          side = m.tokens.indexOf(String(r.token));
        }
        // The slip is priced server-side; make sure this market is in the live universe first.
        await api('parlay/price', { method: 'POST', body: { legs: [{ marketId, side }] } }).catch(() => { throw new Error('This rail is not in the live slip universe yet. Open it on the source venue instead.'); });
        const added = toggleLeg({ marketId, side, boardId: `e${r.eventId}`, label: `${r.trigger} · ${r.side}`, price: r.price });
        r.marketId = marketId;
        toast(added ? 'Rail added to your slip' : 'Rail removed from your slip', added ? 'ok' : 'info');
        b.classList.toggle('acc', added);
      } catch (err) { toastErr(err); }
      b.classList.remove('loading');
    }),
  ];

  const unWallet = sub('wallet', () => { if (st.tab === 'wallet') { if (me() && !st.address) loadTarget(me(), null); paintPick(); } });
  let lastPx = 0;
  const unTick = sub('tick', (l) => {
    const p = pos();
    const v = p && l?.perps?.[p.coin]?.px;
    if (v && v !== lastPx) {
      lastPx = v;
      const n = $('#hdgMark', root);
      if (n) n.textContent = `$${px(v)}`;
    }
  });

  paintAll();
  const stopHedge = every(20000, loadHedge, Boolean(st.address));
  const stopWhales = every(30000, loadWhales);
  const stopCandles = every(60000, () => loadCandles(true), false);

  return () => {
    stopHedge();
    stopWhales();
    stopCandles();
    unWallet();
    unTick();
    offs.forEach((f) => f());
  };
}
