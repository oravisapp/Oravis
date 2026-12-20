// Markets: live outcome books as cards or a table, catalysts, trade tape and parlay recipes, with the combo slip.
import { $, $$, esc, every, debounce } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { api, state, sub } from '../core/store.js';
import { seg, setSeg, stat, empty, skel } from '../core/ui.js';
import { setQuery } from '../core/router.js';
import { usd, cents, pct, chg, chgClass, left, ago, mult, num, dateUTC, dayLabelUTC, hhmmUTC } from '../core/format.js';
import { sparkline, areaChart } from '../core/chart.js';
import { setLegs } from '../core/slip.js';
import { toast, toastErr } from '../core/overlay.js';
import { boardCard, outcomesOf, patchPrices, wireLegs, mountSlip, mimg, legBtn, pxAttr, endLabel } from './mk-common.js';

export const title = 'Markets';

const CATS = ['All', 'Sports', 'Crypto', 'Macro', 'Tech', 'Politics', 'Culture'];
const SORTS = [['vol24', '24h Volume'], ['liquidity', 'Liquidity'], ['change', '24h Change'], ['ending', 'Ending soon']];

export default async function render(root, { query }) {
  const st = {
    view: ['cards', 'table', 'catalysts', 'trades', 'parlays'].includes(query.view) ? query.view : 'cards',
    cat: CATS.includes(query.cat) ? query.cat : 'All',
    sort: SORTS.some(([k]) => k === query.sort) ? query.sort : 'vol24',
    status: ['active', 'live', 'all'].includes(query.status) ? query.status : 'active',
    q: query.q || '',
    spot: 'mover',
  };
  let boards = [];
  let stats = state.live?.books || {};
  let trades = [];
  let parlays = [];
  const expanded = new Set();
  const cleanups = [];

  // ?slip=id:side,id:side loads a slip (from agent answers and share links)
  if (query.slip) {
    const legs = query.slip.split(',').map((x) => x.split(':')).filter(([id]) => id).map(([marketId, side]) => ({ marketId, side: Number(side) === 1 ? 1 : 0, boardId: marketId, label: 'Loading…' }));
    if (legs.length) { setLegs(legs); setQuery({ slip: null }); }
  }

  root.innerHTML = `<div class="page mk-page">
    <div class="main-side">
      <div class="stack">
        <div class="card mk-head">
          <div class="mk-head-row">
            <h1>Markets</h1>
            <span class="tag acc" title="Data source: Polymarket public order books"><span class="dot" style="width:6px;height:6px"></span>Live</span>
            <div id="viewSeg"></div>
            <span class="sp"></span>
            <div id="statusSeg">${seg([['active', 'Active'], ['live', 'In-play'], ['all', 'All']], st.status, 'data-status')}</div>
            <a class="btn white sm" href="/create">${icon('plus')} Deploy</a>
          </div>
          <div class="mk-head-row">
            <label class="search mk-search">${icon('search')}<input class="input" id="q" placeholder="Search markets…" value="${esc(st.q)}" autocomplete="off"></label>
            <div id="catSeg" class="mk-cats"></div>
            <span class="sp"></span>
            <select class="select mk-sort" id="sort" aria-label="Sort">${SORTS.map(([k, l]) => `<option value="${k}" ${k === st.sort ? 'selected' : ''}>${l}</option>`).join('')}</select>
          </div>
        </div>
        <div id="body"></div>
      </div>
      <div class="side-sticky">
        <div class="card statgrid mk-stats" id="stats"></div>
        <div class="card" id="slip"></div>
        <div class="card" id="mini"></div>
      </div>
    </div>
  </div>`;

  const body = $('#body', root);

  /* ---------------- stats card (live via SSE) */
  const paintStats = () => {
    const s = stats || {};
    $('#stats', root).innerHTML = [
      stat('24h Volume', usd(s.vol24), '', { dot: true }),
      stat('Book Liquidity', usd(s.liquidity)),
      stat('Open Interest', usd(s.openInterest)),
      stat('Active Books', `${num(s.books)} <span class="sub" style="font-family:var(--sans)">· ${num(s.boards)} boards</span>`),
    ].join('');
  };
  paintStats();
  cleanups.push(sub('tick', (l) => { if (l?.books) { stats = l.books; paintStats(); } }));

  cleanups.push(mountSlip($('#slip', root)));
  cleanups.push(wireLegs(root));

  /* ---------------- side mini: live perps marks */
  const paintMini = () => {
    const p = state.live?.perps || {};
    const coins = Object.keys(p);
    $('#mini', root).innerHTML = `<div class="ch"><span class="ic">${icon('activity')}</span><h3>Perp marks</h3><span class="sp"></span><a class="btn ghost xs" href="/hunt">Whale Hunt ${icon('arrowR')}</a></div>
      <div class="mk-marks">${coins.length ? coins.map((c) => `<div><span class="mono">${esc(c)}</span><span class="mono">${p[c].px >= 100 ? num(p[c].px, 1) : p[c].px >= 1 ? num(p[c].px, 3) : p[c].px.toPrecision(4)}</span><span class="mono ${chgClass(p[c].ch)}">${chg(p[c].ch, 2)}</span></div>`).join('') : skel(80)}</div>
      <div class="cf sub">Live marks via Hyperliquid public API</div>`;
  };
  paintMini();
  cleanups.push(sub('tick', paintMini));

  /* ---------------- filters */
  const counts = () => {
    const by = stats?.byCategory || {};
    const total = Object.values(by).reduce((a, b) => a + b, 0);
    return CATS.map((c) => [c, c, c === 'All' ? total : by[c] ?? 0]);
  };
  const paintFilters = () => {
    $('#catSeg', root).innerHTML = seg(counts(), st.cat, 'data-cat');
    const catalysts = boards.filter((b) => !b.ended && b.endDate && new Date(b.endDate) - Date.now() < 3 * 864e5 && new Date(b.endDate) > Date.now()).length;
    $('#viewSeg', root).innerHTML = seg([['cards', 'Cards'], ['table', 'Table'], ['catalysts', 'Catalysts', catalysts], ['trades', 'Trades', trades.length || null], ['parlays', 'Parlays', parlays.length || null]], st.view, 'data-view');
  };

  const filtered = () => boards.filter((b) => (st.status === 'active' ? !b.ended : st.status === 'live' ? b.live && !b.ended : true));

  /* ---------------- views */
  async function load() {
    const params = new URLSearchParams({ sort: st.sort, limit: '160' });
    if (st.cat !== 'All') params.set('category', st.cat);
    if (st.q) params.set('q', st.q);
    const r = await api(`boards?${params}`);
    boards = r.boards;
    if (r.stats) { stats = { ...stats, ...r.stats }; paintStats(); }
  }

  function spotlightPick() {
    const list = filtered().filter((b) => b.markets?.[0] && b.markets[0].prices[0] > 0.02 && b.markets[0].prices[0] < 0.98);
    if (!list.length) return null;
    if (st.spot === 'volume') return list.reduce((a, b) => (b.vol24 > a.vol24 ? b : a));
    return list.reduce((a, b) => (Math.abs(b.change24Pct || 0) > Math.abs(a.change24Pct || 0) ? b : a));
  }

  function spotlightHTML() {
    if (st.spot === 'tape') {
      return `<div class="mk-spot-tape">${trades.slice(0, 7).map((t) => `<div class="mini-row"><span class="tag ${t.side === 'BUY' ? 'acc' : 'no'}">${esc(t.side)}</span><span class="grow ellipsis">${esc(t.outcome)} · ${esc(t.title)}</span><span class="mono" style="font-size:12px">${cents(t.price)}</span><span class="mono" style="font-size:12px">${usd(t.notional)}</span><span class="mono dim" style="font-size:11px">${ago(t.ts)}</span></div>`).join('') || empty('Waiting for prints…')}</div>`;
    }
    const b = spotlightPick();
    if (!b) return empty('No active books match these filters.');
    const os = outcomesOf(b);
    const lead = b.type === 'multi' ? os.sort((x, y) => y.price - x.price)[0] : os[0];
    const m = b.markets.find((x) => x.id === lead.marketId) || b.markets[0];
    const ttl = b.type === 'binary' ? m.question : b.title;
    const yes = b.type === 'binary' ? os : [lead, { ...lead, side: 1, price: 1 - lead.price, abbr: 'NO', label: 'NO', legLabel: `${ttl} · NO` }];
    const yesNo = b.type !== 'match' && b.type !== '1x2';
    return `<div class="mk-spot-grid">
      <div>
        <div class="mcard-h" style="padding:0">${mimg(b.image)}<span class="league">${esc(b.league || b.category)}</span><span class="dim">·</span><span>${esc(endLabel(b))}</span></div>
        <a class="mk-spot-t" href="/markets/${esc(b.id)}">${esc(ttl)} <span class="dim">${icon('ext')}</span></a>
        <div class="statrow" style="--n:3;border-top:1px solid var(--line);border-bottom:1px solid var(--line);margin:14px 0">
          <div style="padding-left:0"><span class="lbl">24h Vol</span><span class="val" style="font-size:14px">${usd(b.vol24)}</span></div>
          <div><span class="lbl">Liquidity</span><span class="val" style="font-size:14px">${usd(b.liquidity)}</span></div>
          <div><span class="lbl">24h Change</span><span class="val ${chgClass(b.change24Pct)}" style="font-size:14px">${chg(b.change24Pct)}</span></div>
        </div>
        <div class="sidebtns" style="padding:0">${(yesNo ? yes : os).slice(0, 2).map((o, i) => `<div class="row" style="gap:6px"><a class="sidebtn ${i ? 'n' : 'y'}" href="${esc(m.url)}" target="_blank" rel="noopener" title="Trade on source venue"><span>${esc(yesNo ? (i ? 'NO' : 'YES') : o.abbr)}</span><span class="mono">${cents(o.price)}</span></a>${legBtn(b, o)}</div>`).join('')}</div>
      </div>
      <div class="mk-spot-chart"><div class="row" style="align-items:baseline"><span class="mk-big mono">${pct(lead.price)}</span><span class="lbl ellipsis" style="color:var(--accent);max-width:160px">${esc(b.type === 'multi' ? lead.label : yesNo ? 'YES' : lead.abbr)}</span><span class="sp"></span><span class="mono ${chgClass(b.change24Pct)}" style="font-size:12px">${chg(b.change24Pct)}</span></div><div id="spotChart" style="height:118px;margin-top:6px">${skel(118)}</div><div class="row mono dim" style="font-size:11px;margin-top:4px"><span id="spotLo">LOW —</span><span class="sp"></span><span id="spotHi">HIGH —</span></div></div>
    </div>`;
  }

  async function drawSpotChart() {
    const b = st.spot === 'tape' ? null : spotlightPick();
    const el = $('#spotChart', root);
    if (!b || !el) return;
    const os = outcomesOf(b);
    const lead = b.type === 'multi' ? os.sort((x, y) => y.price - x.price)[0] : os[0];
    try {
      const { points } = await api(`history/${encodeURIComponent(lead.token)}?range=1d`);
      if (!el.isConnected) return;
      const pts = points.map((p) => ({ t: p.t * 1000, v: p.p }));
      areaChart(el, pts, { fmt: (v) => cents(v), tfmt: (t) => dateUTC(t), color: (b.change24Pct || 0) < 0 ? 'var(--no)' : 'var(--accent)' });
      if (pts.length) {
        $('#spotLo', root).textContent = `LOW ${pct(Math.min(...pts.map((p) => p.v)))}`;
        $('#spotHi', root).textContent = `HIGH ${pct(Math.max(...pts.map((p) => p.v)))}`;
      }
    } catch { el.innerHTML = '<div class="empty" style="padding:20px">History unavailable</div>'; }
  }

  function recipeHTML() {
    const p = parlays[0];
    if (!p?.n) return `<div class="ch"><span class="lbl">3-leg RFQ recipe</span></div>${empty('Not enough liquid, uncorrelated books right now.')}`;
    return `<div class="ch"><span class="lbl">${p.n}-leg RFQ recipe</span><span class="sp"></span><span class="tag acc">${mult(p.multiplier)}</span></div>
      <div class="cb" style="display:flex;flex-direction:column;gap:12px">${p.legs.map((l) => `<a class="row" href="/markets/${esc(l.boardId)}">${mimg(l.image)}<span class="grow ellipsis" style="font-size:13.5px">${esc(l.short)}</span><span class="mono" style="font-size:12px;color:var(--accent)">${esc(l.abbr || l.sideLabel)} ${cents(l.ask)}</span></a>`).join('')}</div>
      <div class="cb" style="padding-top:0"><button class="btn white block" type="button" data-recipe="0">Load ${p.n}-Leg Slip ${icon('arrowR')}</button></div>`;
  }

  let sparkObs = null;
  const sparkCache = new Map();
  function lazySparks() {
    sparkObs?.disconnect();
    sparkObs = new IntersectionObserver((entries) => {
      for (const en of entries) {
        if (!en.isIntersecting) continue;
        const el = en.target;
        sparkObs.unobserve(el);
        const tok = el.dataset.spark;
        if (!tok) continue;
        const draw = (vals) => { el.innerHTML = sparkline(vals, { w: 140, h: 40, color: vals[vals.length - 1] >= vals[0] ? 'var(--accent)' : 'var(--no)' }); };
        if (sparkCache.has(tok)) { draw(sparkCache.get(tok)); continue; }
        api(`history/${encodeURIComponent(tok)}?range=1d`).then(({ points }) => {
          const vals = points.map((p) => p.p);
          sparkCache.set(tok, vals);
          if (el.isConnected) draw(vals);
        }).catch(() => {});
      }
    }, { rootMargin: '200px' });
    for (const el of $$('[data-spark]', body)) sparkObs.observe(el);
  }
  cleanups.push(() => sparkObs?.disconnect());

  function paintCards() {
    const list = filtered();
    const cards = list.map((b) => boardCard(b, expanded.has(b.id))).join('');
    body.innerHTML = `<div class="mk-top">
        <div class="card mk-spot"><div class="ch"><span class="dot"></span><span class="lbl" style="color:var(--text-2)">Market spotlight</span><span class="sp"></span>${seg([['mover', '24h Mover'], ['volume', 'Top Volume'], ['tape', 'Live Tape']], st.spot, 'data-spot')}</div><div class="cb" id="spot">${spotlightHTML()}</div></div>
        <div class="card mk-recipe" id="recipe">${recipeHTML()}</div>
      </div>
      <div class="mk-grid">${cards || `<div class="card">${empty(st.q ? `No live book matches “${esc(st.q)}”.` : 'No books in this view right now.')}</div>`}</div>
      <div class="sub center mt16">Outcome books: Polymarket public order books, streamed live · ${num(list.length)} boards shown</div>`;
    drawSpotChart();
    lazySparks();
  }

  function paintTable() {
    const list = filtered();
    body.innerHTML = `<div class="card"><div class="tbl-wrap"><table class="tbl"><thead><tr><th>Market</th><th>Category</th><th class="r">Leading</th><th class="r">24h</th><th class="r">24h Vol</th><th class="r">Liquidity</th><th class="r">Ends</th><th></th></tr></thead><tbody>
      ${list.map((b) => {
        const os = outcomesOf(b).sort((x, y) => y.price - x.price);
        const o = b.type === 'binary' ? outcomesOf(b)[0] : os[0];
        return `<tr><td><a class="row" href="/markets/${esc(b.id)}" style="min-width:240px">${mimg(b.image)}<span class="ellipsis" style="max-width:360px">${esc(b.type === 'binary' ? b.markets[0].question : b.title)}</span></a></td><td><span class="tag">${esc(b.league || b.category)}</span></td><td class="r m nowrap">${esc(o.abbr === 'YES' && b.type === 'multi' ? o.label : o.abbr)} <span ${pxAttr(o)}>${cents(o.price)}</span></td><td class="r m ${chgClass(b.change24Pct)}">${chg(b.change24Pct)}</td><td class="r m">${usd(b.vol24)}</td><td class="r m">${usd(b.liquidity)}</td><td class="r m nowrap">${b.live && !b.ended ? '<span class="tag acc">LIVE</span>' : esc(endLabel(b))}</td><td>${legBtn(b, o)}</td></tr>`;
      }).join('') || `<tr><td colspan="8">${empty('No books in this view.')}</td></tr>`}
    </tbody></table></div></div>`;
  }

  function paintCatalysts() {
    const now = Date.now();
    const list = filtered().filter((b) => b.endDate && new Date(b.endDate) > now).sort((a, b) => new Date(a.endDate) - new Date(b.endDate)).slice(0, 60);
    const groups = {};
    for (const b of list) {
      const key = `${dayLabelUTC(b.endDate)} · UTC`;
      (groups[key] ||= []).push(b);
    }
    body.innerHTML = Object.keys(groups).length ? Object.entries(groups).map(([day, bs]) => `<div class="card mt0" style="margin-bottom:14px"><div class="ch"><span class="ic">${icon('calendar')}</span><h3>${esc(day)}</h3><span class="sp"></span><span class="tag">${bs.length} resolving</span></div>
      ${bs.map((b) => {
        const os = outcomesOf(b).sort((x, y) => y.price - x.price);
        const o = b.type === 'binary' ? outcomesOf(b)[0] : os[0];
        return `<a class="mini-row" href="/markets/${esc(b.id)}" style="padding:11px 16px">${mimg(b.image)}<span class="grow ellipsis">${esc(b.type === 'binary' ? b.markets[0].question : b.title)}</span><span class="mono muted" style="font-size:12px">${esc(o.abbr === 'YES' && b.type === 'multi' ? o.label : o.abbr)} ${cents(o.price)}</span><span class="mono dim" style="font-size:12px;min-width:150px;text-align:right;white-space:nowrap">${esc(hhmmUTC(b.endDate))} · ${esc(left(b.endDate))}</span></a>`;
      }).join('')}</div>`).join('') : `<div class="card">${empty('No books resolve soon in this view.')}</div>`;
  }

  function paintTrades() {
    body.innerHTML = `<div class="card"><div class="ch"><span class="dot"></span><h3>Live trade tape</h3><span class="hint">Latest fills on the source books · refreshes every 5s</span></div><div class="tbl-wrap"><table class="tbl"><thead><tr><th>Time</th><th>Side</th><th>Market</th><th>Outcome</th><th class="r">Price</th><th class="r">Size</th><th class="r">Notional</th><th>Trader</th></tr></thead><tbody>
      ${trades.map((t) => `<tr><td class="m dim nowrap">${esc(ago(t.ts))}</td><td><span class="tag ${t.side === 'BUY' ? 'acc' : 'no'}">${esc(t.side)}</span></td><td><span class="row">${t.icon ? `<img class="mimg sm" src="${esc(t.icon)}" alt="" loading="lazy">` : ''}<span class="ellipsis" style="max-width:300px">${esc(t.title)}</span></span></td><td>${esc(t.outcome)}</td><td class="r m">${cents(t.price)}</td><td class="r m">${num(t.size, 0)}</td><td class="r m">${usd(t.notional)}</td><td class="m dim priv"><span title="${esc(t.wallet)}">${esc(t.name || `${t.wallet.slice(0, 6)}…${t.wallet.slice(-4)}`)}</span></td></tr>`).join('') || `<tr><td colspan="8">${empty('Waiting for prints…')}</td></tr>`}
    </tbody></table></div></div>`;
  }

  function paintParlays() {
    body.innerHTML = parlays.length ? `<div class="grid g3">${parlays.map((p, i) => `<div class="card"><div class="ch"><span class="lbl">${p.n}-leg recipe</span><span class="sp"></span><span class="tag acc">${mult(p.multiplier)}</span></div>
      <div class="cb col" style="gap:12px">${p.legs.map((l) => `<a class="row" href="/markets/${esc(l.boardId)}">${mimg(l.image)}<span class="grow ellipsis" style="font-size:13.5px">${esc(l.short)}</span><span class="mono" style="font-size:12px;color:var(--accent)">${esc(l.abbr || l.sideLabel)} ${cents(l.ask)}</span></a>`).join('')}</div>
      <div class="cf"><span class="sub">Implied ${pct(p.impliedProb, 1)} · fair ${mult(p.fairMultiplier)}</span><span class="sp"></span><button class="btn sm white" type="button" data-recipe="${i}">Load slip</button></div></div>`).join('')}</div>
      <div class="sub mt12">Recipes pick liquid books from different events (uncorrelated), priced at the live asks.</div>` : `<div class="card">${empty('Not enough liquid books for parlays right now.')}</div>`;
  }

  function paint() {
    paintFilters();
    if (st.view === 'cards') paintCards();
    else if (st.view === 'table') paintTable();
    else if (st.view === 'catalysts') paintCatalysts();
    else if (st.view === 'trades') paintTrades();
    else paintParlays();
  }

  async function loadParlays() {
    const out = await Promise.all([3, 2, 4].map((n) => api(`parlay?n=${n}`).catch(() => null)));
    parlays = out.filter((p) => p?.n);
  }
  async function loadTrades() {
    const r = await api('trades?min=50');
    trades = r.trades;
  }

  body.innerHTML = `<div class="mk-top"><div class="card">${skel(220)}</div><div class="card">${skel(220)}</div></div><div class="mk-grid">${Array.from({ length: 6 }, () => `<div class="card pad">${skel(160)}</div>`).join('')}</div>`;
  try {
    await Promise.all([load(), loadParlays(), loadTrades().catch(() => {})]);
  } catch (e) {
    body.innerHTML = `<div class="card">${empty(`Could not load live books: ${esc(e.message)}`, 'alert')}</div>`;
  }
  if (!root.isConnected) return () => cleanups.forEach((c) => c());
  paint();

  /* ---------------- events */
  const reload = async () => {
    try { await load(); paint(); } catch (e) { toastErr(e); }
  };
  root.addEventListener('click', (e) => {
    const t = e.target.closest('button');
    if (!t) return;
    if (t.dataset.view) {
      st.view = t.dataset.view;
      setQuery({ view: st.view === 'cards' ? null : st.view });
      paint();
    } else if (t.dataset.cat) {
      st.cat = t.dataset.cat;
      setQuery({ cat: st.cat === 'All' ? null : st.cat });
      reload();
    } else if (t.dataset.status) {
      st.status = t.dataset.status;
      setSeg(root, 'data-status', st.status);
      setQuery({ status: st.status === 'active' ? null : st.status });
      paint();
    } else if (t.dataset.spot) {
      st.spot = t.dataset.spot;
      setSeg(root, 'data-spot', st.spot);
      $('#spot', root).innerHTML = spotlightHTML();
      drawSpotChart();
    } else if (t.dataset.recipe !== undefined) {
      const p = parlays[Number(t.dataset.recipe)];
      if (p) {
        setLegs(p.legs.map((l) => ({ marketId: l.marketId, side: l.side, boardId: l.boardId, label: `${l.short} · ${l.sideLabel}`, price: l.ask })));
        toast(`${p.n}-leg slip loaded`);
        if (matchMedia('(max-width: 1180px)').matches) $('#slip', root).scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    } else if (t.dataset.expand) {
      expanded.add(t.dataset.expand);
      const b = boards.find((x) => x.id === t.dataset.expand);
      if (b && (b.outcomes || 0) > b.markets.length) {
        t.classList.add('loading');
        api(`markets/${encodeURIComponent(b.id)}`).then((r) => {
          if (r.board?.markets) Object.assign(b, { markets: r.board.markets });
          const card = t.closest('.mk-card');
          if (card) card.outerHTML = boardCard(b, true);
        }).catch(toastErr);
      } else {
        const card = t.closest('.mk-card');
        if (card && b) card.outerHTML = boardCard(b, true);
      }
    } else if (t.dataset.collapse) {
      expanded.delete(t.dataset.collapse);
      const b = boards.find((x) => x.id === t.dataset.collapse);
      const card = t.closest('.mk-card');
      if (card && b) card.outerHTML = boardCard(b, false);
    }
  });
  $('#sort', root).addEventListener('change', (e) => { st.sort = e.target.value; setQuery({ sort: st.sort === 'vol24' ? null : st.sort }); reload(); });
  const onQ = debounce((v) => { st.q = v.trim(); setQuery({ q: st.q || null }); reload(); }, 300);
  $('#q', root).addEventListener('input', (e) => onQ(e.target.value));

  /* ---------------- live refresh */
  cleanups.push(every(12000, async () => {
    const params = new URLSearchParams({ sort: st.sort, limit: '160' });
    if (st.cat !== 'All') params.set('category', st.cat);
    if (st.q) params.set('q', st.q);
    const r = await api(`boards?${params}`);
    const fresh = new Map(r.boards.map((b) => [b.id, b]));
    // keep expanded full outcome lists, refresh prices everywhere
    for (const b of boards) {
      const f = fresh.get(b.id);
      if (f && !expanded.has(b.id)) Object.assign(b, f);
      else if (f) Object.assign(b, { ...f, markets: b.markets.map((m) => f.markets.find((x) => x.id === m.id) || m) });
    }
    patchPrices(body, r.boards);
    paintFilters();
  }, false));
  cleanups.push(every(5000, async () => {
    if (st.view !== 'trades' && st.spot !== 'tape') return;
    await loadTrades();
    if (st.view === 'trades') paintTrades();
    else if ($('#spot', root)) $('#spot', root).innerHTML = spotlightHTML();
  }, false));
  cleanups.push(every(60000, async () => { await loadParlays(); if (st.view === 'cards' && $('#recipe', root)) $('#recipe', root).innerHTML = recipeHTML(); if (st.view === 'parlays') paintParlays(); }, false));

  return () => cleanups.forEach((c) => c());
}
