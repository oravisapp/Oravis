// Shared market helpers: outcome rows per board type, board cards, price patching and the combo slip panel.
import { esc, on, debounce } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { api } from '../core/store.js';
import { usd, cents, pct, chg, chgClass, left, mult } from '../core/format.js';
import { toggleLeg, slipLegs, inSlip, onSlip, clearSlip, setLegs } from '../core/slip.js';
import { toast, toastErr } from '../core/overlay.js';

export const mimg = (src, cls = 'sm') => (src ? `<img class="mimg ${cls}" src="${esc(src)}" alt="" loading="lazy" onerror="this.style.visibility='hidden'">` : `<span class="mimg ${cls}"></span>`);

/** Normalised outcome rows for any board type. side 0 = first outcome / YES, side 1 = second outcome / NO. */
export function outcomesOf(b) {
  const ms = b.markets || [];
  const m = ms[0];
  if (!m) return [];
  if (b.type === '1x2') {
    return ms.slice(0, 3).map((x, i) => ({
      marketId: x.id, side: 0, token: x.tokens?.[0], price: x.prices[0], bid: x.bestBid, ask: x.bestAsk,
      label: i === 1 ? 'Draw' : x.label || x.question, abbr: i === 1 ? 'DRAW' : (m.abbr?.[i === 0 ? 0 : 1] || x.label || '').toUpperCase(),
      legLabel: `${b.title} · ${i === 1 ? 'Draw' : x.label}`,
    }));
  }
  if (b.type === 'match') {
    return [0, 1].map((i) => ({
      marketId: m.id, side: i, token: m.tokens?.[i], price: m.prices[i], label: m.outcomes[i], abbr: (m.abbr?.[i] || m.outcomes[i] || '').toUpperCase(),
      legLabel: `${b.title} · ${m.outcomes[i]}`,
    }));
  }
  if (b.type === 'multi') {
    return ms.map((x) => ({ marketId: x.id, side: 0, token: x.tokens?.[0], price: x.prices[0], label: x.label || x.question, abbr: 'YES', img: x.image !== b.image ? x.image : null, change: x.change24Pct, legLabel: `${b.title} · ${x.label || x.question}` }));
  }
  return [0, 1].map((i) => ({ marketId: m.id, side: i, token: m.tokens?.[i], price: m.prices[i], label: i ? 'NO' : 'YES', abbr: i ? 'NO' : 'YES', legLabel: `${m.question} · ${i ? 'NO' : 'YES'}` }));
}

export const pxAttr = (o) => `data-px="${esc(o.marketId)}:${o.side}"`;

export function legBtn(b, o) {
  const on = inSlip(o.marketId, o.side);
  return `<button type="button" class="addleg ${on ? 'on' : ''}" title="${on ? 'Remove from slip' : 'Add to combo slip'}" data-leg="${esc(o.marketId)}" data-side="${o.side}" data-board="${esc(b.id)}" data-label="${esc(o.legLabel)}" data-price="${o.price}">${icon(on ? 'check' : 'plus')}</button>`;
}

const timeTag = (b) => {
  if (b.live && !b.ended) return `<span class="tag acc" style="height:19px">${b.score ? `LIVE ${esc(b.score)}` : 'LIVE'}</span>`;
  const l = endLabel(b);
  return l ? `<span>${esc(l)}</span>` : '';
};

/** "3h left", "Resolving" (past end date, awaiting result) or "Settled". */
export function endLabel(b) {
  if (b.ended) return 'Settled';
  if (b.live) return 'In play';
  const l = left(b.endDate);
  return l === 'Ended' ? 'Resolving' : l;
}

const foot = (b, right = '') => `<div class="mcard-f"><span>${usd(b.vol24)} Vol</span><span class="dim">·</span><span>${usd(b.liquidity)} Liq</span><span class="sp"></span><span>${right}</span></div>`;

