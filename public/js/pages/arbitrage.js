// Arbitrage: Dutch-book scanner over complete multi-outcome partitions, with an equivalence matrix and a basket ticket.
import { $, esc, every, on } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { api, sub } from '../core/store.js';
import { orvs, loadOrvs, loadMyOrvs, orvsOn, isHolderNow, fmtOrvs } from '../core/orvs.js';
import { pageHead, stat, seg, setSeg, empty, skelRows } from '../core/ui.js';
import { usd, cents, num, ago, left, clamp } from '../core/format.js';
import { setQuery } from '../core/router.js';
import { toastErr } from '../core/overlay.js';
import { mimg } from '../core/blocks.js';

export const title = 'Arbitrage';

const AUTO_KEY = 'oravis.arb.auto';
const SORTS = [['edge', 'Sort: edge'], ['vol', '24h vol'], ['depth', 'Depth']];
const MODES = [['taker', 'Taker YES'], ['maker', 'Maker post'], ['sell', 'Sell set']];
const SETS = [25, 100, 250];
const sbps = (v) => (Number.isFinite(v) ? `${v > 0 ? '+' : ''}${Math.round(v)} bps` : '—');
const bcls = (v) => (v > 0 ? 'up' : v < -50 ? 'down' : 'muted');
const px3 = (v) => (Number.isFinite(v) ? `$${v.toFixed(4)}` : '—');
const c = (v) => (v == null ? '—' : cents(v));

// Per-mode basket maths for one partition. Every set holds one share of each outcome; exactly one pays $1.
function basket(p, mode, sets) {
  const legs = p.legs.map((l) => {
    const px = mode === 'taker' ? l.yesAsk : mode === 'maker' ? Math.min((l.yesBid ?? 0) + (l.tick || 0.01), l.yesAsk ?? 1) : l.yesBid;
    return { ...l, px, act: mode === 'sell' ? 'SELL' : 'BUY', cost: px * sets };
  });
  const sum = legs.reduce((s, l) => s + l.px, 0);
  const cap = mode === 'taker' ? p.setSize : mode === 'sell' ? Math.min(...p.legs.map((l) => l.yesBidSize || 0)) : Infinity;
  const edgePer = mode === 'sell' ? sum - 1 : 1 - sum;
  return { legs, sum, cap, edgePer, edge: edgePer * sets, bps: edgePer * 1e4, cost: mode === 'sell' ? sets : sum * sets, receive: mode === 'sell' ? sum * sets : sets };
}

