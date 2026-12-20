// Renders the structured blocks returned by the agent (POST /api/v1/agent) as compact live cards.
import { esc } from './dom.js';
import { icon } from './icons.js';
import { usd, cents, px, mult, pct, shortAddr, ago, chg } from './format.js';

const img = (src, cls = 'sm') => (src ? `<img class="mimg ${cls}" src="${esc(src)}" alt="" loading="lazy" onerror="this.style.visibility='hidden'">` : `<span class="mimg ${cls}"></span>`);

export function boardPrice(b) {
  const m = b.markets?.[0];
  if (!m) return '';
  if (b.type === 'multi') return `${esc(m.label || m.question)} ${cents(m.prices[0])}`;
  if (m.yesNo) return `YES ${cents(m.prices[0])}`;
  return `${esc(m.abbr?.[0] || m.outcomes[0])} ${cents(m.prices[0])}`;
}

function boards(items) {
  return `<div class="mini">${items.map((b) => `<a class="mini-row" href="/markets/${esc(b.id)}">${img(b.image)}<span class="grow ellipsis">${esc(b.title)}</span><span class="mono muted" style="font-size:12px">${boardPrice(b)}</span><span class="mono dim" style="font-size:11px">${usd(b.vol24)}</span></a>`).join('')}</div>`;
}

function arb(items) {
  return `<div class="mini">${items.map((p) => `<a class="mini-row" href="/arbitrage?event=${esc(p.eventId)}">${img(p.image)}<span class="grow ellipsis">${esc(p.title)}</span><span class="mono" style="font-size:12px">Σask ${p.sumAsk.toFixed(3)}</span><span class="mono ${p.takerBps > 0 ? 'up' : 'muted'}" style="font-size:12px">${Math.round(p.takerBps)} bps</span></a>`).join('')}</div>`;
}

function parlay(p) {
  if (!p?.n) return '';
  const legs = p.legs.map((l) => `<a class="mini-row" href="/markets/${esc(l.boardId || l.marketId)}">${img(l.image)}<span class="grow ellipsis">${esc(l.short)}</span><span class="mono acc" style="font-size:12px;color:var(--accent)">${esc(l.sideLabel)} ${cents(l.ask)}</span></a>`).join('');
  const q = encodeURIComponent(p.legs.map((l) => `${l.marketId}:${l.side}`).join(','));
  return `<div class="mini">${legs}<div class="mini-row"><span class="lbl">Multiplier</span><span class="mono" style="color:var(--accent)">${mult(p.multiplier)}</span><span class="sp"></span><span class="lbl">Implied</span><span class="mono">${pct(p.impliedProb, 1)}</span><a class="btn xs acc" href="/markets?slip=${q}">Load slip ${icon('arrowR')}</a></div></div>`;
}

function hedge(pos, rails) {
  const head = `<div class="mini-row"><span class="tag ${pos.side === 'LONG' ? 'acc' : 'no'}">${esc(pos.side)}</span><b class="mono">${esc(pos.coin)} ${pos.leverage}x</b><span class="mono muted" style="font-size:12px">${usd(pos.notional)}</span><span class="sp"></span><span class="mono" style="font-size:12px">liq $${px(pos.liq)}</span><span class="mono warn" style="font-size:12px">${(pos.distance * 100).toFixed(2)}%</span></div>`;
  const rows = (rails || []).slice(0, 3).map((r) => `<a class="mini-row" href="/hedge?address=${esc(pos.address || '')}&coin=${esc(pos.coin)}"><span class="grow ellipsis">${esc(r.name)} · ${esc(r.event)}</span><span class="mono" style="font-size:12px">${esc(r.side)} ${cents(r.price)}</span><span class="mono" style="font-size:12px;color:var(--accent)">${mult(r.multiplier)}</span></a>`).join('');
  return `<div class="mini">${head}${rows || '<div class="mini-row muted">No matching outcome rails are open right now.</div>'}</div>`;
}

function trades(items) {
  if (!items?.length) return '';
  return `<div class="mini">${items.slice(0, 6).map((t) => `<div class="mini-row"><span class="tag ${t.side === 'BUY' ? 'acc' : 'no'}">${esc(t.side)}</span><span class="grow ellipsis">${esc(t.outcome)} · ${esc(t.title)}</span><span class="mono" style="font-size:12px">${cents(t.price)}</span><span class="mono" style="font-size:12px">${usd(t.notional)}</span><span class="mono dim" style="font-size:11px">${ago(t.ts)}</span></div>`).join('')}</div>`;
}

function whales(items) {
  if (!items?.length) return '';
  return `<div class="mini">${items.map((w) => `<a class="mini-row" href="/hunt?focus=${esc(w.address)}"><span class="tag ${w.side === 'LONG' ? 'acc' : 'no'}">${esc(w.side)}</span><b class="mono">${esc(w.coin)}</b><span class="mono muted" style="font-size:12px">${w.leverage}x · ${usd(w.notional)}</span><span class="sp"></span><span class="mono tier-${esc(w.tier)}" style="font-size:12px">${(w.distance * 100).toFixed(2)}% to liq</span></a>`).join('')}</div>`;
}

function audit(b) {
  const w = b.wallet || {};
  const rows = [
    `<div class="mini-row"><span class="lbl">Robinhood Chain</span><span class="sp"></span><span class="mono">${(w.balanceEth ?? 0).toFixed(5)} ETH</span><span class="mono dim">${w.txCount ?? 0} tx</span></div>`,
    ...(b.positions || []).map((p) => `<div class="mini-row"><span class="grow ellipsis">${esc(p.outcome)} · ${esc(p.title)}</span><span class="mono" style="font-size:12px">${usd(p.value)}</span><span class="mono ${p.cashPnl >= 0 ? 'up' : 'down'}" style="font-size:12px">${usd(p.cashPnl)}</span></div>`),
    ...((b.perps?.positions) || []).slice(0, 4).map((p) => `<div class="mini-row"><span class="tag ${p.side === 'LONG' ? 'acc' : 'no'}">${esc(p.side)}</span><b class="mono">${esc(p.coin)}</b><span class="sp"></span><span class="mono" style="font-size:12px">${usd(p.notional)}</span><span class="mono ${p.upnl >= 0 ? 'up' : 'down'}" style="font-size:12px">${usd(p.upnl)}</span></div>`),
  ];
  return `<div class="mini priv">${rows.join('')}</div>`;
}

export function renderBlocks(blocks = []) {
  return blocks.map((b) => {
    switch (b.type) {
      case 'boards': return boards(b.items || []);
      case 'arb': return arb(b.items || []);
      case 'parlay': return parlay(b.parlay);
      case 'hedge': return hedge(b.position, b.rails);
      case 'trades': return trades(b.items);
      case 'whales': return whales(b.items);
      case 'audit': return audit(b);
      default: return '';
    }
  }).join('');
}

export { img as mimg, chg, shortAddr };