function head(b, extra = '') {
  return `<div class="mcard-h">${mimg(b.image)}${b.league ? `<span class="league">${esc(b.league)}</span>` : `<span class="league">${esc(b.category)}</span>`}<span class="dim">·</span>${timeTag(b)}<span class="sp"></span>${extra}${Number.isFinite(b.change24Pct) && b.change24Pct ? `<span class="mono ${chgClass(b.change24Pct)}">${chg(b.change24Pct)}</span>` : ''}</div>`;
}

function card1x2(b) {
  const os = outcomesOf(b);
  const m = b.markets[0];
  const [home, , away] = os;
  const colors = ['var(--accent)', 'var(--dim)', 'var(--violet)'];
  return `<div class="card mk-card" data-board="${esc(b.id)}">
    ${head(b, `<span class="mono muted">${usd(b.vol24)} Vol</span>`)}
    <div class="match-sides"><a class="tm" href="/markets/${esc(b.id)}">${esc(home.label)}</a><span class="mono dim" style="font-size:11px">1X2</span><a class="tm r" href="/markets/${esc(b.id)}">${esc(away.label)}</a></div>
    <div class="mk-tri">${os.map((o, i) => `<div><div class="mk-tri-l mono"><span>${esc(o.abbr)}</span><span ${pxAttr(o)} data-fmt="pct">${pct(o.price)}</span></div><div class="bar"><i style="width:100%;background:${colors[i]};opacity:${0.25 + o.price * 0.75}"></i></div></div>`).join('')}</div>
    <div class="mk-cols">${os.map((o) => `<div class="mk-col"><div class="row"><span class="lbl">${o.abbr === 'DRAW' ? '= ' : ''}${esc(o.abbr)}</span><span class="sp"></span>${legBtn(b, o)}</div><div class="row"><span class="mono" ${pxAttr(o)} data-fmt="pct">${pct(o.price)}</span><span class="sp"></span><a class="px mono" href="${esc(m.url)}" target="_blank" rel="noopener" title="Trade on source venue" ${pxAttr(o)}>${cents(o.price)}</a></div></div>`).join('')}</div>
    ${foot(b, '1X2 Match Result')}
  </div>`;
}

function cardMatch(b) {
  const os = outcomesOf(b);
  const m = b.markets[0];
  return `<div class="card mk-card" data-board="${esc(b.id)}">
    ${head(b)}
    <div class="mcard-t"><a class="ttl" href="/markets/${esc(b.id)}">${esc(b.title)}</a><span class="dim" style="margin-top:3px">${icon('ext')}</span></div>
    <div class="mk-dual"><div class="row mono"><span>${esc(os[0].abbr)} <span ${pxAttr(os[0])} data-fmt="pct">${pct(os[0].price)}</span></span><span class="sp"></span><span><span ${pxAttr(os[1])} data-fmt="pct">${pct(os[1].price)}</span> ${esc(os[1].abbr)}</span></div>
      <div class="bar split thick"><i style="width:${(os[0].price * 100).toFixed(1)}%;background:var(--accent)" data-w="${esc(os[0].marketId)}:0"></i><i style="flex:1;background:var(--dim)"></i></div></div>
    <div class="olist">${os.map((o) => `<div class="orow"><span class="on"><span class="ellipsis">${esc(o.label)}</span></span><span class="pct" ${pxAttr(o)} data-fmt="pct">${pct(o.price)}</span><a class="px" href="${esc(m.url)}" target="_blank" rel="noopener" title="Trade on source venue" ${pxAttr(o)}>${cents(o.price)}</a>${legBtn(b, o)}</div>`).join('')}</div>
    ${foot(b, esc((m.sportsType || 'moneyline').replace(/_/g, ' ')))}
  </div>`;
}

