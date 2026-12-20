// Maker Arena: live book roster (spread and depth near mid) and a three-engine quote auction for a 2–5 leg slip.
import { $, esc, every, on } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { api } from '../core/store.js';
import { pageHead, stat, seg, setSeg, empty, skelRows } from '../core/ui.js';
import { usd, cents, pct, mult, num, ago, clamp } from '../core/format.js';
import { mimg } from '../core/blocks.js';
import { slipLegs, setLegs, onSlip } from '../core/slip.js';
import { toast } from '../core/overlay.js';

export const title = 'Maker Arena';

// Mid prices are a fair reference, not a fill: rank only the executable engines, keep mid as the benchmark.
const ranked = (q) => {
  const all = q?.quotes || [];
  const exec = all.filter((x) => x.id !== 'mid').sort((a, b) => b.payout - a.payout);
  return { exec, ref: all.find((x) => x.id === 'mid') || null, best: exec[0] || null, second: exec[1] || null };
};

const STAKES = [25, 100, 250, 500];
const ENGINE = {
  mid: { ic: 'scale', how: 'Multiplies each leg’s live mid price. The fair reference: what the slip is worth with no spread paid.' },
  tob: { ic: 'bolt', how: 'Multiplies each leg’s best ask. What an instant taker fill of one share per leg costs right now.' },
  walk: { ic: 'layers', how: 'Walks each ask ladder for your stake and uses the volume-weighted fill. Prices in depth and slippage.' },
};
const COLS = [
  ['title', 'Book', ''],
  ['mid', 'Mid', 'r'],
  ['ba', 'Bid / ask', 'r'],
  ['spread', 'Spread', 'r'],
  ['depth', 'Depth ±2¢', ''],
  ['levels', 'Levels', 'r'],
  ['vol24', '24h vol', 'r'],
];

