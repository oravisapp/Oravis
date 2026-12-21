// Action link landing (/x/:slug): the creator's signed call on a live market, its builder code, a live price board,
// add-to-slip and the source venue. ?embed=1 renders a compact widget for iframes.
import { $, esc, avatar, copyText, every, on } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { api } from '../core/store.js';
import { empty, skelRows, LOGO, xVia } from '../core/ui.js';
import { toast, modal } from '../core/overlay.js';
import { toggleLeg, inSlip, onSlip } from '../core/slip.js';
import { areaChart } from '../core/chart.js';
import { usd, cents, num, ago, left, dateUTC, shortAddr, chg, chgClass } from '../core/format.js';
import { embedSnippets, linkUrl, KIND_LABEL } from './builders.js';
import { pl } from './feed.js';

export const title = 'Action Link';

const KIND_ICON = { trade: 'bolt', parlay: 'layers', duel: 'swords', thesis: 'book' };
const sideNames = (m) => (m?.yesNo === false && m.outcomes ? [m.outcomes[0], m.outcomes[1]] : ['YES', 'NO']);
const mTitle = (board, m) => (board?.type === 'multi' && m?.label ? `${board.title} · ${m.label}` : (m?.question || board?.title || ''));

export default async function render(root, { params, query, isCurrent }) {
  const slug = String(params.slug || '');
  const embed = query.embed === '1';
  const html = document.documentElement;
  if (embed) html.classList.add('xl-embed');

  root.innerHTML = `<div class="page xl${embed ? ' xl-emb' : ''}"><div class="card">${skelRows(5, 26)}</div></div>`;

  let link;
  try {
    ({ link } = await api(`links/${encodeURIComponent(slug)}`));
  } catch (e) {
    if (!isCurrent()) return () => html.classList.remove('xl-embed');
    root.innerHTML = `<div class="page xl${embed ? ' xl-emb' : ''}"><div class="card xl-404">${empty(e.status === 404 ? `This action link does not exist or was removed.<br><span class="sub mono">/x/${esc(slug)}</span>` : `Could not load this action link: ${esc(e.message)}`, 'link')}
      <div class="fd-emptyb"><a class="btn" href="/markets"${embed ? ' target="_blank" rel="noopener"' : ''}>${icon('markets')}Browse live markets</a>${embed ? '' : `<a class="btn primary" href="/builders" style="margin-left:8px">${icon('plus')}Mint an action link</a>`}</div></div></div>`;
    return () => html.classList.remove('xl-embed');
  }
  if (!isCurrent()) return () => html.classList.remove('xl-embed');

  // One click per visitor per day is counted server-side.
  api(`links/${encodeURIComponent(slug)}/click`, { method: 'POST' }).then((r) => {
    link.clicks = r.clicks;
    const c = $('#xlClicks', root);
    if (c) c.textContent = num(r.clicks);
    const cl = $('#xlClicksL', root);
    if (cl) cl.textContent = r.clicks === 1 ? 'click' : 'clicks';
  }).catch(() => {});

  const st = { board: null, market: null, err: null, hist: null };
  const owner = link.owner || { address: '' };
  const who = owner.handle ? `@${owner.handle}` : shortAddr(owner.address);
  const brief = link.market || {};
  const headline = () => link.headline || mTitle(st.board, st.market) || brief.title || `Market #${link.marketId}`;
  document.title = `${headline()} · Oravis`;

  const sideInfo = () => {
    const m = st.market || brief;
    const names = sideNames(m);
    const prices = m.prices || [];
    return { names, prices, name: names[link.side] || (link.side ? 'NO' : 'YES'), price: prices[link.side] };
  };

  /* ---------- embed widget ---------- */
  if (embed) {
    const paintEmbed = () => {
      const s = sideInfo();
      const m = st.market || brief;
      const p = s.price;
      root.innerHTML = `<div class="page xl xl-emb"><a class="card xl-ew" href="/x/${esc(slug)}" target="_blank" rel="noopener">
        <div class="row xl-ewh"><img src="${LOGO}" alt="" width="18" height="18"><b>Oravis</b><span class="tag ${link.kind === 'duel' ? 'no' : 'acc'}">${esc(KIND_LABEL[link.kind] || link.kind)}</span><span class="sp"></span><span class="tag"><span class="dot"></span>Live</span></div>
        <div class="xl-ewt">${esc(headline())}</div>
        <div class="row xl-ewm">${m.image ? `<img class="mimg sm" src="${esc(m.image)}" alt="" onerror="this.style.visibility='hidden'">` : ''}<span class="ellipsis sub">${esc(link.headline ? (mTitle(st.board, st.market) || brief.title || '') : [m.category, m.vol24 ? `${usd(m.vol24)} 24h vol` : '', m.endDate && left(m.endDate) !== 'Ended' ? left(m.endDate) : ''].filter(Boolean).join(' · '))}</span></div>
        <div class="xl-ewp"><span class="tag ${link.side ? 'no' : 'acc'}">Call: ${esc(s.name)}</span><b class="mono">${cents(p)}</b><span class="mono dim">${p > 0 ? `${(1 / p).toFixed(2)}x` : ''}</span></div>
        <div class="bar thick"><i style="width:${Math.max(1, (p || 0) * 100).toFixed(1)}%;${link.side ? 'background:var(--no)' : ''}"></i></div>
        ${link.thesis ? `<p class="xl-ewq">“${esc(link.thesis)}”</p>` : ''}
        <div class="row xl-ewf">${avatar(owner.address, owner.handle, 'sm')}<span class="mono ellipsis">${esc(who)}</span><span class="sp"></span><span class="xl-ewc">Open on Oravis ${icon('ext')}</span></div>
      </a></div>`;
    };
    const loadM = async () => {
      try {
        const r = await api(`markets/${encodeURIComponent(link.marketId)}`);
        if (!isCurrent()) return;
        st.board = r.board;
        st.market = r.market;
      } catch { /* keep the brief */ }
      paintEmbed();
    };
    paintEmbed();
    const stop = every(15000, loadM);
    return () => { stop(); html.classList.remove('xl-embed'); };
  }

  /* ---------- full page ---------- */
  const shareText = `${headline()}${link.thesis ? ` · ${link.thesis}` : ''}`.slice(0, 200);
  const sn = embedSnippets(slug, headline());
  const b = link.builderInfo;

  root.innerHTML = `<div class="page xl">
    <div class="xl-crumb row"><a href="/builders">${icon('codeBox')}Action links</a><span class="dim">/</span><span class="mono">x/${esc(slug)}</span><span class="sp"></span><span class="sub mono hide-s">Minted ${esc(dateUTC(link.createdAt))}</span></div>
    <div class="main-side">
      <div class="stack">
        <div class="card xl-hero">
          <div class="row wrap xl-tags"><span class="tag ${link.kind === 'duel' ? 'no' : link.kind === 'thesis' ? 'v' : 'acc'}">${icon(KIND_ICON[link.kind] || 'link')}${esc(KIND_LABEL[link.kind] || link.kind)}</span>${link.builder ? `<span class="tag">Code ${esc(link.builder)}</span>` : ''}<span class="sp"></span><span class="sub mono"><b id="xlClicks">${num(link.clicks)}</b> <span id="xlClicksL">${link.clicks === 1 ? 'click' : 'clicks'}</span> · ${ago(link.createdAt)}</span></div>
          <h1 class="xl-h1" id="xlH1">${esc(headline())}</h1>
          <div class="row xl-by"><a class="row" href="/trader/${esc(owner.address)}">${avatar(owner.address, owner.handle, 'sm')}<b class="${owner.handle ? '' : 'mono priv'}">${esc(who)}</b></a>${owner.verified ? `<span class="soc-ver" title="Verified wallet">${icon('shieldCheck')}</span>` : ''}<span class="dim">·</span><button type="button" class="xl-sig" data-sig>${icon('key')}EIP-191 signed</button></div>
          ${link.thesis ? `<blockquote class="xl-q">${esc(link.thesis)}</blockquote>` : ''}
          <div class="xl-call" id="xlCall"></div>
          <div class="row wrap xl-acts" id="xlActs"></div>
        </div>
        <div class="card">
          <div class="ch"><span class="ic">${icon('markets')}</span><h3>Live board</h3><span class="hint hide-s" id="xlBoardHint"></span><span class="sp"></span><span class="tag acc"><span class="dot"></span>Live</span></div>
          <div class="cb" id="xlBoard">${skelRows(3, 26)}</div>
          <div class="xl-chart" id="xlChart"></div>
        </div>
      </div>
      <aside class="side-sticky">
        <div class="card">
          <div class="ch"><span class="ic">${icon('codeBox')}</span><h3>Builder code</h3><span class="sp"></span>${b ? `<span class="tag acc">${num(b.feeBps)} bps</span>` : '<span class="tag">None</span>'}</div>
          <div class="cb">${b ? `<b class="mono xl-code">${esc(b.code)}</b>
            <div class="kv"><span>Builder fee</span><span>${num(b.feeBps)} bps (${(b.feeBps / 100).toFixed(2)}%)</span></div>
            <div class="kv"><span>Fee recipient</span><span class="priv">${esc(shortAddr(b.recipient, 5))}</span></div>
            <div class="kv"><span>Code clicks</span><span>${num(b.clicks)}</span></div>
            ${b.url ? `<div class="kv"><span>Builder</span><span class="ellipsis" style="max-width:180px">${esc(b.url)}</span></div>` : ''}
            <p class="sub" style="margin:10px 0 0">Clicks on this link are attributed to the code. On-chain fee routing <span class="soon">SOON</span></p>`
    : '<p class="sub" style="margin:0">This link carries no builder code. Builders can register one free code per wallet on the <a href="/builders" style="text-decoration:underline">Builder Codes</a> page.</p>'}</div>
        </div>
        <div class="card">
          <div class="ch"><span class="ic">${icon('share')}</span><h3>Share &amp; embed</h3></div>
          <div class="cb col gap12">
            <div class="bd-url-row"><span class="mono ellipsis">${esc(linkUrl(slug).replace(/^https?:\/\//, ''))}</span><button type="button" class="btn xs" data-copy="${esc(linkUrl(slug))}">${icon('copy')}Copy</button></div>
            <div class="grid g2"><a class="btn sm" href="https://x.com/intent/post?text=${encodeURIComponent(shareText)}&url=${encodeURIComponent(linkUrl(slug))}${xVia()}" target="_blank" rel="noopener">${icon('xlogo')}Post on X</a><button type="button" class="btn sm" data-copy="${esc(sn.iframe)}">${icon('code')}Copy embed</button></div>
          </div>
        </div>
        <div class="card">
          <div class="ch"><span class="ic">${icon('user')}</span><h3>Creator</h3><span class="sp"></span><a class="btn xs" href="/trader/${esc(owner.address)}">Dossier ${icon('arrowR')}</a></div>
          <div class="cb"><div class="row">${avatar(owner.address, owner.handle)}<div class="grow" style="min-width:0"><b class="ellipsis ${owner.handle ? '' : 'mono priv'}" style="display:block">${esc(who)}</b><small class="sub">${pl(owner.followers, 'follower')} · ${pl(owner.posts, 'post')} · ${num(owner.points)} pts</small></div></div>${owner.bio ? `<p class="sub" style="margin:10px 0 0">${esc(owner.bio)}</p>` : ''}</div>
        </div>
      </aside>
    </div>
  </div>`;
  const q = (s) => $(s, root);

  const paintCall = () => {
    const s = sideInfo();
    const m = st.market || brief;
    const p = s.price;
    const ch = st.market?.change24Pct;
    q('#xlCall').innerHTML = `<div class="xl-side ${link.side ? 'no' : 'yes'}"><span class="lbl">Creator’s call</span><b>${esc(s.name)}</b></div>
      <div class="xl-px"><span class="lbl">Live price</span><b class="mono">${cents(p)}</b>${Number.isFinite(ch) && !link.side ? `<span class="mono ${chgClass(ch)}">${chg(ch)} 24h</span>` : ''}</div>
      <div class="xl-px"><span class="lbl">Payout</span><b class="mono">${p > 0 ? `${(1 / p).toFixed(2)}x` : '—'}</b><span class="sub">per $1 if right</span></div>
      ${link.size ? `<div class="xl-px"><span class="lbl">Suggested size</span><b class="mono">${usd(link.size)}</b><span class="sub">${p > 0 ? `≈ ${usd(link.size / p)} if right` : ''}</span></div>` : ''}
      ${(st.market ? st.market.acceptingOrders === false || st.market.ended : brief.live === false) ? '<span class="tag warn">Book closed</span>' : ''}`;
  };
  const paintActs = () => {
    const s = sideInfo();
    const m = st.market || {};
    const added = inSlip(link.marketId, link.side);
    q('#xlActs').innerHTML = `<button type="button" class="btn ${added ? 'acc' : 'primary'}" data-leg>${icon(added ? 'check' : 'plus')}${added ? 'In your combo slip' : `Add ${esc(s.name)} to combo slip`}</button>
      ${m.url ? `<a class="btn white" href="${esc(m.url)}" target="_blank" rel="noopener">Open on source venue ${icon('ext')}</a>` : ''}
      <a class="btn" href="/markets/${esc(st.board?.id || link.marketId)}">Full market ${icon('arrowR')}</a>
      ${link.kind === 'duel' ? `<a class="btn" href="/duels">${icon('swords')}PvP duels</a>` : ''}
      ${link.kind === 'parlay' ? `<a class="btn" href="/markets">${icon('layers')}Build the parlay</a>` : ''}`;
  };
  const paintBoard = () => {
    const box = q('#xlBoard');
    const m = st.market;
    if (!m) { box.innerHTML = st.err ? empty(`Live book unavailable: ${esc(st.err)}`, 'alert') : skelRows(3, 26); return; }
    const names = sideNames(m);
    q('#xlBoardHint').textContent = `${m.category || ''}${m.league ? ` · ${m.league}` : ''}`;
    box.innerHTML = `<div class="row xl-bh">${m.image ? `<img class="mimg lg" src="${esc(m.image)}" alt="" onerror="this.style.visibility='hidden'">` : '<span class="mimg lg"></span>'}<div class="grow" style="min-width:0"><b class="xl-bt">${esc(mTitle(st.board, m))}</b><div class="sub mono">${usd(m.vol24)} 24h · ${usd(m.liquidity)} liquidity${m.endDate && left(m.endDate) !== 'Ended' ? ` · ${esc(left(m.endDate))}` : ''}</div></div></div>
      <div class="xl-outs">${names.map((n, i) => `<div class="xl-out ${i === link.side ? 'on' : ''} ${i ? 'n' : 'y'}"><div class="row"><b>${esc(n)}</b>${i === link.side ? '<span class="tag acc">Call</span>' : ''}<span class="sp"></span><span class="mono">${cents(m.prices[i])}</span></div><div class="bar"><i style="width:${Math.max(1, m.prices[i] * 100).toFixed(1)}%;${i ? 'background:var(--no)' : ''}"></i></div></div>`).join('')}</div>
      <div class="grid g4 xl-kv">
        <div><span class="lbl">Best bid</span><span class="mono">${cents(m.bestBid)}</span></div>
        <div><span class="lbl">Best ask</span><span class="mono">${cents(m.bestAsk)}</span></div>
        <div><span class="lbl">Spread</span><span class="mono">${cents(m.spread)}</span></div>
        <div><span class="lbl">Last</span><span class="mono">${cents(m.last)}</span></div>
      </div>
      <p class="sub xl-src">Prices stream from the public Polymarket order book. Trades execute on the source venue, not on Oravis.</p>`;
  };
  const paintChart = () => {
    const el = q('#xlChart');
    if (!st.hist) return;
    el.style.height = '200px';
    areaChart(el, st.hist, { color: link.side ? 'var(--no)' : 'var(--accent)', fmt: (v) => cents(v), tfmt: (t) => dateUTC(t) });
  };

  const load = async () => {
    try {
      const r = await api(`markets/${encodeURIComponent(link.marketId)}`);
      if (!isCurrent()) return;
      st.board = r.board;
      st.market = r.market;
      st.err = null;
    } catch (e) {
      if (!isCurrent()) return;
      st.err = e.message;
    }
    q('#xlH1').textContent = headline();
    paintCall();
    paintActs();
    paintBoard();
  };
  const loadHist = async () => {
    const tok = st.market?.tokens?.[link.side];
    if (!tok) return;
    try {
      const { points } = await api(`history/${encodeURIComponent(tok)}?range=1d`);
      if (!isCurrent()) return;
      st.hist = points.map((p) => ({ t: p.t * 1000, v: p.p }));
      paintChart();
    } catch { /* chart is optional */ }
  };

  paintCall();
  paintActs();
  const offs = [];
  offs.push(on(root, 'click', '[data-leg]', () => {
    const s = sideInfo();
    const m = st.market || brief;
    const addedNow = toggleLeg({ marketId: link.marketId, side: link.side, boardId: st.board?.id || link.marketId, label: `${mTitle(st.board, st.market) || brief.title} · ${s.name}`, price: s.price ?? m.prices?.[link.side] });
    toast(addedNow ? `${s.name} leg added to your combo slip` : 'Leg removed from your combo slip', addedNow ? 'ok' : 'info');
    paintActs();
  }));
  offs.push(onSlip(() => { if (isCurrent()) paintActs(); }));
  offs.push(on(root, 'click', '[data-copy]', async (e, btn) => { await copyText(btn.dataset.copy); toast('Copied to clipboard'); }));
  offs.push(on(root, 'click', '[data-sig]', () => {
    modal({
      title: 'Signed action link',
      icon: 'key',
      width: 520,
      body: `<p class="sub" style="margin:0 0 10px">The creator signed this message with their wallet when minting the link.</p><pre class="code soc-sigpre">${esc(link.message || '')}</pre><div class="lbl" style="margin:12px 0 6px">Signature</div><pre class="code soc-sigpre">${esc(link.sig || '')}</pre>`,
    });
  }));

  const stop = every(10000, load, false);
  await load();
  loadHist();
  const stopHist = every(120000, loadHist, false);
  return () => {
    offs.forEach((f) => f());
    stop();
    stopHist();
    html.classList.remove('xl-embed');
  };
}