function cardMulti(b, expanded = false) {
  const os = outcomesOf(b).sort((a, c) => c.price - a.price);
  const shown = expanded ? os : os.slice(0, 4);
  const total = b.outcomes || os.length;
  const wide = os.length > 4;
  return `<div class="card mk-card ${wide ? 'mk-wide' : ''}" data-board="${esc(b.id)}">
    <div class="mcard-t" style="padding-top:14px">${mimg(b.image, '')}<div class="grow"><a class="ttl" href="/markets/${esc(b.id)}">${esc(b.title)}</a> <span class="dim">${icon('ext')}</span><div class="mono dim" style="font-size:11.5px;margin-top:2px">${total} outcomes · ${usd(b.vol24)} Vol · ${usd(b.liquidity)} Liq</div></div></div>
    <div class="olist ${wide ? 'mk-olist2' : ''}">${shown.map((o) => `<div class="orow">${o.img ? mimg(o.img) : ''}<span class="on"><span class="ellipsis">${esc(o.label)}</span></span><span class="pct" ${pxAttr(o)} data-fmt="pct">${pct(o.price)}</span><a class="px" href="/markets/${esc(b.id)}" ${pxAttr(o)}>${cents(o.price)}</a>${legBtn(b, o)}<span class="ob" style="width:${Math.min(100, o.price * 100).toFixed(1)}%" data-w="${esc(o.marketId)}:0"></span></div>`).join('')}</div>
    <div class="mcard-f">${total > shown.length ? `<button class="btn ghost xs" type="button" data-expand="${esc(b.id)}" style="padding:0">Show all ${total} ${icon('chev')}</button>` : expanded && total > 4 ? `<button class="btn ghost xs" type="button" data-collapse="${esc(b.id)}" style="padding:0">Show less</button>` : `<span>${usd(b.vol24)} Vol · ${usd(b.liquidity)} Liq</span>`}<span class="sp"></span><span>${esc(endLabel(b))}</span></div>
  </div>`;
}

function cardBinary(b) {
  const m = b.markets[0];
  const os = outcomesOf(b);
  return `<div class="card mk-card" data-board="${esc(b.id)}">
    ${head(b)}
    <div class="mcard-t"><a class="ttl" href="/markets/${esc(b.id)}">${esc(m.question || b.title)}</a></div>
    <div class="mk-bin"><div><span class="mk-big mono" ${pxAttr(os[0])} data-fmt="pct">${pct(os[0].price)}</span> <span class="lbl" style="color:var(--accent)">chance</span>${Number.isFinite(m.change24) && m.change24 ? `<div class="mono ${chgClass(m.change24)}" style="font-size:12px;margin-top:2px">${m.change24 > 0 ? '+' : ''}${(m.change24 * 100).toFixed(1)}¢ 24h</div>` : ''}</div><div class="mk-spark" data-spark="${esc(m.tokens?.[0] || '')}"></div></div>
    <div class="sidebtns">${os.map((o, i) => `<div class="row" style="gap:6px"><a class="sidebtn ${i ? 'n' : 'y'}" href="${esc(m.url)}" target="_blank" rel="noopener" title="Trade on source venue"><span>${o.abbr}</span><span class="mono" ${pxAttr(o)}>${cents(o.price)}</span></a>${legBtn(b, o)}</div>`).join('')}</div>
    ${foot(b, esc(b.category))}
  </div>`;
}

export function boardCard(b, expanded) {
  if (!b?.markets?.length) return '';
  if (b.type === '1x2' && b.markets.length >= 3) return card1x2(b);
  if (b.type === 'match') return cardMatch(b);
  if (b.type === 'multi') return cardMulti(b, expanded);
  return cardBinary(b);
}