export default async function render(root, { isCurrent }) {
  const st = {
    roster: null,
    rErr: '',
    all: false,
    sort: 'vol24',
    dir: -1,
    src: slipLegs().length >= 2 ? 'slip' : 'n3',
    stake: 100,
    suggested: { n2: null, n3: null },
    quote: null,
    qErr: '',
    quoting: false,
    lastQ: 0,
  };

  root.innerHTML = `<div class="page bpage mka">
    ${pageHead({
      icon: 'bank',
      title: 'Maker Arena',
      tabs: '<span class="tag v mka-eng hide-s">3 quote engines</span>',
      actions: `<button class="icon-btn" type="button" data-refresh aria-label="Refresh">${icon('refresh')}</button>`,
      desc: 'Competing quote engines price your slip from live order books · roster ranks the deepest, tightest books',
      stats: [
        stat('Books on roster', '—', '—', { id: 'msBooks', dot: true }),
        stat('Depth within ±2¢', '—', '—', { id: 'msDepth' }),
        stat('Best quote', '—', '—', { id: 'msBest' }),
        stat('Quote latency', '—', '—', { id: 'msLat' }),
      ].join(''),
    })}
    <div class="main-side wide-side">
      <div class="stack">
        <div class="card" id="mkaRoster">${skelRows(8, 26)}</div>
        <div class="card" id="mkaEngines"></div>
      </div>
      <div class="side-sticky"><div class="card" id="mkaArena">
        <div class="ch"><span class="dot"></span><h3 class="grow">Live 3-engine quote auction</h3><span class="tag v" id="mkaLegsN">RFQ</span></div>
        <div class="cb col gap12">
          ${seg([['slip', 'My slip', slipLegs().length], ['n2', '2-leg'], ['n3', '3-leg']], st.src, 'data-src').replace('class="seg"', 'class="seg b-modes"')}
          <div class="field"><label>Notional stake <small>USDC</small></label>
            <div class="b-stake"><span class="mono dim">$</span><input id="mkaStake" type="number" min="1" max="100000" step="1" inputmode="decimal" value="${esc(st.stake)}" aria-label="Stake in USDC"><span class="mono dim">USDC</span></div>
            <div class="b-presets mt8">${STAKES.map((v) => `<button type="button" class="btn sm ${st.stake === v ? 'acc' : ''}" data-stake="${v}">$${v}</button>`).join('')}</div>
          </div>
          <div class="col gap12" id="mkaBody">${skelRows(6)}</div>
        </div>
      </div></div>
    </div>
  </div>`;

  const els = { roster: $('#mkaRoster', root), engines: $('#mkaEngines', root), arena: $('#mkaArena', root) };
  const setStat = (id, val, sub) => {
    const n = $(`#${id}`, root);
    if (!n) return;
    n.querySelector('.val').innerHTML = val;
    n.querySelector('.sub').innerHTML = sub;
  };

  /* ---------------------------------------------------------- roster */
  const sortVal = (r, k) => ({
    title: r.title.toLowerCase(), mid: r.mid, ba: r.ask ?? 9, spread: r.spread ?? 9, depth: r.bidDepth + r.askDepth, levels: r.levels, vol24: r.vol24,
  })[k];
  const paintRoster = () => {
    const head = `<div class="ch"><span class="ic">${icon('bank')}</span><div class="grow"><h3>Live book roster</h3><div class="hint">Most active outcome books · resting depth within ±2¢ of mid · click a column to sort</div></div><span class="tag hide-s"><span class="dot" style="width:6px;height:6px"></span>${num(st.roster?.length || 0)} books</span></div>`;
    if (!st.roster) { els.roster.innerHTML = head + (st.rErr ? empty(`Could not load the roster: ${esc(st.rErr)}`, 'alert') : skelRows(8, 26)); return; }
    if (!st.roster.length) { els.roster.innerHTML = head + empty('No two-sided books are live right now.', 'bank'); return; }
    const list = [...st.roster].sort((a, b) => {
      const x = sortVal(a, st.sort);
      const y = sortVal(b, st.sort);
      return (x > y ? 1 : x < y ? -1 : 0) * st.dir;
    });
    const maxD = Math.sqrt(Math.max(...st.roster.map((r) => Math.max(r.bidDepth, r.askDepth)), 1));
    const w = (d) => ((Math.sqrt(Math.max(0, d)) / maxD) * 100).toFixed(1);
    els.roster.innerHTML = `${head}
      <div class="mka-th">${COLS.map(([k, l, cls]) => `<button type="button" class="${cls} ${st.sort === k ? 'on' : ''}" data-col="${k}">${l}${st.sort === k ? icon(st.dir < 0 ? 'down' : 'up') : ''}</button>`).join('')}</div>
      ${list.slice(0, st.all || !matchMedia('(max-width: 900px)').matches ? list.length : 6).map((r) => `<a class="mka-tr" href="/markets/${esc(r.boardId)}">
        <span class="mka-bk">${mimg(r.image)}<span class="col gap4" style="min-width:0"><span class="ellipsis">${esc(r.title)}</span><span class="sub mono">${esc(r.league || r.category || '')}</span></span></span>
        <span class="r mono" data-l="Mid">${cents(r.mid)}</span>
        <span class="r mono" data-l="Bid / ask"><span class="up">${r.bid != null ? cents(r.bid) : '—'}</span> <span class="dim">/</span> <span class="down">${r.ask != null ? cents(r.ask) : '—'}</span></span>
        <span class="r mono" data-l="Spread">${r.spread != null ? `${(r.spread * 100).toFixed(1)}¢ <span class="dim" title="Spread as a share of mid">${pct(r.spread / Math.max(r.mid, 0.001), 1)}</span>` : '<span class="warn">one-sided</span>'}</span>
        <span class="mka-dp" data-l="Depth ±2¢"><span class="mka-db"><i class="b" style="width:${w(r.bidDepth)}%"></i></span><span class="mka-db a"><i class="a" style="width:${w(r.askDepth)}%"></i></span><span class="mono sub">${usd(r.bidDepth)} / ${usd(r.askDepth)}</span></span>
        <span class="r mono dim" data-l="Levels">${num(r.levels)}</span>
        <span class="r mono" data-l="24h vol">${usd(r.vol24)}</span>
      </a>`).join('')}
      ${!st.all && matchMedia('(max-width: 900px)').matches && list.length > 6 ? `<div class="cf"><button class="btn block" type="button" data-all>Show all ${num(list.length)} books</button></div>` : ''}
      <div class="cf"><span class="sub">Outcome books: Polymarket public order books. Depth is the dollar value resting within 2¢ of mid on each side of the YES book.</span></div>`;
  };

  /* ---------------------------------------------------------- engines explainer */
  const paintEngines = () => {
    const q = st.quote;
    const byId = Object.fromEntries((q?.quotes || []).map((x) => [x.id, x]));
    const best = ranked(q).best?.id;
    els.engines.innerHTML = `<div class="ch"><span class="ic">${icon('cpu')}</span><div class="grow"><h3>Quote engines</h3><div class="hint">Each engine prices the same basket from the same live books, differently</div></div></div>
      <div class="cb"><div class="mka-eg">${['mid', 'tob', 'walk'].map((id) => {
        const x = byId[id];
        return `<div class="box mka-ec${id === best ? ' best' : ''}">
          <div class="row"><span class="mka-ei">${icon(ENGINE[id].ic)}</span><b>${esc(x?.name || { mid: 'Mid-Implied Fair', tob: 'Top-of-Book Taker', walk: 'Depth-Walked VWAP' }[id])}</b><span class="sp"></span>${id === best ? '<span class="tag acc">Best</span>' : ''}</div>
          <p class="sub">${esc(ENGINE[id].how)}</p>
          <div class="mka-em"><span><span class="lbl">Mult</span><b class="mono">${x ? mult(x.multiplier) : '—'}</b></span><span><span class="lbl">Payout</span><b class="mono">${x ? usd(x.payout, 2) : '—'}</b></span><span><span class="lbl">Latency</span><b class="mono">${x ? `${num(x.latencyMs)}ms` : '—'}</b></span></div>
        </div>`;
      }).join('')}</div>
      <div class="notice mt12">${icon('info')}<div>Quotes are indicative and computed live from public books. Filling or settling a quote needs Oravis maker contracts, which are <b>coming soon</b>; until then every leg trades on its source venue.</div></div></div>`;
  };

  /* ---------------------------------------------------------- arena */
  const basketLegs = () => {
    if (st.src === 'slip') return slipLegs().map((l) => ({ marketId: l.marketId, side: Number(l.side) === 1 ? 1 : 0, label: l.label, price: l.price }));
    const p = st.suggested[st.src];
    return (p?.legs || []).map((l) => ({ marketId: l.marketId, side: l.side, label: `${l.short} · ${l.sideLabel}`, price: l.ask, image: l.image, boardId: l.boardId }));
  };
  const paintArena = () => {
    const legs = basketLegs();
    const q = st.quote;
    const n = slipLegs().length;
    const ql = q?.legs || [];
    const { exec, ref, best, second } = ranked(q);
    const implied = ql.length ? ql.reduce((p, l) => p * l.price, 1) : null;
    const srcBtn = $('[data-src="slip"]', els.arena);
    if (srcBtn) srcBtn.innerHTML = `My slip<span class="ct">${n}</span>`;
    for (const b of els.arena.querySelectorAll('[data-stake]')) b.classList.toggle('acc', Number(b.dataset.stake) === st.stake);
    $('#mkaLegsN', els.arena).textContent = q ? `${num(ql.length)} legs` : 'RFQ';
    $('#mkaBody', els.arena).innerHTML = `
        <div class="box mka-basket">
          <div class="row mka-bh"><span class="lbl">Basket · ${num(legs.length)} legs</span><span class="sp"></span><span class="sub mono">${implied != null ? `${pct(implied, 1)} implied` : ''}</span></div>
          ${legs.length >= 2 ? legs.map((l, i) => {
            const qx = ql[i];
            const lbl = qx?.sideLabel || (l.side ? 'NO' : 'YES');
            return `<div class="mka-leg">${qx?.image || l.image ? mimg(qx?.image || l.image) : ''}<span class="grow ellipsis">${esc(qx?.short || l.label || l.marketId)}</span><span class="tag ${/^no$/i.test(lbl) ? 'no' : 'acc'} mka-sd">${esc(lbl)}</span><span class="mono sub mka-lp">${cents(qx?.ask ?? l.price)}</span></div>`;
          }).join('') : `<div class="mka-none">${icon('layers')}<div>${st.src === 'slip' ? `Your slip has ${n} leg${n === 1 ? '' : 's'}. Add 2–5 legs from <a href="/markets">Markets</a>, or load a suggested basket.` : st.qErr ? esc(st.qErr) : 'Building a basket from liquid books…'}</div></div>`}
        </div>
        ${q && best ? `<div class="mka-lead">${icon('trophy')}<span><b>${esc(best.name)}</b> leads${second ? ` by <span class="up">+$${(best.payout - second.payout).toFixed(2)}</span>` : ''}</span>${ref ? `<span class="dim" title="Payout given up versus the mid-implied fair price">−${pct((ref.payout - best.payout) / ref.payout, 2)} vs fair</span>` : ''}</div>
          <div class="mka-quotes">${[...exec, ...(ref ? [ref] : [])].map((x, i) => `<div class="mka-q${x === best ? ' best' : ''}${x === ref ? ' ref' : ''}">
            <span class="mka-rk mono">${x === ref ? '≈' : String(i + 1).padStart(2, '0')}</span>
            <span class="col gap4 grow" style="min-width:0"><span class="row gap4"><b class="ellipsis">${esc(x.name)}</b>${x === best ? '<span class="tag acc">Best</span>' : ''}${x === ref ? '<span class="tag" title="Mid prices are a fair reference, not an executable fill">Fair ref</span>' : ''}</span><span class="sub mono ellipsis">${esc(x.desc)} · ${num(x.latencyMs)}ms</span></span>
            <span class="col mka-qv"><b class="mono">${mult(x.multiplier)}</b><span class="mono sub">${usd(x.payout, 2)}</span></span>
          </div>`).join('')}</div>` : st.qErr && legs.length >= 2 ? `<div class="notice warn">${icon('alert')}<div>${esc(st.qErr)}</div></div>` : legs.length >= 2 ? skelRows(3, 40) : ''}
        <div class="mka-act">
          ${st.src !== 'slip' ? `<button class="btn block" type="button" data-loadslip ${legs.length >= 2 ? '' : 'disabled'}>${icon('layers')}Load to slip</button>` : `<a class="btn block" href="/markets">${icon('plus')}Add legs</a>`}
          <button class="btn block" type="button" data-requote ${legs.length >= 2 ? '' : 'disabled'}>${icon('refresh')}Re-quote</button>
        </div>
        <button class="btn primary block lg" type="button" disabled title="Maker settlement contracts are not deployed yet">${icon('lock')}Fill winning quote<span class="soon">SOON</span></button>
        <div class="sub center mono">${q ? `Quoted ${esc(ago(q.at))} · re-quotes every 15s` : 'Quotes refresh every 15s from live books'}</div>`;
  };
  const paintStats = () => {
    const r = st.roster || [];
    const spreads = r.filter((x) => x.spread != null).map((x) => x.spread * 100);
    const avg = spreads.length ? spreads.reduce((s, x) => s + x, 0) / spreads.length : null;
    const bd = r.reduce((s, x) => s + x.bidDepth, 0);
    const ad = r.reduce((s, x) => s + x.askDepth, 0);
    setStat('msBooks', num(r.length), avg != null ? `Avg spread ${avg.toFixed(2)}¢ · ${num(r.filter((x) => x.spread == null).length)} one-sided` : '—');
    setStat('msDepth', usd(bd + ad), `${usd(bd)} bids · ${usd(ad)} asks`);
    const { best } = ranked(st.quote);
    setStat('msBest', best ? `<span class="up">${mult(best.multiplier)}</span>` : '—', best ? `${esc(best.name)} · ${usd(best.payout, 2)} on ${usd(st.quote.stake)}` : 'Request a quote');
    setStat('msLat', best ? `${num(Math.max(...st.quote.quotes.map((x) => x.latencyMs)))} ms` : '—', best ? `${num(st.quote.legs.length)} books fetched + priced` : '—');
  };

  /* ---------------------------------------------------------- data */
  const loadRoster = async () => {
    try {
      const r = await api('makers/roster');
      if (!isCurrent()) return;
      st.roster = r.roster || [];
      st.rErr = '';
    } catch (e) {
      if (!isCurrent()) return;
      st.rErr = e.message;
    }
    paintRoster();
    paintStats();
  };
  const loadSuggested = async (k) => {
    if (st.suggested[k]) return;
    try {
      const p = await api(`parlay?n=${k === 'n2' ? 2 : 3}`);
      if (!isCurrent()) return;
      st.suggested[k] = p;
    } catch (e) {
      st.qErr = e.message;
    }
  };
  let qseq = 0;
  const requote = async () => {
    if (st.src !== 'slip') await loadSuggested(st.src);
    const legs = basketLegs();
    if (legs.length < 2) { st.quote = null; paintArena(); paintEngines(); paintStats(); return; }
    const id = ++qseq;
    st.quoting = true;
    try {
      const q = await api('parlay/quote', { method: 'POST', body: { legs: legs.map((l) => ({ marketId: l.marketId, side: l.side })), stake: st.stake } });
      if (!isCurrent() || id !== qseq) return;
      st.quote = q;
      st.qErr = '';
    } catch (e) {
      if (!isCurrent() || id !== qseq) return;
      st.quote = null;
      st.qErr = /not live/i.test(e.message) ? `${e.message}. One of the slip legs is outside the live book universe; remove it or load a suggested basket.` : e.message;
    }
    st.quoting = false;
    paintArena();
    paintEngines();
    paintStats();
  };

  /* ---------------------------------------------------------- events */
  let stakeT;
  const offs = [
    on(root, 'click', '[data-all]', () => { st.all = true; paintRoster(); }),
    on(root, 'click', '[data-col]', (e, b) => {
      const k = b.dataset.col;
      if (st.sort === k) st.dir *= -1;
      else { st.sort = k; st.dir = k === 'title' || k === 'spread' || k === 'ba' ? 1 : -1; }
      paintRoster();
    }),
    on(root, 'click', '[data-src]', (e, b) => { st.src = b.dataset.src; st.quote = null; st.qErr = ''; setSeg(root, 'data-src', st.src); paintArena(); requote(); }),
    on(root, 'click', '[data-stake]', (e, b) => { st.stake = Number(b.dataset.stake); $('#mkaStake', root).value = st.stake; paintArena(); requote(); }),
    on(root, 'input', '#mkaStake', (e, i) => {
      st.stake = clamp(Number(i.value) || 1, 1, 100000);
      clearTimeout(stakeT);
      stakeT = setTimeout(() => requote(), 450);
    }),
    on(root, 'click', '[data-requote]', async (e, b) => { b.classList.add('loading'); await requote(); }),
    on(root, 'click', '[data-loadslip]', () => {
      const p = st.suggested[st.src];
      if (!p?.legs?.length) return;
      st.src = 'slip';
      setSeg(root, 'data-src', 'slip');
      setLegs(p.legs.map((l) => ({ marketId: l.marketId, side: l.side, boardId: l.boardId, label: `${l.short} · ${l.sideLabel}`, price: l.ask })));
      toast(`Loaded ${p.legs.length} legs into your slip`);
    }),
    on(root, 'click', '[data-refresh]', async (e, b) => { b.classList.add('loading'); st.suggested = { n2: null, n3: null }; await Promise.all([loadRoster(), requote()]); b.classList.remove('loading'); }),
  ];
  const unSlip = onSlip(() => { if (st.src === 'slip') requote(); else paintArena(); });

  paintEngines();
  paintArena();
  const stopRoster = every(20000, loadRoster);
  const stopQuote = every(15000, requote);

  return () => {
    stopRoster();
    stopQuote();
    clearTimeout(stakeT);
    unSlip();
    offs.forEach((f) => f());
  };
}