export default async function render(root, { query, isCurrent }) {
  const st = {
    data: null,
    err: '',
    view: 'dutch',
    filter: 'all',
    sort: 'edge',
    sel: query.event ? String(query.event) : null,
    focusMissing: false,
    mode: 'taker',
    sets: 25,
    auto: localStorage.getItem(AUTO_KEY) !== '0',
    closed: false,
  };

  root.innerHTML = `<div class="page bpage arb">
    ${pageHead({
      icon: 'scale',
      title: 'Arbitrage',
      tabs: seg([['dutch', 'Dutch-book', '·'], ['equiv', 'Equivalence', '·']], st.view, 'data-view'),
      actions: `<button class="btn sm arb-auto" type="button" data-auto aria-pressed="${st.auto}"><span class="dot ${st.auto ? '' : 'off'}"></span><span>${st.auto ? 'Auto 20s' : 'Paused'}</span></button><button class="icon-btn" type="button" data-refresh aria-label="Rescan now">${icon('refresh')}</button>`,
      desc: 'Multi-outcome partition dislocation &amp; equivalence router · Polymarket public order books',
      below: `<div class="row wrap gap4">${seg([['all', 'All'], ['actionable', 'Actionable']], st.filter, 'data-filter')}${seg(SORTS, st.sort, 'data-sort')}<span class="sp"></span><span class="b-src" id="arbAt"></span></div>`,
      stats: [
        stat('Live partitions', '—', 'Exhaustive outcome sets', { id: 'asParts', dot: true }),
        stat('Best net edge', '—', 'Taker or sell side', { id: 'asBest' }),
        stat('Actionable dislocations', '—', '—', { id: 'asAct' }),
        stat('Scan latency', '—', '—', { id: 'asMs' }),
      ].join(''),
    })}
    <div class="main-side">
      <div class="stack">
        <div id="arbFocus"></div>
        <div class="card" id="arbList"><div class="ch"><span class="ic">${icon('scale')}</span><div class="grow"><h3>Dutch-book partition dislocations</h3><div class="hint">Mutually exclusive outcome sets where exactly one leg pays $1</div></div><span class="tag hide-s">Exact $1.00 solvency</span></div>${skelRows(6, 30)}</div>
        <div id="arbEquiv"></div>
        <div class="card pad arb-math">
          <div class="row" style="margin-bottom:8px"><span class="ic arb-mic">${icon('info')}</span><b style="font-weight:500">The math</b></div>
          <div class="arb-mg">
            <div><span class="lbl">Taker basket</span><p>Buying every YES at the ask costs <b class="mono">Σask</b>. One outcome must win, so the set always pays exactly <b class="mono">$1</b>. If Σask &lt; $1 the gap is locked profit: <span class="mono">edge = 1 − Σask</span>.</p></div>
            <div><span class="lbl">Sell side</span><p>Minting a full set costs $1. Selling every YES at the bid returns <b class="mono">Σbid</b>; if Σbid &gt; $1 the excess is the edge: <span class="mono">edge = Σbid − 1</span>.</p></div>
            <div><span class="lbl">Equivalence</span><p>"Not X" is the same payoff as holding every sibling YES. Route to whichever is cheaper: the direct NO ask or the sibling YES basket.</p></div>
          </div>
          <div class="sub mt8">Edges are before fees and assume the top-of-book size; 1 bps = $0.0001 per $1 set. Books are Polymarket public order books, rescanned every 20 seconds.</div>
        </div>
      </div>
      <div class="side-sticky"><div class="card" id="arbTicket">${skelRows(7)}</div></div>
    </div>
  </div>`;

  const els = { list: $('#arbList', root), equiv: $('#arbEquiv', root), ticket: $('#arbTicket', root), focus: $('#arbFocus', root), at: $('#arbAt', root) };
  const setStat = (id, val, sub) => {
    const n = $(`#${id}`, root);
    if (!n) return;
    n.querySelector('.val').innerHTML = val;
    n.querySelector('.sub').innerHTML = sub;
  };
  const allParts = () => {
    let list = st.data?.partitions || [];
    if (st.filter === 'actionable') list = list.filter((p) => p.actionable);
    const sorters = { edge: (a, b) => b.bestBps - a.bestBps, vol: (a, b) => (b.volume24 || 0) - (a.volume24 || 0), depth: (a, b) => b.setNotional - a.setNotional };
    return [...list].sort(sorters[st.sort]);
  };
  // Wallets below the $ORVS holder minimum see the top sets in the current sort; holders see the full scan.
  const capped = () => orvsOn() && !isHolderNow();
  const parts = () => (capped() ? allParts().slice(0, orvs.info.arbFreeSets || 3) : allParts());
  const selected = () => parts().find((p) => p.eventId === st.sel) || null;

  /* ---------------------------------------------------------- partitions */
  const barHTML = (p) => {
    const scale = Math.max(p.sumAsk, 1);
    let x = 0;
    const segs = p.legs.map((l, i) => {
      const w = (l.yesAsk / scale) * 100;
      const s = `<i style="left:${x.toFixed(2)}%;width:${Math.max(0.4, w - 0.3).toFixed(2)}%" class="s${i % 3}" title="${esc(l.label)} ${esc(c(l.yesAsk))}"></i>`;
      x += w;
      return s;
    }).join('');
    const one = (1 / scale) * 100;
    return `<div class="arb-bar">${segs}${p.sumAsk > 1 ? `<b class="over" style="left:${one.toFixed(2)}%;width:${(100 - one).toFixed(2)}%"></b>` : `<b class="gap" style="left:${x.toFixed(2)}%;width:${Math.max(0, one - x).toFixed(2)}%"></b>`}<u style="left:${one.toFixed(2)}%" title="$1.00 settlement"></u></div>`;
  };
  const partHTML = (p) => {
    const open = p.eventId === st.sel && !st.closed;
    const exp = `<div class="arb-pb">
        <div class="arb-sr">
          <div><span class="lbl">Sum ask / bid</span><b class="mono">${px3(p.sumAsk)} / ${px3(p.sumBid)}</b></div>
          <div><span class="lbl">Taker edge</span><b class="mono ${bcls(p.takerBps)}">${sbps(p.takerBps)}</b></div>
          <div><span class="lbl">Maker post</span><b class="mono ${bcls(p.makerBps)}">${sbps(p.makerBps)}</b></div>
          <div><span class="lbl">Sell edge</span><b class="mono ${bcls(p.sellBps)}">${sbps(p.sellBps)}</b></div>
          <div><span class="lbl">Activity</span><b class="mono">${usd(p.volume24)} · ${esc(left(p.endDate) || '—')}</b></div>
        </div>
        <div class="arb-legs">
          <div class="arb-lh"><span>Outcome</span><span class="r">YES bid</span><span class="r">YES ask</span><span class="r">Ask size</span><span class="r">NO bid / ask</span><span></span></div>
          ${p.legs.map((l) => `<div class="arb-lr"><span class="arb-ln"><span class="dot" style="animation:none"></span><span class="ellipsis">${esc(l.label)}</span></span><span class="r mono muted">${c(l.yesBid)}</span><span class="r mono"><b>${c(l.yesAsk)}</b></span><span class="r mono dim">${num(l.yesAskSize)} sh</span><span class="r mono muted">${c(l.noBid)} / ${c(l.noAsk)}</span><span class="r"><a class="btn xs" href="/markets/${esc(l.id)}">Book ${icon('arrowR')}</a></span></div>`).join('')}
        </div>
      </div>`;
    return `<div class="arb-part${open ? ' open' : ''}" data-ev="${esc(p.eventId)}">
      <button type="button" class="arb-ph" data-sel="${esc(p.eventId)}" aria-expanded="${open}">
        <span class="arb-pt">${mimg(p.image)}<span class="tag">${esc(p.league || p.category || 'Event')}</span><span class="arb-tt">${esc(p.title)}</span></span>
        <span class="arb-pm"><span class="mono dim arb-ex"><span class="dot" style="animation:none"></span>${num(p.n)}/${num(p.n)} exhaustive</span><span class="mono muted">Σ ${px3(p.sumAsk)}</span><span class="tag ${p.takerBps > 0 ? 'acc' : p.sellBps > 0 ? 'acc' : ''}">${p.takerBps >= p.sellBps ? 'Taker' : 'Sell'} ${sbps(Math.max(p.takerBps, p.sellBps))}</span>${icon('chev', 'arb-chev')}</span>
      </button>
      ${barHTML(p)}
      ${open ? exp : ''}
    </div>`;
  };
  const paintList = () => {
    const list = parts();
    const head = `<div class="ch"><span class="ic">${icon('scale')}</span><div class="grow"><h3>Dutch-book partition dislocations</h3><div class="hint">Mutually exclusive outcome sets where exactly one leg pays $1</div></div><span class="tag hide-s">Exact $1.00 solvency</span></div>`;
    if (!st.data) { els.list.innerHTML = head + (st.err ? empty(`Scan failed: ${esc(st.err)}`, 'alert') : skelRows(6, 30)); return; }
    const hidden = allParts().length - list.length;
    els.list.innerHTML = head + (list.length
      ? `<div class="arb-parts">${list.map(partHTML).join('')}</div>${hidden > 0 ? `<div class="cb"><div class="notice arb-lock">${icon('lock')}<div><b>${num(hidden)} more ${hidden === 1 ? 'set is' : 'sets are'} on the holder desk.</b> Wallets holding ${fmtOrvs(orvs.info?.holderMin)} $ORVS, in the wallet or staked, see the full scan. <a href="/stake">Stake or hold $ORVS ${icon('arrowR')}</a></div></div></div>` : ''}`
      : empty(st.filter === 'actionable' ? 'No partition clears a positive edge right now: every scanned set prices at or above $1 at the asks and at or below $1 at the bids. Switch to All to watch the closest ones.' : 'No complete multi-outcome partitions are open right now.', 'scale'));
  };

  /* ---------------------------------------------------------- equivalence */
  const matrixHTML = (p) => `<div class="card">
      <div class="ch"><span class="ic">${icon('layers')}</span><div class="grow"><h3>Equivalence matrix · ${esc(p.title)}</h3><div class="hint">Direct NO ask vs synthetic sibling YES basket</div></div><span class="tag hide-s">${num((p.equivalence || []).length)} payoff identities</span></div>
      <div class="arb-eq">
        <div class="arb-eh"><span>Payoff identity</span><span class="r">Direct NO ask</span><span class="r">Sibling YES sum</span><span>Optimal route</span><span class="r">Savings</span><span></span></div>
        ${(p.equivalence || []).map((e) => {
          const leg = p.legs.find((l) => l.label === e.label);
          return `<div class="arb-er"><span class="arb-en">Not ${esc(e.label)}</span>
            <span class="r mono" data-l="Direct NO ask">${c(e.directNo)}</span>
            <span class="r mono" data-l="Sibling YES sum">${c(e.siblingYes)}</span>
            <span data-l="Optimal route"><span class="tag ${e.route === 'sibling' ? 'acc' : 'v'}">${e.route === 'sibling' ? 'Sibling YES' : 'Direct NO'}</span></span>
            <span class="r mono" data-l="Savings">${e.directNo == null ? '—' : `+${Math.round(e.savingsBps)} bps <span class="dim">(${(e.savings * 100).toFixed(1)}¢)</span>`}</span>
            <span class="r">${leg ? `<a class="btn xs" href="/markets/${esc(leg.id)}">Route ${icon('arrowR')}</a>` : ''}</span></div>`;
        }).join('')}
      </div>
    </div>`;
  const paintEquiv = () => {
    if (!st.data) { els.equiv.innerHTML = ''; return; }
    if (st.view === 'equiv') {
      const list = parts().filter((p) => p.equivalence?.length);
      els.equiv.innerHTML = list.length ? `<div class="stack">${list.map(matrixHTML).join('')}</div>` : '';
      els.list.classList.add('hide');
      return;
    }
    els.list.classList.remove('hide');
    const p = selected();
    els.equiv.innerHTML = p?.equivalence?.length ? matrixHTML(p) : '';
  };

  /* ---------------------------------------------------------- ticket */
  const paintTicket = () => {
    const p = selected();
    if (!p) { els.ticket.innerHTML = `<div class="ch"><span class="ic">${icon('scale')}</span><h3 class="grow">Batch arbitrage ticket</h3></div>${st.data ? empty('Select a partition to build its basket.', 'scale') : skelRows(6)}`; return; }
    const b = basket(p, st.mode, st.sets);
    const capTxt = Number.isFinite(b.cap) ? `${num(Math.floor(b.cap))} sets at the top level` : 'Post-only, fills not guaranteed';
    if (els.ticket.dataset.k !== `${p.eventId}|${st.mode}`) {
      els.ticket.dataset.k = `${p.eventId}|${st.mode}`;
      els.ticket.innerHTML = `
        <div class="ch"><span class="ic">${icon('scale')}</span><h3 class="grow">Batch arbitrage ticket</h3><span class="tag">${num(p.n)} legs</span></div>
        <div class="cb col gap12">
          <div><b style="font-weight:500;display:block">${esc(p.title)}</b><span class="mono arb-ok"><span class="dot"></span>100% exhaustive · $1.00 guaranteed partition</span></div>
          <div class="seg b-modes">${MODES.map(([v, l]) => `<button type="button" data-mode="${v}" class="${st.mode === v ? 'on acc' : ''}">${l}</button>`).join('')}</div>
          <div class="field"><label>Bundle share-sets <small>1 set = 1 share per leg</small></label>
            <div class="b-presets">${SETS.map((v) => `<button type="button" class="btn sm" data-sets="${v}">${v}</button>`).join('')}<button type="button" class="btn sm" data-sets="max" ${Number.isFinite(b.cap) ? '' : 'disabled'}>Max</button></div>
            <div class="b-stake"><input id="arbSets" type="number" min="1" step="1" inputmode="numeric" value="${esc(st.sets)}" aria-label="Share sets"><span class="mono dim">SETS</span></div>
          </div>
          <div class="box" id="arbSum"></div>
          <div><div class="row" style="margin-bottom:6px"><span class="lbl">Batch order legs</span><span class="sp"></span><span class="sub mono">${num(p.n)} legs</span></div><div class="mini arb-tl" id="arbLegs"></div></div>
          <button class="btn block lg" type="button" disabled title="Batch execution needs settlement contracts that are not deployed yet">${icon('lock')}Execute batch on Oravis<span class="soon">SOON</span></button>
          <a class="btn block" href="/markets/e${esc(p.eventId)}">Open event books ${icon('arrowR')}</a>
          <div class="sub center">Legs route to the source venue's books today; atomic batch execution arrives with Oravis settlement contracts.</div>
        </div>`;
    }
    const sum = $('#arbSum', els.ticket);
    sum.innerHTML = st.mode === 'sell'
      ? `<div class="kv"><span>Mint cost (sets × $1)</span><span>${usd(b.cost, 2)}</span></div><div class="kv"><span>Sell proceeds (Σbid)</span><span>${usd(b.receive, 2)}</span></div><div class="kv"><span>Net locked edge</span><span class="${bcls(b.bps)}">${b.edge >= 0 ? '+' : '-'}${usd(Math.abs(b.edge), 2)} (${sbps(b.bps)})</span></div><div class="kv"><span>Size cap</span><span class="dim">${esc(capTxt)}</span></div>`
      : `<div class="kv"><span>Total basket cost</span><span>${usd(b.cost, 2)}</span></div><div class="kv"><span>Guaranteed settlement</span><span>${usd(b.receive, 2)}</span></div><div class="kv"><span>Net locked edge</span><span class="${bcls(b.bps)}">${b.edge >= 0 ? '+' : '-'}${usd(Math.abs(b.edge), 2)} (${sbps(b.bps)})</span></div><div class="kv"><span>Size cap</span><span class="dim">${esc(capTxt)}</span></div>`;
    $('#arbLegs', els.ticket).innerHTML = b.legs.map((l) => `<div class="mini-row"><a class="grow ellipsis" href="/markets/${esc(l.id)}">${esc(l.label)}</a><span class="tag ${l.act === 'BUY' ? 'acc' : 'no'}">${l.act === 'BUY' ? 'YES' : 'SELL'}</span><span class="mono sub">${num(st.sets)} @ ${c(l.px)}</span><span class="mono" style="font-size:12px;min-width:58px;text-align:right">${usd(l.cost, 2)}</span></div>`).join('');
    for (const x of els.ticket.querySelectorAll('[data-sets]')) x.classList.toggle('acc', x.dataset.sets === 'max' ? Number.isFinite(b.cap) && st.sets === Math.floor(b.cap) : Number(x.dataset.sets) === st.sets);
  };

  /* ---------------------------------------------------------- stats & focus */
  const paintStats = () => {
    const d = st.data;
    if (!d) return;
    const n = d.partitions.length;
    setStat('asParts', `${num(n)}<span class="dim">/${num(d.scanned)}</span>`, 'Exhaustive outcome sets');
    setStat('asBest', `<span class="${bcls(d.bestBps)}">${sbps(d.bestBps)}</span>`, d.partitions[0] ? esc(d.partitions[0].title) : '—');
    setStat('asAct', `<span class="${d.actionable ? 'up' : ''}">${num(d.actionable)}</span>`, `${usd(d.depth)} top-of-book set depth`);
    setStat('asMs', `${num(d.ms)} ms`, `Scanned ${ago(d.at)}`);
    els.at.textContent = `Rescan ${st.auto ? 'every 20s' : 'paused'} · last ${ago(d.at)}`;
    const ct = root.querySelectorAll('[data-view] .ct');
    if (ct[0]) ct[0].textContent = num(n);
    if (ct[1]) ct[1].textContent = num(d.partitions.filter((p) => p.equivalence?.length).length);
  };
  const paintFocus = () => {
    els.focus.innerHTML = st.focusMissing
      ? `<div class="notice warn">${icon('alert')}<div>Event <span class="mono">${esc(st.sel)}</span> is not in the current partition scan (it may not be a complete, exhaustive outcome set, or its books are one-sided). Showing the live scan instead.</div></div>`
      : '';
  };
  const paintAll = () => { paintStats(); paintFocus(); paintList(); paintEquiv(); paintTicket(); };

  /* ---------------------------------------------------------- data */
  let firstFocus = Boolean(st.sel);
  const load = async () => {
    try {
      const d = await api('arbitrage', { timeout: 40000 });
      if (!isCurrent()) return;
      st.data = d;
      st.err = '';
      const has = parts().some((p) => p.eventId === st.sel);
      if (firstFocus) { st.focusMissing = !has; firstFocus = false; }
      if (!has || !selected()) st.sel = parts()[0]?.eventId || d.partitions[0]?.eventId || null;
      els.ticket.dataset.k = '';
    } catch (e) {
      if (!isCurrent()) return;
      st.err = e.message;
    }
    paintAll();
  };

  /* ---------------------------------------------------------- events */
  let stop = () => {};
  const startAuto = () => { stop(); stop = st.auto ? every(20000, load, false) : () => {}; };
  const offs = [
    on(root, 'click', '[data-sel]', (e, b) => {
      const id = b.dataset.sel;
      st.closed = st.sel === id ? !st.closed : false;
      st.sel = id;
      st.focusMissing = false;
      setQuery({ event: st.sel });
      paintFocus();
      paintList();
      paintEquiv();
      paintTicket();
    }),
    on(root, 'click', '[data-view]', (e, b) => { st.view = b.dataset.view; setSeg(root, 'data-view', st.view); paintEquiv(); }),
    on(root, 'click', '[data-filter]', (e, b) => { st.filter = b.dataset.filter; setSeg(root, 'data-filter', st.filter); paintList(); paintEquiv(); }),
    on(root, 'click', '[data-sort]', (e, b) => { st.sort = b.dataset.sort; setSeg(root, 'data-sort', st.sort); paintList(); paintEquiv(); }),
    on(root, 'click', '[data-mode]', (e, b) => { st.mode = b.dataset.mode; paintTicket(); }),
    on(root, 'click', '[data-sets]', (e, b) => {
      const p = selected();
      if (!p) return;
      const cap = basket(p, st.mode, 1).cap;
      st.sets = b.dataset.sets === 'max' ? Math.max(1, Math.floor(cap)) : Number(b.dataset.sets);
      const i = $('#arbSets', root);
      if (i) i.value = st.sets;
      paintTicket();
    }),
    on(root, 'input', '#arbSets', (e, i) => { st.sets = clamp(Math.floor(Number(i.value) || 0), 0, 1e7); paintTicket(); }),
    on(root, 'click', '[data-auto]', (e, b) => {
      st.auto = !st.auto;
      localStorage.setItem(AUTO_KEY, st.auto ? '1' : '0');
      b.setAttribute('aria-pressed', String(st.auto));
      b.innerHTML = `<span class="dot ${st.auto ? '' : 'off'}"></span><span>${st.auto ? 'Auto 20s' : 'Paused'}</span>`;
      startAuto();
      paintStats();
    }),
    on(root, 'click', '[data-refresh]', async (e, b) => { b.classList.add('loading'); try { await load(); } catch (err) { toastErr(err); } b.classList.remove('loading'); }),
  ];

  const unOrvs = sub('orvs', () => { if (isCurrent() && st.data) { if (!selected()) st.sel = parts()[0]?.eventId || null; paintAll(); } });
  offs.push(unOrvs);
  loadOrvs().then(() => loadMyOrvs().catch(() => null));
  await load();
  if (!isCurrent()) return () => offs.forEach((f) => f());
  startAuto();
  const ageTimer = setInterval(() => { if (st.data) { setStat('asMs', `${num(st.data.ms)} ms`, `Scanned ${ago(st.data.at)}`); els.at.textContent = `Rescan ${st.auto ? 'every 20s' : 'paused'} · last ${ago(st.data.at)}`; } }, 5000);

  return () => {
    stop();
    clearInterval(ageTimer);
    offs.forEach((f) => f());
  };
}