/** Patch every price element under root from a fresh boards list, flashing changes. */
export function patchPrices(root, boards) {
  const map = new Map();
  for (const b of boards) for (const o of outcomesOf(b)) map.set(`${o.marketId}:${o.side}`, o.price);
  for (const el of root.querySelectorAll('[data-px]')) {
    const p = map.get(el.dataset.px);
    if (!Number.isFinite(p)) continue;
    const txt = el.dataset.fmt === 'pct' ? pct(p) : cents(p);
    if (el.textContent !== txt) {
      const prev = Number(el.dataset.v);
      el.textContent = txt;
      if (Number.isFinite(prev) && el.dataset.fmt !== 'pct') {
        el.classList.remove('fl-up', 'fl-dn');
        void el.offsetWidth;
        el.classList.add(p > prev ? 'fl-up' : 'fl-dn');
      }
    }
    el.dataset.v = p;
  }
  for (const el of root.querySelectorAll('[data-w]')) {
    const p = map.get(el.dataset.w);
    if (Number.isFinite(p)) el.style.width = `${Math.min(100, p * 100).toFixed(1)}%`;
  }
}

/** Wire add-to-slip buttons inside root (delegated). Returns an unsubscribe fn. */
export function wireLegs(root) {
  const off = on(root, 'click', '[data-leg]', (e, t) => {
    e.preventDefault();
    const added = toggleLeg({ marketId: t.dataset.leg, side: Number(t.dataset.side), boardId: t.dataset.board, label: t.dataset.label, price: Number(t.dataset.price) });
    if (added) toast(`Added to slip: ${t.dataset.label}`, 'ok', 2200);
  });
  const refresh = () => {
    for (const b of root.querySelectorAll('[data-leg]')) {
      const isOn = inSlip(b.dataset.leg, Number(b.dataset.side));
      b.classList.toggle('on', isOn);
      b.innerHTML = icon(isOn ? 'check' : 'plus');
    }
  };
  const un = onSlip(refresh);
  return () => { off(); un(); };
}

