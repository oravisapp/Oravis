// Market detail: outcomes, live price history, live order book, rules and related markets in the same event.
import { $, $$, esc, every } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { api, state, sub } from '../core/store.js';
import { seg, setSeg, stat, empty, skel } from '../core/ui.js';
import { usd, cents, pct, chg, chgClass, num, dateUTC, ago } from '../core/format.js';
import { areaChart } from '../core/chart.js';
import { outcomesOf, patchPrices, wireLegs, mountSlip, mimg, legBtn, pxAttr, endLabel } from './mk-common.js';

let docTitle = 'Market';
export const title = () => docTitle;

const RANGES = [['1h', '1H'], ['6h', '6H'], ['1d', '1D'], ['1w', '1W'], ['1m', '1M']];

export default async function render(root, { params, isCurrent }) {
  const id = params.id;
  const cleanups = [];
  root.innerHTML = `<div class="page"><div class="main-side"><div class="stack"><div class="card pad">${skel(90)}</div><div class="card pad">${skel(260)}</div></div><div class="stack"><div class="card pad">${skel(140)}</div></div></div></div>`;

  let data;
  try {
    data = await api(`markets/${encodeURIComponent(id)}`);
  } catch (e) {
    if (!isCurrent()) return;
    root.innerHTML = `<div class="page"><div class="card">${empty(e.status === 404 ? 'This market is not live anymore or does not exist.' : `Could not load this market: ${esc(e.message)}`, 'alert')}<div class="center" style="padding-bottom:24px"><a class="btn" href="/markets">${icon('arrowL')} Back to markets</a></div></div></div>`;
    return;
  }
  if (!isCurrent()) return;

  let { board, market, event } = data;
  if (!board) board = { type: market.yesNo ? 'binary' : 'match', id: market.id, title: market.question, image: market.image, markets: [market], vol24: market.vol24, liquidity: market.liquidity, endDate: market.endDate, category: market.category, league: market.league };
  const outs = () => {
    const o = outcomesOf(board);
    return board.type === 'multi' ? o.sort((a, b) => b.price - a.price) : o;
  };
  let sel = outs().find((o) => o.marketId === market.id) || outs()[0];
  let range = '1d';
  const headline = board.type === 'binary' ? market.question : board.title;
  docTitle = headline;
  document.title = `${headline} · Oravis`;

  const props = (event?.markets || []).filter((m) => !board.markets.some((x) => x.id === m.id) && !m.ended);
  const groups = {};
  for (const m of props) (groups[(m.sportsType || 'other').replace(/_/g, ' ')] ||= []).push(m);

  root.innerHTML = `<div class="page">
    <div style="margin-bottom:12px"><a class="btn ghost sm" href="/markets" style="padding-left:0">${icon('arrowL')} Markets</a></div>
    <div class="main-side">
      <div class="stack">
        <div class="card md-head">
          ${mimg(board.image, 'lg')}
          <div class="grow">
            <div class="md-meta"><span class="tag">${esc(board.league || board.category || 'Market')}</span>${board.live && !board.ended ? `<span class="tag acc">LIVE${board.score ? ` ${esc(board.score)}` : ''}</span>` : ''}<span>${esc(endLabel(board))}</span>${board.endDate ? `<span class="dim">·</span><span>${board.category === 'Sports' ? 'Start' : 'Ends'} ${esc(dateUTC(board.endDate))}</span>` : ''}</div>
            <h1>${esc(headline)}</h1>
            <div class="md-meta"><span>${usd(board.vol24)} 24h Vol</span><span class="dim">·</span><span>${usd(board.liquidity)} Liquidity</span>${Number.isFinite(board.change24Pct) && board.change24Pct ? `<span class="dim">·</span><span class="${chgClass(board.change24Pct)}">${chg(board.change24Pct)} 24h</span>` : ''}<span class="sp"></span><a class="btn sm" href="${esc(market.url)}" target="_blank" rel="noopener">Trade on source venue ${icon('ext')}</a></div>
          </div>
        </div>

        <div class="card">
          <div class="ch"><span class="ic">${icon('activity')}</span><h3 id="chartTitle"></h3><span class="sp"></span>${seg(RANGES, range, 'data-range')}</div>
          <div class="cb"><div class="row" style="align-items:baseline;gap:10px"><span class="mk-big mono" id="selPx"></span><span class="lbl" id="selLbl" style="color:var(--accent)"></span><span class="sp"></span><span class="mono" id="rangeChg" style="font-size:12.5px"></span></div><div id="chart" style="height:280px;margin-top:8px">${skel(280)}</div></div>
        </div>

        <div class="card"><div class="ch"><span class="ic">${icon('list')}</span><h3>Outcomes</h3><span class="hint" style="margin-left:4px">${outs().length} · tap one to chart it</span><span class="sp"></span><span class="sub hide-s">+ adds a leg to your combo slip</span></div><div class="md-outs" id="outs"></div></div>

        ${market.description || event?.description ? `<div class="card"><div class="ch"><span class="ic">${icon('book')}</span><h3>Rules</h3></div><div class="cb"><div class="md-desc">${esc(market.description || event.description)}</div>${market.resolutionSource ? `<div class="sub mt12">Resolution source: <a href="${esc(market.resolutionSource)}" target="_blank" rel="noopener" style="text-decoration:underline">${esc(market.resolutionSource)}</a></div>` : ''}</div></div>` : ''}

        ${props.length ? `<div class="card"><div class="ch"><span class="ic">${icon('layers')}</span><h3>More markets in this event</h3><span class="tag">${props.length}</span></div>
          ${Object.entries(groups).map(([g, ms]) => `<details class="md-props"><summary><b style="font-weight:500;text-transform:capitalize">${esc(g)}</b><span class="tag">${ms.length}</span><span class="sp"></span>${icon('chev')}</summary>${ms.slice(0, 40).map((m) => `<a class="mini-row" href="/markets/${esc(m.id)}" style="padding:9px 16px"><span class="grow ellipsis">${esc(m.question)}</span><span class="mono" style="font-size:12px">${esc(m.yesNo ? 'YES' : m.outcomes[0])} ${cents(m.prices[0])}</span><span class="mono dim" style="font-size:11px;width:70px;text-align:right">${usd(m.vol24)}</span></a>`).join('')}</details>`).join('')}
        </div>` : ''}
      </div>

      <div class="side-sticky">
        <div class="card statgrid" style="min-width:0" id="mstats"></div>
        <div class="card"><div class="ch"><span class="ic">${icon('book')}</span><h3>Order book</h3><span class="hint ellipsis" id="bookLbl" style="max-width:150px"></span><span class="sp"></span><span class="dot" title="Live"></span></div><div class="book" id="book">${skel(200)}</div></div>
        <div class="card" id="slip"></div>
        <div class="card" id="tape"></div>
      </div>
    </div>
  </div>`;

  cleanups.push(wireLegs(root));
  cleanups.push(mountSlip($('#slip', root)));

  const paintOuts = () => {
    $('#outs', root).innerHTML = outs().map((o) => `<div class="orow ${o.marketId === sel.marketId && o.side === sel.side ? 'sel' : ''}" data-sel="${esc(o.marketId)}:${o.side}">${o.img ? mimg(o.img) : ''}<span class="on"><span class="ellipsis">${esc(o.label)}</span></span><span class="pct" ${pxAttr(o)} data-fmt="pct">${pct(o.price)}</span><a class="px" href="${esc(market.url)}" target="_blank" rel="noopener" title="Trade on source venue" ${pxAttr(o)}>${cents(o.price)}</a>${legBtn(board, o)}<span class="ob" style="width:${Math.min(100, o.price * 100).toFixed(1)}%" data-w="${esc(o.marketId)}:${o.side}"></span></div>`).join('');
  };

  const selMarket = () => board.markets.find((m) => m.id === sel.marketId) || market;
  const paintStats = () => {
    const m = selMarket();
    $('#mstats', root).innerHTML = [
      stat('24h Volume', usd(m.vol24 ?? board.vol24), '', { dot: true }),
      stat('Liquidity', usd(m.liquidity ?? board.liquidity)),
      stat('Open Interest', usd(m.openInterest ?? event?.openInterest)),
      stat('Spread', Number.isFinite(m.spread) ? cents(m.spread) : '—', Number.isFinite(m.bestBid) ? `${cents(m.bestBid)} / ${cents(m.bestAsk)}` : ''),
    ].join('');
  };

  const paintSelHead = () => {
    $('#chartTitle', root).textContent = sel.label;
    $('#selPx', root).textContent = pct(sel.price, 1);
    $('#selLbl', root).textContent = board.type === 'binary' ? sel.label : board.type === 'multi' ? 'YES' : sel.abbr;
    $('#bookLbl', root).textContent = sel.label;
  };

  async function drawChart() {
    const el = $('#chart', root);
    try {
      const { points } = await api(`history/${encodeURIComponent(sel.token)}?range=${range}`);
      if (!el.isConnected) return;
      const pts = points.map((p) => ({ t: p.t * 1000, v: p.p }));
      const up = pts.length > 1 ? pts[pts.length - 1].v >= pts[0].v : true;
      areaChart(el, pts, { fmt: (v) => cents(v), tfmt: (t) => dateUTC(t), color: up ? 'var(--accent)' : 'var(--no)' });
      const rc = $('#rangeChg', root);
      if (pts.length > 1) {
        const d = (pts[pts.length - 1].v - pts[0].v) * 100;
        rc.className = `mono ${d > 0 ? 'up' : d < 0 ? 'down' : 'muted'}`;
        rc.textContent = `${d > 0 ? '+' : ''}${d.toFixed(1)}¢ · ${RANGES.find(([k]) => k === range)[1]}`;
      } else rc.textContent = '';
    } catch {
      el.innerHTML = '<div class="empty" style="height:100%;justify-content:center">Price history is unavailable for this outcome.</div>';
    }
  }

  async function drawBook() {
    const el = $('#book', root);
    let b;
    try { b = await api(`book/${encodeURIComponent(sel.token)}`); } catch { el.innerHTML = empty('Order book unavailable.'); return; }
    if (!el.isConnected) return;
    const asks = [...(b.asks || [])].sort((x, y) => x.p - y.p).slice(0, 8).reverse();
    const bids = [...(b.bids || [])].sort((x, y) => y.p - x.p).slice(0, 8);
    const max = Math.max(1, ...asks.map((l) => l.s), ...bids.map((l) => l.s));
    let cumA = 0;
    const askRows = asks.map((l) => ({ ...l })).reverse().map((l) => { cumA += l.s; return { ...l, cum: cumA }; }).reverse();
    let cumB = 0;
    const bidRows = bids.map((l) => { cumB += l.s; return { ...l, cum: cumB }; });
    const row = (l, cls) => `<div class="lv ${cls}"><span>${cents(l.p)}</span><span>${num(l.s, 0)}</span><span>${usd(l.s * l.p)}</span><i class="depth" style="width:${((l.s / max) * 100).toFixed(1)}%"></i></div>`;
    const bestA = asks[asks.length - 1]?.p;
    const bestB = bids[0]?.p;
    el.innerHTML = asks.length || bids.length
      ? `<div class="hd"><span>Price</span><span>Shares</span><span>Value</span></div>${askRows.map((l) => row(l, 'a')).join('')}<div class="mid"><span>${Number.isFinite(bestA) && Number.isFinite(bestB) ? `Mid ${cents((bestA + bestB) / 2)}` : 'One-sided book'}</span><span>${Number.isFinite(bestA) && Number.isFinite(bestB) ? `Spread ${cents(bestA - bestB)}` : ''}</span></div>${bidRows.map((l) => row(l, 'b')).join('')}<div class="sub" style="padding:8px 12px">Updated ${esc(ago(b.ts || Date.now()))} · source order book</div>`
      : empty('No resting orders on this outcome.');
  }

  async function drawTape() {
    const el = $('#tape', root);
    let trades = [];
    try { trades = (await api('trades?min=0')).trades; } catch { /* ignore */ }
    if (!el.isConnected) return;
    const slugs = new Set([market.eventSlug, event?.slug, ...board.markets.map((m) => m.slug)].filter(Boolean));
    const mine = trades.filter((t) => slugs.has(t.eventSlug) || slugs.has(t.slug)).slice(0, 10);
    el.innerHTML = `<div class="ch"><span class="ic">${icon('wave')}</span><h3>Recent fills</h3><span class="sp"></span><span class="tag">${mine.length}</span></div>${mine.length ? `<div>${mine.map((t) => `<div class="mini-row" style="padding:8px 14px"><span class="tag ${t.side === 'BUY' ? 'acc' : 'no'}">${esc(t.side)}</span><span class="grow ellipsis">${esc(t.outcome)}</span><span class="mono" style="font-size:12px">${cents(t.price)}</span><span class="mono" style="font-size:12px">${usd(t.notional)}</span><span class="mono dim" style="font-size:11px">${esc(ago(t.ts))}</span></div>`).join('')}</div>` : `<div class="empty" style="padding:22px">No fills in the latest global tape for this event. It refreshes every 10s.</div>`}`;
  }

  paintOuts();
  paintStats();
  paintSelHead();
  drawChart();
  drawBook();
  drawTape();

  root.addEventListener('click', (e) => {
    const r = e.target.closest('[data-range]');
    if (r) {
      range = r.dataset.range;
      setSeg(root, 'data-range', range);
      $('#chart', root).innerHTML = skel(280);
      drawChart();
      return;
    }
    const row = e.target.closest('[data-sel]');
    if (row && !e.target.closest('a,button')) {
      const [mid, side] = row.dataset.sel.split(':');
      const o = outs().find((x) => x.marketId === mid && x.side === Number(side));
      if (!o || (o.marketId === sel.marketId && o.side === sel.side)) return;
      sel = o;
      for (const x of $$('[data-sel]', root)) x.classList.toggle('sel', x === row);
      paintSelHead();
      paintStats();
      $('#chart', root).innerHTML = skel(280);
      $('#book', root).innerHTML = skel(200);
      drawChart();
      drawBook();
    }
  });

  cleanups.push(every(3000, drawBook, false));
  cleanups.push(every(10000, drawTape, false));
  cleanups.push(every(15000, async () => {
    const r = await api(`markets/${encodeURIComponent(id)}`);
    if (!r.board) return;
    board = r.board;
    market = r.market || market;
    const fresh = outs().find((o) => o.marketId === sel.marketId && o.side === sel.side);
    if (fresh) sel = fresh;
    patchPrices(root, [board]);
    paintStats();
    $('#selPx', root).textContent = pct(sel.price, 1);
  }, false));

  return () => cleanups.forEach((c) => c());
}
