// Range Curves: the live bucket distribution for a crypto settlement date, with corridor maths and a bucket ticket.
import { $, esc, every, on } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { api, state, sub } from '../core/store.js';
import { pageHead, stat, seg, setSeg, empty, skelRows, skel } from '../core/ui.js';
import { usd, px, pct, mult, num, cents, chg, chgClass, left, dateUTC, clamp, compact } from '../core/format.js';
import { setQuery } from '../core/router.js';
import { toast, toastErr } from '../core/overlay.js';
import { copyText } from '../core/dom.js';
import { toggleLeg, inSlip } from '../core/slip.js';

export const title = 'Range Curves';

const VENUE = 'https://polymarket.com/event/';
const STAKES = [25, 100, 250, 500];
const PRESETS = [['mode', 'Peak bin'], ['spot', 'Around spot'], ['bull', 'Bull tail'], ['bear', 'Bear tail']];
const shortDate = (d) => new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const edge = (v) => (v >= 1000 ? `${compact(v, v % 1000 ? 1 : 0)}` : v >= 1 ? num(v, v % 1 ? 1 : 0) : num(v, 2));
const rangeTxt = (b) => (!b ? '—' : b.lo <= 0 ? `< $${pr(b.hi)}` : !Number.isFinite(b.hi) ? `> $${pr(b.lo)}` : `$${pr(b.lo)} – $${pr(b.hi)}`);
const pr = (v) => (Number.isInteger(v) && v >= 100 ? num(v) : px(v));
const binLbl = (b) => (b.lo <= 0 ? `<${edge(b.hi)}` : !Number.isFinite(b.hi) ? `>${edge(b.lo)}` : edge(b.lo));