/* ------------------------------------------------------------------ combo slip panel */
export function mountSlip(el) {
  let priced = null;
  let quotes = null;
  let stake = 100;
  let err = '';
  let busy = false;

  const paint = () => {
    const legs = slipLegs();
    const n = legs.length;
    const head = `<div class="ch"><span class="ic">${icon('layers')}</span><h3>Combo Slip</h3><span class="tag">${n}/5</span><span class="sp"></span>${n ? `<button class="btn ghost xs" type="button" data-clear>Clear</button>` : ''}</div>`;
    if (!n) {
      el.innerHTML = `${head}<div class="empty" style="padding:30px 20px 26px"><span class="icon-btn" style="width:40px;height:40px;border-radius:50%">${icon('compass')}</span><b style="color:var(--text);font-size:17px;font-weight:500">2–5 Leg Parlays</b><div>Add 2+ legs from different markets to stream competing maker quotes.</div><button class="btn sm acc" type="button" data-suggest>${icon('sparkle')} Suggest a 3-leg slip</button></div><div class="cf mono dim" style="font-size:11.5px;justify-content:center"><a href="/makers">3 quote engines ↗</a><span>·</span><span>EIP-191 signed</span></div>`;
      return;
    }
    const pl = priced?.legs || [];
    const rows = legs.map((l, i) => {
      const p = pl[i];
      return `<div class="slip-leg"><div class="grow"><div class="ellipsis" style="font-size:13px">${esc(p?.short || l.label)}</div><div class="mono" style="font-size:11.5px;color:var(--accent)">${esc(p?.sideLabel || '')} ${p ? `@ ${cents(p.ask)}` : ''}</div></div><button class="icon-btn" style="width:26px;height:26px" type="button" data-rm="${i}" aria-label="Remove leg">${icon('x')}</button></div>`;
    }).join('');
    const fillable = quotes ? quotes.quotes.filter((q) => q.executable !== false) : [];
    const best = fillable.length ? fillable.reduce((a, q) => (q.multiplier > a.multiplier ? q : a), fillable[0]) : null;
    el.innerHTML = `${head}<div class="cb" style="padding-top:4px;padding-bottom:6px">${rows}</div>
      <div class="cb" style="border-top:1px solid var(--line)">
        ${err ? `<div class="notice warn" style="margin-bottom:10px">${icon('alert')}<div>${esc(err)}</div></div>` : ''}
        <div class="kv"><span>Legs</span><span>${n}${n < 2 ? ' (add 1 more)' : ''}</span></div>
        <div class="kv"><span>Multiplier at asks</span><span style="color:var(--accent)">${priced?.n ? mult(priced.multiplier) : '—'}</span></div>
        <div class="kv"><span>Implied probability</span><span>${priced?.n ? pct(priced.impliedProb, 1) : '—'}</span></div>
        <div class="field mt12"><label>Stake <small>USD</small></label><input class="input mono" type="number" min="1" max="100000" step="1" value="${stake}" data-stake></div>
        <button class="btn acc block mt12 ${busy ? 'loading' : ''}" type="button" data-quote ${n < 2 ? 'disabled' : ''}>${icon('bolt')} Request maker quotes</button>
        ${quotes ? `<div class="mini mt12">${quotes.quotes.map((q) => `<div class="mini-row"><span class="grow"><b style="font-weight:500;font-size:13px">${esc(q.name)}</b>${q.executable === false ? ' <span class="tag" style="height:18px;font-size:10px">REF</span>' : q === best ? ' <span class="tag acc" style="height:18px;font-size:10px">BEST</span>' : ''}<div class="sub">${esc(q.desc)}</div></span><span class="mono" style="font-size:12.5px;${q === best ? 'color:var(--accent)' : ''}">${mult(q.multiplier)}</span><span class="mono" style="font-size:12.5px">${usd(q.payout)}</span></div>`).join('')}</div>` : ''}
        <button class="btn block mt8" type="button" disabled title="On-chain settlement contracts on Robinhood Chain are not deployed yet">${icon('lock')} Execute on Robinhood Chain <span class="soon">SOON</span></button>
        <div class="sub mt8">Quotes are computed live from the source order books. Settlement contracts on Robinhood Chain are coming soon; until then, legs trade on the source venue.</div>
      </div>`;
  };

  const price = debounce(async () => {
    const legs = slipLegs();
    quotes = null;
    if (!legs.length) { priced = null; err = ''; paint(); return; }
    try {
      priced = await api('parlay/price', { method: 'POST', body: { legs: legs.map((l) => ({ marketId: l.marketId, side: l.side })) } });
      err = '';
    } catch (e) {
      priced = null;
      err = e.message;
    }
    paint();
  }, 150);

  el.addEventListener('click', async (e) => {
    const t = e.target.closest('button');
    if (!t) return;
    if (t.dataset.clear !== undefined) clearSlip();
    if (t.dataset.rm !== undefined) {
      const l = slipLegs()[Number(t.dataset.rm)];
      if (l) toggleLeg(l);
    }
    if (t.dataset.suggest !== undefined) {
      t.classList.add('loading');
      try {
        const p = await api('parlay?n=3');
        if (!p.n) throw new Error('Not enough liquid books for a parlay right now');
        setLegs(p.legs.map((l) => ({ marketId: l.marketId, side: l.side, boardId: l.boardId, label: `${l.short} · ${l.sideLabel}`, price: l.ask })));
      } catch (er) { toastErr(er); t.classList.remove('loading'); }
    }
    if (t.dataset.quote !== undefined) {
      busy = true;
      paint();
      try {
        quotes = await api('parlay/quote', { method: 'POST', body: { legs: slipLegs().map((l) => ({ marketId: l.marketId, side: l.side })), stake } });
        priced = quotes.parlay;
        err = '';
      } catch (er) { err = er.message; }
      busy = false;
      paint();
    }
  });
  el.addEventListener('change', (e) => {
    if (e.target.matches('[data-stake]')) {
      stake = Math.min(100000, Math.max(1, Math.round(Number(e.target.value) || 100)));
      quotes = null;
      paint();
    }
  });

  paint();
  price();
  const un = onSlip(price);
  const iv = setInterval(() => { if (!document.hidden && slipLegs().length && !busy && !quotes) price(); }, 15000);
  return () => { un(); clearInterval(iv); };
}