export default async function render(root, { query, isCurrent }) {
  const assets = state.status?.rangeAssets?.length ? state.status.rangeAssets : ['BTC', 'ETH', 'SOL', 'XRP'];
  const st = {
    asset: assets.includes(String(query.asset || '').toUpperCase()) ? String(query.asset).toUpperCase() : assets[0],
    event: query.event ? String(query.event) : null,
    data: null,
    err: '',
    lo: null,
    hi: null,
    stake: 100,
    loading: false,
  };
  const spotOf = () => state.live?.perps?.[st.asset]?.px || st.data?.spot || 0;
  const assetItems = () => assets.map((a) => [a, a, state.live?.perps?.[a]?.px ? `$${px(state.live.perps[a].px)}` : null]);

  root.innerHTML = `<div class="page bpage rng">
    ${pageHead({
      icon: 'range',
      title: 'Range Curves',
      tabs: `<span id="rngAssets" class="rng-assets">${seg(assetItems(), st.asset, 'data-asset')}</span>`,
      actions: `<button class="icon-btn" type="button" data-share aria-label="Copy link">${icon('share')}</button><button class="icon-btn" type="button" data-refresh aria-label="Refresh">${icon('refresh')}</button>`,
      below: '<div id="rngEv" class="rng-ev">' + skel(22, '60%') + '</div>',
      stats: [
        stat('Reference index', '—', '—', { id: 'rsSpot', dot: true }),
        stat('Corridor probability', '—', '—', { id: 'rsProb' }),
        stat('Payout multiplier', '—', '—', { id: 'rsMult' }),
        stat('Liquidity / 24h volume', '—', '—', { id: 'rsLiq' }),
      ].join(''),
    })}
    <div class="main-side">
      <div class="stack">
        <div class="card" id="rngDist">${skelRows(6, 28)}</div>
        <div class="card" id="rngTable"></div>
      </div>
      <div class="side-sticky"><div class="card" id="rngTicket">${skelRows(7)}</div></div>
    </div>
  </div>`;

  const els = { ev: $('#rngEv', root), dist: $('#rngDist', root), table: $('#rngTable', root), ticket: $('#rngTicket', root), assets: $('#rngAssets', root) };
  const setStat = (id, val, sub) => {
    const n = $(`#${id}`, root);
    if (!n) return;
    n.querySelector('.val').innerHTML = val;
    n.querySelector('.sub').innerHTML = sub;
  };
  const bks = () => st.data?.dist?.buckets || [];
  const spotIdx = () => {
    const s = spotOf();
    const b = bks();
    if (!s || !b.length) return -1;
    return b.findIndex((x) => s >= x.lo && s < x.hi);
  };
  const corridor = () => {
    const b = bks();
    if (!b.length || st.lo == null) return null;
    const lo = Math.min(st.lo, st.hi);
    const hi = Math.max(st.lo, st.hi);
    const sel = b.slice(lo, hi + 1);
    const ask = sel.reduce((s, x) => s + (x.ask || 0), 0);
    const bid = sel.reduce((s, x) => s + (x.bid || 0), 0);
    const prob = sel.reduce((s, x) => s + (x.prob || 0), 0);
    const si = spotIdx();
    const kind = sel.length === 1 && (si < lo || si > hi) ? 'Sniper pin' : si >= lo && si <= hi ? 'Sideways' : lo > si ? 'Bull' : 'Bear';
    return { lo, hi, sel, ask, bid, prob, kind, low: sel[0], high: sel[sel.length - 1], mult: ask > 0 ? 1 / Math.min(ask, 0.999) : null };
  };
  // Position (0–100%) of a price across equal-width bins.
  const xOf = (v) => {
    const b = bks();
    const i = b.findIndex((x) => v >= x.lo && v < x.hi);
    if (i < 0) return null;
    const x = b[i];
    const f = x.lo > 0 && Number.isFinite(x.hi) ? (v - x.lo) / (x.hi - x.lo) : 0.5;
    return ((i + clamp(f, 0, 1)) / b.length) * 100;
  };

  /* ---------------------------------------------------------- header bits */
  const paintEvents = () => {
    const d = st.data;
    if (!d) { els.ev.innerHTML = st.err ? `<span class="down">${esc(st.err)}</span>` : skel(22, '60%'); return; }
    if (!d.dist) { els.ev.innerHTML = `<span class="sub">No open ${esc(st.asset)} date-range event right now.</span>`; return; }
    const evs = d.events || [];
    els.ev.innerHTML = `<div class="row wrap gap4"><b class="rng-et">${esc(d.dist.title)}</b><span class="tag">${esc(left(d.dist.endDate))}</span><span class="tag acc">${num(bks().length)} buckets · one pays $1</span></div>
      ${evs.length > 1 ? `<div class="row wrap gap4 mt8"><span class="lbl" style="margin-right:4px">Settlement date</span>${seg(evs.map((e) => [e.eventId, shortDate(e.endDate)]), d.dist.eventId, 'data-event')}</div>` : ''}
      <div class="b-src mt8">Buckets: Polymarket public order books · settles ${esc(dateUTC(d.dist.endDate))} · spot: Hyperliquid perp mark</div>`;
  };
  const paintStats = () => {
    const d = st.data;
    const s = spotOf();
    const ctx = d?.ctx;
    const live = state.live?.perps?.[st.asset];
    setStat('rsSpot', s ? `$${px(s)}` : '—', `${esc(st.asset)} · <span class="${chgClass(live?.ch ?? ctx?.change24Pct)}">${chg(live?.ch ?? ctx?.change24Pct, 2)}</span> 24h`);
    const c = corridor();
    setStat('rsProb', c ? pct(c.prob, 1) : '—', c ? `Bins ${c.lo + 1}–${c.hi + 1} of ${bks().length}` : '—');
    setStat('rsMult', c?.mult ? `<span class="up">${mult(c.mult)}</span>` : '—', c ? `${esc(c.kind)} · cost ${cents(c.ask)} per $1` : '—');
    setStat('rsLiq', d?.dist ? `${usd(d.dist.liquidity)} <span class="dim">/</span> ${usd(d.dist.volume24)}` : '—', d?.dist ? `Overround ${pct(d.dist.overround - 1, 1)} · Σ mid ${(d.dist.overround * 100).toFixed(1)}¢` : '—');
  };

  /* ---------------------------------------------------------- distribution */
  const paintDist = () => {
    const d = st.data;
    if (!d) { els.dist.innerHTML = st.err ? empty(`Could not load the curve: ${esc(st.err)}`, 'alert') : skelRows(6, 28); return; }
    if (!d.dist) { els.dist.innerHTML = empty(`No open ${esc(st.asset)} price-range event is listed right now. Try another asset.`, 'range'); return; }
    const b = bks();
    const c = corridor();
    const maxP = Math.max(...b.map((x) => x.prob), 0.01);
    // Nice axis: the smallest step that covers the peak in at most 5 gridlines.
    const step = [0.01, 0.02, 0.05, 0.1, 0.2, 0.25].find((sz) => Math.ceil(maxP / sz) <= 5) || 0.25;
    const lines = Math.max(1, Math.ceil(maxP / step));
    const top = lines * step;
    const si = spotIdx();
    const s = spotOf();
    const marks = [
      ['spot', xOf(s), `Spot $${px(s)}`],
      ['mean', xOf(d.dist.mean), `Mean $${px(d.dist.mean)}`],
      ['mode', xOf(d.dist.mode), `Mode $${px(d.dist.mode)}`],
    ].filter((m) => m[1] != null);
    const grid = Array.from({ length: lines }, (_, i) => (i + 1) * step).map((v) => `<span style="bottom:${((v / top) * 100).toFixed(2)}%"><em>${Math.round(v * 100)}%</em></span>`).join('');
    els.dist.innerHTML = `
      <div class="ch rng-ch">
        <div class="grow">
          <div class="row wrap gap4"><span class="lbl">Selected price corridor</span><span class="tag">${c ? `Bins ${c.lo + 1}–${c.hi + 1} · ${c.sel.length} of ${b.length}` : '—'}</span>${c ? `<span class="tag ${c.kind === 'Bull' ? 'acc' : c.kind === 'Bear' ? 'no' : 'v'}">${esc(c.kind)}</span>` : ''}</div>
          <div class="rng-big mono">${esc(st.asset)} ${c ? `[${esc(rangeTxt({ lo: c.low.lo, hi: c.high.hi }))}]` : ''}</div>
          <div class="hint">Click a bucket to inspect it; shift-click (or use the ± handles) to widen into a corridor. A corridor buys every bucket in it at the ask, so exactly one share pays $1 if ${esc(st.asset)} settles inside.</div>
        </div>
      </div>
      <div class="cb">
        <div class="row wrap gap4 rng-presets">${PRESETS.map(([v, l]) => `<button type="button" class="btn sm" data-preset="${v}">${l}</button>`).join('')}<span class="sp"></span>
          <span class="rng-leg"><i class="sel"></i>Selected ${c ? pct(c.prob, 1) : ''}</span><span class="rng-leg"><i class="spot"></i>Spot</span><span class="rng-leg"><i class="mean"></i>Mean</span><span class="rng-leg"><i class="mode"></i>Mode</span></div>
        <div class="rng-plot">
          <div class="rng-grid">${grid}</div>
          <div class="bins rng-bins" role="listbox" aria-label="Price buckets">
            ${b.map((x, i) => {
              const on = c && i >= c.lo && i <= c.hi;
              return `<button type="button" class="bin${on ? ' sel' : ''}${i === si ? ' spot' : ''}" data-bin="${i}" style="height:${Math.max(1.2, (x.prob / top) * 100).toFixed(2)}%" aria-label="${esc(rangeTxt(x))}: ${pct(x.prob, 1)}"><span class="rng-tip${i < 2 ? ' l' : i > b.length - 3 ? ' r' : ''}">${esc(rangeTxt(x))}<br>${pct(x.prob, 1)} · ask ${cents(x.ask)}</span><b class="rng-pv${x.prob / top > 0.8 ? ' in' : ''}">${x.prob >= 0.01 ? pct(x.prob, 0) : ''}</b></button>`;
            }).join('')}
            ${marks.map(([k, x, l]) => {
              // Labels sit in their own row above the plot so they never cover a bar or its value.
              // Spot is centred on its line; mean and mode hang to the right, or to the left near the right edge.
              const side = k === 'spot' ? (x < 10 ? ' l' : x > 90 ? ' r' : '') : (x > 62 ? ' flip' : '');
              return `<span class="rng-mark ${k}${side}" style="left:${x.toFixed(2)}%"><em>${esc(l)}</em></span>`;
            }).join('')}
          </div>
          <div class="rng-x">${b.map((x, i) => `<span class="${c && i >= c.lo && i <= c.hi ? 'on' : ''}">${esc(binLbl(x))}</span>`).join('')}</div>
        </div>
        <div class="rng-sr mt16">
          <div class="box"><span class="lbl">Consensus mean</span><span class="val">$${px(d.dist.mean)}</span><span class="sub">Probability-weighted E[X] · ${s ? `${chg(((d.dist.mean - s) / s) * 100, 2)} vs spot` : ''}</span></div>
          <div class="box"><span class="lbl">Peak density mode</span><span class="val">$${px(d.dist.mode)}</span><span class="sub">Bucket midpoint with the most mass</span></div>
          <div class="box"><span class="lbl">Book overround</span><span class="val">${(d.dist.overround * 100).toFixed(1)}¢</span><span class="sub">Sum of mid prices; ${d.dist.overround > 1 ? 'above' : 'below'} $1 by ${pct(Math.abs(d.dist.overround - 1), 1)}</span></div>
        </div>
        <div class="rng-oracle mono mt12" id="rngOracle"></div>
      </div>`;
    paintOracle();
  };
  const paintOracle = () => {
    const n = $('#rngOracle', root);
    const ctx = st.data?.ctx;
    if (!n) return;
    const s = spotOf();
    n.innerHTML = `<span class="dot"></span><b>${esc(st.asset)}</b><span>Mark $${px(s)}</span>${ctx ? `<span class="dim">·</span><span>Oracle $${px(ctx.oracle)}</span><span class="dim">·</span><span>Funding ${(ctx.funding * 100).toFixed(4)}%/h</span><span class="dim">·</span><span>OI ${usd(ctx.openInterest)}</span>` : ''}<span class="sp"></span><span class="dim">Hyperliquid public API</span>`;
  };

  /* ---------------------------------------------------------- bucket table */
  const paintTable = () => {
    const b = bks();
    if (!b.length) { els.table.innerHTML = ''; els.table.classList.add('hide'); return; }
    els.table.classList.remove('hide');
    const c = corridor();
    const si = spotIdx();
    const maxP = Math.max(...b.map((x) => x.prob), 0.01);
    els.table.innerHTML = `<div class="ch"><span class="ic">${icon('table')}</span><div class="grow"><h3>Bucket book</h3><div class="hint">Live best bid / ask per bucket · probability = mid ÷ Σ mids</div></div></div>
      <div class="rng-th"><span>Bucket</span><span>Probability</span><span class="r">Bid</span><span class="r">Ask</span><span class="r">Ask size</span><span class="r">24h vol</span></div>
      ${b.map((x, i) => `<button type="button" class="rng-tr${c && i >= c.lo && i <= c.hi ? ' sel' : ''}" data-bin="${i}">
        <span class="mono">${esc(rangeTxt(x))}${i === si ? ' <span class="tag acc" style="height:18px">Spot</span>' : ''}</span>
        <span class="rng-pb"><span class="bar"><i style="width:${((x.prob / maxP) * 100).toFixed(1)}%"></i></span><span class="mono">${pct(x.prob, 1)}</span></span>
        <span class="r mono muted">${cents(x.bid)}</span><span class="r mono"><b>${cents(x.ask)}</b></span><span class="r mono dim">${num(x.askSize)}</span><span class="r mono dim">${usd(x.vol24)}</span>
      </button>`).join('')}`;
  };

  /* ---------------------------------------------------------- ticket */
  const paintTicket = () => {
    const d = st.data;
    const c = corridor();
    if (!d?.dist || !c) { els.ticket.innerHTML = `<div class="ch"><span class="ic">${icon('range')}</span><h3 class="grow">Range corridor ticket</h3></div>${d ? empty('Pick a bucket on the curve.', 'range') : skelRows(6)}`; return; }
    const single = c.sel.length === 1;
    const k = `${d.dist.eventId}|${c.lo}|${c.hi}`;
    if (els.ticket.dataset.k !== k) {
      els.ticket.dataset.k = k;
      const b0 = c.low;
      els.ticket.innerHTML = `
        <div class="ch"><span class="ic">${icon('range')}</span><h3 class="grow">${single ? 'Bucket detail' : 'Range corridor ticket'}</h3><span class="tag ${c.kind === 'Bull' ? 'acc' : c.kind === 'Bear' ? 'no' : 'v'}">${esc(st.asset)} · ${esc(c.kind)}</span></div>
        <div class="cb col gap12">
          <div class="box">
            <div class="row"><b class="mono" style="font-size:15px">${esc(rangeTxt({ lo: c.low.lo, hi: c.high.hi }))}</b><span class="sp"></span><span class="mono sub">${c.sel.length} / ${bks().length} bins</span></div>
            <div class="rng-hl mt8">
              <div><span class="lbl">Low · B${c.lo + 1}</span><b class="mono">${c.low.lo > 0 ? `$${pr(c.low.lo)}` : 'Open'}</b><span class="row gap4"><button class="icon-btn rng-sm" type="button" data-edge="lo:-1" aria-label="Extend low" ${c.lo === 0 ? 'disabled' : ''}>${icon('minus')}</button><button class="icon-btn rng-sm" type="button" data-edge="lo:1" aria-label="Raise low" ${c.lo === c.hi ? 'disabled' : ''}>${icon('plus')}</button></span></div>
              <div><span class="lbl">High · B${c.hi + 1}</span><b class="mono">${Number.isFinite(c.high.hi) ? `$${pr(c.high.hi)}` : 'Open'}</b><span class="row gap4"><button class="icon-btn rng-sm" type="button" data-edge="hi:-1" aria-label="Lower high" ${c.lo === c.hi ? 'disabled' : ''}>${icon('minus')}</button><button class="icon-btn rng-sm" type="button" data-edge="hi:1" aria-label="Extend high" ${c.hi === bks().length - 1 ? 'disabled' : ''}>${icon('plus')}</button></span></div>
            </div>
          </div>
          ${single ? `<div class="box rng-bk">
            <div class="kv"><span>Best bid / ask</span><span>${cents(b0.bid)} / ${cents(b0.ask)}</span></div>
            <div class="kv"><span>Mid probability</span><span>${pct(b0.prob, 1)}</span></div>
            <div class="kv"><span>Ask size</span><span>${num(b0.askSize)} sh</span></div>
            <div class="kv"><span>24h volume</span><span>${usd(b0.vol24)}</span></div>
            <div class="kv"><span>Market</span><span><a class="mono" href="/markets/${esc(b0.id)}">#${esc(b0.id)} ${icon('arrowR')}</a></span></div>
          </div>` : ''}
          <div class="field"><label>Stake <small>USDC</small></label>
            <div class="b-stake"><span class="mono dim">$</span><input id="rngStake" type="number" min="1" step="1" inputmode="decimal" value="${esc(st.stake)}" aria-label="Stake in USDC"><span class="mono dim">USDC</span></div>
            <div class="b-presets">${STAKES.map((v) => `<button type="button" class="btn sm" data-stake="${v}">$${v}</button>`).join('')}</div>
          </div>
          <div class="rng-q" id="rngQ"></div>
          <a class="btn primary block" href="${VENUE}${esc(encodeURIComponent(d.dist.slug || ''))}" target="_blank" rel="noopener">Open on source venue ${icon('ext')}</a>
          <div class="row gap4">
            <button class="btn block ${single && inSlip(c.low.id) ? 'acc' : ''}" type="button" data-addslip ${single ? '' : 'disabled title="The slip holds one leg per event: pick a single bucket to add it"'}>${icon('plus')}${single ? 'Add to slip' : 'Single bucket only'}</button>
            <button class="btn block" type="button" disabled title="Range settlement contracts are not deployed yet">${icon('lock')}Lock<span class="soon">SOON</span></button>
          </div>
          <div class="sub">A corridor is a basket of bucket shares; Oravis settlement is coming soon, so today each bucket trades on the source venue.</div>
        </div>`;
    }
    const stake = Number(st.stake) || 0;
    const shares = c.ask > 0 ? stake / c.ask : 0;
    $('#rngQ', els.ticket).innerHTML = `
      <div><span class="lbl">Entry cost</span><b class="mono">${usd(stake, 2)}</b><span class="sub mono">${cents(c.ask)} per $1 set</span></div>
      <div><span class="lbl">Implied win prob</span><b class="mono">${pct(c.prob, 1)}</b><span class="sub mono">Bid side ${cents(c.bid)}</span></div>
      <div><span class="lbl">Max payout</span><b class="mono">${usd(shares, 2)}</b><span class="sub mono">${num(shares, shares < 100 ? 1 : 0)} sh × $1</span></div>
      <div><span class="lbl">Return multiplier</span><b class="mono up">${mult(c.mult)}</b><span class="sub mono">Break-even ${pct(Math.min(c.ask, 1), 1)}</span></div>`;
    for (const x of els.ticket.querySelectorAll('[data-stake]')) x.classList.toggle('acc', Number(x.dataset.stake) === stake);
  };

  const paintAll = () => { paintEvents(); paintStats(); paintDist(); paintTable(); paintTicket(); };

  /* ---------------------------------------------------------- selection */
  const setSel = (lo, hi) => {
    const n = bks().length;
    if (!n) return;
    st.lo = clamp(lo, 0, n - 1);
    st.hi = clamp(hi, 0, n - 1);
    if (st.lo > st.hi) [st.lo, st.hi] = [st.hi, st.lo];
    paintStats();
    paintDist();
    paintTable();
    paintTicket();
  };
  const preset = (k) => {
    const b = bks();
    if (!b.length) return;
    const si = spotIdx();
    const mi = b.reduce((bi, x, i) => (x.prob > b[bi].prob ? i : bi), 0);
    const s = si < 0 ? mi : si;
    if (k === 'mode') setSel(mi, mi);
    if (k === 'spot') setSel(s - 1, s + 1);
    if (k === 'bull') setSel(Math.min(b.length - 1, s + 1), b.length - 1);
    if (k === 'bear') setSel(0, Math.max(0, s - 1));
  };

  /* ---------------------------------------------------------- data */
  let seq = 0;
  const load = async (reset = false) => {
    const id = ++seq;
    st.loading = true;
    try {
      const qs = new URLSearchParams({ asset: st.asset });
      if (st.event) qs.set('event', st.event);
      const d = await api(`range?${qs}`, { timeout: 40000 });
      if (!isCurrent() || id !== seq) return;
      const changed = d.dist?.eventId !== st.data?.dist?.eventId;
      st.data = d;
      st.err = '';
      if (d.dist && (reset || changed || st.lo == null || st.hi >= d.dist.buckets.length)) {
        const b = d.dist.buckets;
        const mi = b.reduce((bi, x, i) => (x.prob > b[bi].prob ? i : bi), 0);
        st.lo = mi;
        st.hi = mi;
        els.ticket.dataset.k = '';
      }
    } catch (e) {
      if (!isCurrent() || id !== seq) return;
      st.err = e.message;
    }
    st.loading = false;
    els.ticket.dataset.k = '';
    paintAll();
  };

  /* ---------------------------------------------------------- events */
  const offs = [
    on(root, 'click', '[data-asset]', (e, b) => {
      st.asset = b.dataset.asset;
      st.event = null;
      st.data = null;
      setSeg(root, 'data-asset', st.asset);
      setQuery({ asset: st.asset, event: null });
      paintAll();
      load(true);
    }),
    on(root, 'click', '[data-event]', (e, b) => { st.event = b.dataset.event; setSeg(root, 'data-event', st.event); setQuery({ event: st.event }); load(true); }),
    on(root, 'click', '[data-bin]', (e, b) => {
      const i = Number(b.dataset.bin);
      if (e.shiftKey && st.lo != null) setSel(Math.min(st.lo, i), Math.max(st.hi, i));
      else setSel(i, i);
    }),
    on(root, 'click', '[data-preset]', (e, b) => preset(b.dataset.preset)),
    on(root, 'click', '[data-edge]', (e, b) => {
      const [k, d] = b.dataset.edge.split(':');
      if (k === 'lo') setSel(st.lo + Number(d), st.hi);
      else setSel(st.lo, st.hi + Number(d));
    }),
    on(root, 'click', '[data-stake]', (e, b) => { st.stake = Number(b.dataset.stake); const i = $('#rngStake', root); if (i) i.value = st.stake; paintTicket(); }),
    on(root, 'input', '#rngStake', (e, i) => { st.stake = Math.max(0, Number(i.value) || 0); paintTicket(); }),
    on(root, 'click', '[data-refresh]', async (e, b) => { b.classList.add('loading'); await load(); b.classList.remove('loading'); }),
    on(root, 'click', '[data-share]', async () => { await copyText(location.href); toast('Link to this curve copied'); }),
    on(root, 'click', '[data-addslip]', async (e, btn) => {
      const c = corridor();
      if (!c || c.sel.length !== 1) return;
      const x = c.low;
      btn.classList.add('loading');
      try {
        // The slip is priced server-side; check the bucket is in the live slip universe first.
        await api('parlay/price', { method: 'POST', body: { legs: [{ marketId: x.id, side: 0 }] } }).catch(() => { throw new Error('This bucket is not in the live slip universe yet. Open it on the source venue instead.'); });
        const added = toggleLeg({ marketId: x.id, side: 0, boardId: `e${st.data.dist.eventId}`, label: `${st.asset} ${rangeTxt(x)} · ${shortDate(st.data.dist.endDate)}`, price: x.ask });
        toast(added ? 'Bucket added to your slip' : 'Bucket removed from your slip', added ? 'ok' : 'info');
        btn.classList.toggle('acc', added);
      } catch (err) { toastErr(err); }
      btn.classList.remove('loading');
    }),
  ];

  // Spot follows the live tick; repaint markers only when the spot bucket or price moves.
  let lastSpot = 0;
  const unTick = sub('tick', () => {
    const s = spotOf();
    els.assets.innerHTML = seg(assetItems(), st.asset, 'data-asset');
    if (!st.data?.dist || !s || s === lastSpot) return;
    lastSpot = s;
    paintStats();
    const marker = root.querySelector('.rng-mark.spot');
    const x = xOf(s);
    if (marker && x != null) {
      marker.style.left = `${x.toFixed(2)}%`;
      marker.querySelector('em').textContent = `Spot $${px(s)}`;
      const si = spotIdx();
      root.querySelectorAll('.rng-bins .bin').forEach((b, i) => b.classList.toggle('spot', i === si));
    }
    paintOracle();
  });

  paintAll();
  const stop = every(30000, () => load());

  return () => {
    stop();
    unTick();
    offs.forEach((f) => f());
  };
}
