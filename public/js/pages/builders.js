// Builder Codes & Action Links: signed fee-code registration, the Action Link studio (/x/[slug]) with embed snippets,
// the builder leaderboard and recent links. On-chain fee routing is not deployed yet and is labelled as such.
import { $, $$, esc, avatar, copyText, debounce, every, on } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { api, state, sub, me, refreshUser } from '../core/store.js';
import { signAction, requireAuth } from '../core/wallet.js';
import { pageHead, stat, seg, setSeg, empty, skelRows } from '../core/ui.js';
import { toast, toastErr } from '../core/overlay.js';
import { num, usd, cents, ago, left, dateUTC, shortAddr } from '../core/format.js';
import { appUrl } from '../core/router.js';
import { loadOrvs, loadMyOrvs, checkOrvs, orvsLine } from '../core/orvs.js';

export const title = 'Builder Codes';

const KINDS = [['trade', 'Trade card'], ['parlay', 'Parlay leg'], ['duel', 'PvP duel'], ['thesis', 'Thesis']];
const FEES = [0, 10, 15, 25, 50];
export const KIND_LABEL = Object.fromEntries(KINDS);

export const linkUrl = (slug) => appUrl(`/x/${slug}`);
export const embedSnippets = (slug, label) => ({
  iframe: `<iframe src="${linkUrl(slug)}?embed=1" width="420" height="340" style="border:0;border-radius:16px;max-width:100%" loading="lazy" title="${String(label || 'Oravis action link').replace(/"/g, '&quot;')}"></iframe>`,
  link: `<a href="${linkUrl(slug)}" target="_blank" rel="noopener">${String(label || 'Live market on Oravis').replace(/</g, '&lt;')} ↗</a>`,
});

const sideLabels = (m) => (m?.yesNo === false && m.outcomes ? [m.abbr?.[0] || m.outcomes[0], m.abbr?.[1] || m.outcomes[1]] : ['YES', 'NO']);
const marketTitle = (b, m) => (b?.type === 'multi' && m.label ? `${b.title} · ${m.label}` : (m.question || b?.title || ''));

export default async function render(root, { query, isCurrent }) {
  const st = {
    builders: null,
    totals: null,
    links: null,
    fee: 15,
    kind: KINDS.some(([k]) => k === query.kind) ? query.kind : 'trade',
    side: 0,
    mode: 'link',
    markets: new Map(), // market id -> { b, m }
    marketId: null,
    minted: null,
    embedSlug: null,
  };

  root.innerHTML = `<div class="page bd">
    ${pageHead({
    icon: 'codeBox',
    title: 'Builder Codes & Action Links',
    desc: 'Register a fee code (0–50 bps), mint one-click Action Links for live markets, and embed them anywhere.',
    below: `<div class="bd-tags">
        <span class="tag">${icon('shieldCheck')}EIP-191 signed registrations</span>
        <span class="tag">50 bps hard cap · one code per wallet</span>
        <span class="tag">Clicks tracked per link &amp; code</span>
        <span class="tag warn">On-chain fee router · Coming soon</span>
      </div>`,
    stats: stat('Registered builders', '—', '&nbsp;', { dot: true }) + stat('Action links', '—', '&nbsp;') + stat('Tracked clicks', '—', '&nbsp;') + stat('Builder fees earned', '<span class="dim">Soon</span>', 'Router contract not deployed'),
  })}
    <div class="bd-grid">
      <form class="card bd-reg" id="bdReg" autocomplete="off" novalidate></form>
      <div class="card bd-studio">
        <div class="ch"><span class="ic">${icon('link')}</span><h3>Action Link studio</h3><span class="hint mono hide-s">/x/[slug]</span><span class="sp"></span><span id="bdMode">${seg([['link', 'Action link'], ['embed', 'Embed widget']], st.mode, 'data-mode')}</span></div>
        <div id="bdStudio"></div>
      </div>
    </div>
    <div class="grid g2 bd-lists">
      <div class="card bd-boardc">
        <div class="ch"><span class="ic">${icon('trophy')}</span><h3>Builder leaderboard</h3><span class="sp"></span><span class="tag hide-s">Ranked by link clicks</span></div>
        <div id="bdBoard">${skelRows(3, 26)}</div>
      </div>
      <div class="card">
        <div class="ch"><span class="ic">${icon('activity')}</span><h3>Recent action links</h3><span class="sp"></span><span class="tag acc">EIP-191 signed</span></div>
        <div id="bdLinks">${skelRows(3, 26)}</div>
      </div>
    </div>
  </div>`;
  const q = (s) => $(s, root);

  /* ---------- stats & lists ---------- */
  const paintStats = () => {
    const t = st.totals;
    const g = q('.statgrid');
    const routed = (st.builders || []).reduce((s, b) => s + (b.routed || 0), 0);
    g.innerHTML = stat('Registered builders', t ? num(t.builders) : '—', 'Signed fee codes', { dot: true })
      + stat('Action links', t ? num(t.links) : '—', st.links ? `${num(st.links.filter((l) => Date.now() - l.createdAt < 864e5).length)} minted in 24h` : '&nbsp;')
      + stat('Tracked clicks', t ? num(t.clicks) : '—', 'Unique per visitor per day')
      + stat('Builder fees earned', routed ? usd(routed) : '<span class="dim">Soon</span>', 'Fee router contract not deployed yet');
  };
  const paintBoard = () => {
    const box = q('#bdBoard');
    const list = st.builders;
    if (!list) return;
    box.innerHTML = list.length
      ? `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>#</th><th>Code</th><th>Owner</th><th class="r">Fee</th><th class="r">Links</th><th class="r">Clicks</th></tr></thead><tbody>${list.map((b, i) => `<tr class="${b.owner === me() ? 'sel' : ''}">
          <td><span class="lb-rk${i < 3 ? ` lb-rk${i + 1}` : ''}">${String(i + 1).padStart(2, '0')}</span></td>
          <td><b class="mono">${esc(b.code)}</b>${b.url ? `<a class="bd-url" href="${esc(/^https?:\/\//.test(b.url) ? b.url : `https://${b.url.replace(/^@/, 'x.com/')}`)}" target="_blank" rel="noopener nofollow" title="${esc(b.url)}">${icon('ext')}</a>` : ''}<small class="dim mono" style="display:block">${esc(dateUTC(b.createdAt, false))}</small></td>
          <td><a class="lb-tr" href="/trader/${esc(b.owner)}">${avatar(b.owner, b.ownerUser?.handle, 'sm')}<span class="lb-trn"><b class="ellipsis priv ${b.ownerUser?.handle ? '' : 'mono'}">${esc(b.ownerUser?.handle ? `@${b.ownerUser.handle}` : shortAddr(b.owner))}</b><small class="mono dim priv">fees → ${esc(shortAddr(b.recipient))}</small></span></a></td>
          <td class="r m">${num(b.feeBps)} bps</td><td class="r m">${num(b.links)}</td><td class="r m up">${num(b.clicks)}</td></tr>`).join('')}</tbody></table></div>`
      : `${empty('No builder codes registered yet. Register the first code above: it is free, signed with your wallet and earns 150 season points.', 'codeBox')}`;
  };
  const linkRow = (l) => {
    const mk = l.market;
    const ttl = l.headline || mk?.title || `Market #${l.marketId}`;
    return `<a class="bd-lr" href="/x/${esc(l.slug)}">
      <span class="tag ${l.kind === 'duel' ? 'no' : l.kind === 'thesis' ? 'v' : 'acc'}">${esc(l.kind)}</span>
      <span class="grow bd-lrb"><b class="ellipsis">${esc(ttl)}</b><small class="mono dim ellipsis"><span class="priv">${esc(l.owner?.handle ? `@${l.owner.handle}` : shortAddr(l.owner?.address))}</span>${l.builder ? ` · code ${esc(l.builder)}` : ''} · ${ago(l.createdAt)}</small></span>
      <span class="bd-lrv"><b class="mono">${num(l.clicks)}</b><small class="dim">${l.clicks === 1 ? 'click' : 'clicks'}</small></span>${icon('chevR', 'dim')}
    </a>`;
  };
  const paintLinks = () => {
    const box = q('#bdLinks');
    if (!st.links) return;
    box.innerHTML = st.links.length
      ? `<div class="bd-lrs">${st.links.slice(0, 12).map(linkRow).join('')}</div>`
      : empty('No action links minted yet. Pick a live market in the studio above, add your thesis, sign once and share the /x/ link.', 'link');
  };
  const loadLists = async () => {
    const [b, l] = await Promise.allSettled([api('builders'), api('links')]);
    if (!isCurrent()) return;
    if (b.status === 'fulfilled') { st.builders = b.value.builders; st.totals = b.value.totals; } else q('#bdBoard').innerHTML = empty(esc(b.reason.message), 'alert');
    if (l.status === 'fulfilled') st.links = l.value.links; else q('#bdLinks').innerHTML = empty(esc(l.reason.message), 'alert');
    paintStats();
    paintBoard();
    paintLinks();
    paintReg();
    if (st.mode === 'embed') paintEmbed();
    else paintBuilderSelect();
  };

  /* ---------- registration ---------- */
  const regForm = q('#bdReg');
  const paintReg = () => {
    const a = me();
    const mine = st.builders?.find((b) => b.owner === a);
    const head = `<div class="ch"><span class="ic">${icon('shieldCheck')}</span><h3>Register builder code</h3><span class="sp"></span><span class="tag acc">Keep 100% of fees</span></div>`;
    if (mine) {
      regForm.innerHTML = `${head}<div class="cb col gap12">
        <div class="box acc bd-mine"><span class="lbl">Your builder code</span><b class="mono bd-code">${esc(mine.code)}</b>
          <div class="kv"><span>Fee</span><span>${num(mine.feeBps)} bps (${(mine.feeBps / 100).toFixed(2)}%)</span></div>
          <div class="kv"><span>Fee recipient</span><span class="priv">${esc(shortAddr(mine.recipient, 6))}</span></div>
          <div class="kv"><span>Links · clicks</span><span>${num(mine.links)} · ${num(mine.clicks)}</span></div>
          <div class="kv"><span>Registered</span><span>${esc(dateUTC(mine.createdAt))}</span></div>
        </div>
        <p class="sub" style="margin:0">Attach <b class="mono">${esc(mine.code)}</b> to any Action Link to attribute its clicks. On-chain fee routing to your recipient wallet is <span class="soon">SOON</span></p>
        <button type="button" class="btn block" data-usecode="${esc(mine.code)}">${icon('link')}Mint a link with this code</button>
      </div>`;
      return;
    }
    const signed = Boolean(state.session);
    const keep = (n) => regForm.elements?.[n]?.value ?? '';
    const vals = { code: keep('code'), recipient: keep('recipient') || a || '', url: keep('url') };
    regForm.innerHTML = `${head}<div class="cb col gap12">
      <div class="field"><label for="bdCode">Builder code <small>3–20 · a-z 0-9 _</small></label><input class="input mono" id="bdCode" name="code" maxlength="20" placeholder="alpha_desk" value="${esc(vals.code)}" spellcheck="false"></div>
      <div class="field"><label>Builder fee (0–50 bps) <small id="bdFeeL">${st.fee} bps (${(st.fee / 100).toFixed(2)}%)</small></label>
        <div class="bd-fees">${FEES.map((f) => `<button type="button" class="${f === st.fee ? 'on' : ''}" data-fee="${f}">${f} bps</button>`).join('')}<input class="input mono" name="fee" type="number" min="0" max="50" step="1" value="${st.fee}" aria-label="Custom fee in bps"></div></div>
      <div class="field"><label for="bdRec">Fee recipient wallet <small>Defaults to your wallet</small></label><input class="input mono" id="bdRec" name="recipient" maxlength="42" placeholder="0x…" value="${esc(vals.recipient)}" spellcheck="false"></div>
      <div class="field"><label for="bdUrl">X handle or partner URL <small>Optional · max 256</small></label><input class="input" id="bdUrl" name="url" maxlength="256" placeholder="https://x.com/yourhandle" value="${esc(vals.url)}"></div>
      ${orvsLine('lock', 'Registering a builder code')}
      <button class="btn ${signed ? 'primary' : 'white'} block lg" type="submit">${icon(signed ? 'key' : 'wallet')}${signed ? 'Sign &amp; register builder code' : 'Connect wallet to register'}</button>
      <p class="sub bd-note">${icon('info')}<span>One code per wallet, +150 season points. Links and clicks are tracked now; fees route on-chain once the builder router contract ships (<b class="warn">Coming soon</b>).</span></p>
    </div>`;
  };
  const setFee = (f) => {
    st.fee = Math.max(0, Math.min(50, Math.round(Number(f) || 0)));
    for (const b of $$('[data-fee]', regForm)) b.classList.toggle('on', Number(b.dataset.fee) === st.fee);
    const l = $('#bdFeeL', regForm);
    if (l) l.textContent = `${st.fee} bps (${(st.fee / 100).toFixed(2)}%)`;
  };

  /* ---------- studio ---------- */
  const studio = q('#bdStudio');
  const builderOptions = (sel = '') => `<option value="">No builder code</option>${(st.builders || []).map((b) => `<option value="${esc(b.code)}" ${b.code === sel ? 'selected' : ''}>${esc(b.code)} · ${num(b.feeBps)} bps</option>`).join('')}`;
  const paintBuilderSelect = () => {
    const s = $('select[name=builder]', studio);
    if (s) s.innerHTML = builderOptions(s.value || (st.builders || []).find((b) => b.owner === me())?.code || '');
  };
  const marketOptions = (boards) => {
    const groups = [];
    for (const b of boards) {
      if (b.ended) continue;
      const ms = (b.markets || []).filter((m) => m.prices?.length).slice(0, b.type === 'multi' ? 8 : 1);
      if (!ms.length) continue;
      for (const m of ms) st.markets.set(String(m.id), { b, m });
      groups.push(b.type === 'multi'
        ? `<optgroup label="${esc(b.title)}">${ms.map((m) => `<option value="${esc(m.id)}">${cents(m.prices[0])} · ${esc(m.label || m.question)}</option>`).join('')}</optgroup>`
        : ms.map((m) => `<option value="${esc(m.id)}">${cents(m.prices[0])} · ${esc(marketTitle(b, m))}</option>`).join(''));
    }
    return groups.join('');
  };
  const paintPreview = () => {
    const box = $('#bdPrev', studio);
    if (!box) return;
    const e = st.markets.get(String(st.marketId));
    if (!e) { box.innerHTML = '<div class="sub">Pick a live market to preview the card.</div>'; return; }
    const { b, m } = e;
    const [l0, l1] = sideLabels(m);
    $('#bdSide', studio).innerHTML = seg([[0, `${l0} ${cents(m.prices[0])}`], [1, `${l1} ${cents(m.prices[1])}`]], st.side, 'data-side');
    const p = m.prices[st.side];
    box.innerHTML = `<div class="row bd-pvh">${b.image || m.image ? `<img class="mimg lg" src="${esc(m.image || b.image)}" alt="" loading="lazy" onerror="this.style.visibility='hidden'">` : '<span class="mimg lg"></span>'}<div class="grow" style="min-width:0"><div class="row"><span class="tag">${esc(m.category || b.category || 'Live')}</span><span class="sub mono">${usd(m.vol24 ?? b.vol24)} 24h${m.endDate && left(m.endDate) !== 'Ended' ? ` · ${esc(left(m.endDate))}` : ''}</span></div><b class="bd-pvt">${esc(marketTitle(b, m))}</b></div></div>
      <div class="row bd-pvp"><span class="tag ${st.side ? 'no' : 'acc'}">Call: ${esc(st.side ? l1 : l0)}</span><span class="mono">${cents(p)}</span><span class="mono dim">· ${p > 0 ? `${(1 / p).toFixed(2)}x payout` : '—'}</span><span class="sp"></span>${m.url ? `<a class="btn xs" href="${esc(m.url)}" target="_blank" rel="noopener">Source venue ${icon('ext')}</a>` : ''}</div>`;
    const hl = $('[name=headline]', studio);
    if (hl) hl.placeholder = `${st.side ? l1 : l0} ${cents(p)} · ${marketTitle(b, m)}`.slice(0, 110);
  };
  const resultHTML = (l) => {
    const url = linkUrl(l.slug);
    const sn = embedSnippets(l.slug, l.headline || st.markets.get(String(l.marketId)) && marketTitle(st.markets.get(String(l.marketId)).b, st.markets.get(String(l.marketId)).m));
    return `<div class="box acc bd-res">
      <div class="row"><span class="lbl">Your action link is live</span><span class="sp"></span><span class="tag acc">${icon('check')}Signed</span></div>
      <div class="bd-url-row"><a class="mono ellipsis" href="/x/${esc(l.slug)}">${esc(url.replace(/^https?:\/\//, ''))}</a><button type="button" class="btn xs" data-copy="${esc(url)}">${icon('copy')}Copy</button><a class="btn xs" href="/x/${esc(l.slug)}">Open ${icon('arrowR')}</a></div>
      <div class="field"><label>Embed snippet <small>iframe</small></label><pre class="code bd-snip">${esc(sn.iframe)}</pre><button type="button" class="btn xs bd-cp" data-copy="${esc(sn.iframe)}">${icon('copy')}Copy iframe</button></div>
      <div class="field"><label>Plain link <small>works anywhere</small></label><pre class="code bd-snip">${esc(sn.link)}</pre><button type="button" class="btn xs bd-cp" data-copy="${esc(sn.link)}">${icon('copy')}Copy link HTML</button></div>
    </div>`;
  };
  const paintStudio = () => {
    const signed = Boolean(state.session);
    studio.innerHTML = `<form class="cb col gap12" id="bdMint" autocomplete="off">
      <div class="bd-kinds">${seg(KINDS, st.kind, 'data-kind')}</div>
      <div class="grid g2 bd-two">
        <div class="field"><label>Live market <small><span class="dot" style="width:6px;height:6px;display:inline-block"></span> outcome books</small></label>
          <label class="search bd-msearch">${icon('search')}<input class="input" id="bdMq" placeholder="Search live markets…" spellcheck="false"></label>
          <select class="select mono bd-msel" name="marketId" id="bdMsel" aria-label="Live market"><option value="">Loading live markets…</option></select></div>
        <div class="col gap12">
          <div class="field"><label>Builder code <small>Optional · click attribution</small></label><select class="select mono" name="builder">${builderOptions((st.builders || []).find((b) => b.owner === me())?.code || '')}</select></div>
          <div class="field"><label>Your call</label><div id="bdSide">${seg([[0, 'YES'], [1, 'NO']], st.side, 'data-side')}</div></div>
          <div class="field"><label>Suggested size <small>Optional · USD</small></label><input class="input mono" name="size" type="number" min="0" step="10" placeholder="250"></div>
        </div>
      </div>
      <div class="box bd-prev" id="bdPrev"></div>
      <div class="field"><label>Card headline <small data-c="headline">0/110</small></label><input class="input" name="headline" maxlength="110" placeholder="Auto-fills from the live market"></div>
      <div class="field"><label>Thesis / call note <small data-c="thesis">0/280</small></label><textarea class="textarea" name="thesis" maxlength="280" rows="3" placeholder="Why this side, at this price, right now? Shown on the /x/ page and its share card."></textarea></div>
      <button class="btn ${signed ? 'primary' : 'white'} block lg" type="submit">${icon(signed ? 'share' : 'wallet')}${signed ? 'Sign &amp; mint action link' : 'Connect wallet to mint'}</button>
      <div id="bdOut">${st.minted ? resultHTML(st.minted) : ''}</div>
    </form>`;
  };
  const fillMarkets = (html, keep = true) => {
    const sel = $('#bdMsel', studio);
    if (!sel) return;
    const prev = keep ? st.marketId : null;
    sel.innerHTML = html || '<option value="">No live market matches</option>';
    if (prev && $(`option[value="${CSS.escape(prev)}"]`, sel)) sel.value = prev;
    st.marketId = sel.value || null;
    st.side = 0;
    paintPreview();
  };
  let topBoards = null;
  const loadTop = async () => {
    try {
      const { boards } = await api('boards?limit=40&sort=vol24');
      if (!isCurrent()) return;
      // Contested books first: a near-decided market makes a poor default call.
      const open = (b) => { const p = b.markets?.[0]?.prices?.[0]; return !b.ended && p > 0.05 && p < 0.95; };
      topBoards = [...boards.filter(open), ...boards.filter((b) => !open(b))];
      if (!$('#bdMq', studio)?.value) fillMarkets(marketOptions(boards));
    } catch (e) { if (isCurrent()) fillMarkets(`<option value="">${esc(e.message)}</option>`); }
  };
  let sseq = 0;
  const searchMarkets = debounce(async (term) => {
    const id = ++sseq;
    if (term.length < 2) { if (topBoards) fillMarkets(marketOptions(topBoards), false); return; }
    try {
      const { results } = await api(`search?q=${encodeURIComponent(term)}`);
      if (id !== sseq || !isCurrent()) return;
      fillMarkets(marketOptions(results), false);
    } catch (e) { toastErr(e); }
  }, 250);

  /* ---------- embed tab ---------- */
  const paintEmbed = () => {
    const mineFirst = [...(st.links || [])].sort((a, b) => (b.owner?.address === me()) - (a.owner?.address === me()));
    const slug = st.embedSlug || st.minted?.slug || mineFirst[0]?.slug;
    if (!slug) {
      studio.innerHTML = `<div class="cb">${empty('Mint an action link first: every /x/ link doubles as an embeddable widget for blogs, newsletters and partner sites.', 'code')}<div class="fd-emptyb"><button type="button" class="btn" data-mode="link">${icon('link')}Open the studio</button></div></div>`;
      return;
    }
    st.embedSlug = slug;
    const l = (st.links || []).find((x) => x.slug === slug) || st.minted;
    const sn = embedSnippets(slug, l?.headline || l?.market?.title);
    studio.innerHTML = `<div class="cb col gap12">
      <div class="field"><label>Action link <small>${num((st.links || []).length)} recent</small></label><select class="select mono" data-embedsel>${(st.links || []).map((x) => `<option value="${esc(x.slug)}" ${x.slug === slug ? 'selected' : ''}>/x/${esc(x.slug)} · ${esc((x.headline || x.market?.title || x.marketId).slice(0, 60))}</option>`).join('') || `<option value="${esc(slug)}">/x/${esc(slug)}</option>`}</select></div>
      <div class="bd-embed"><iframe src="/x/${esc(slug)}?embed=1" title="Embed preview" loading="lazy"></iframe></div>
      <div class="field"><label>iframe widget <small>420 × 340</small></label><pre class="code bd-snip">${esc(sn.iframe)}</pre><button type="button" class="btn xs bd-cp" data-copy="${esc(sn.iframe)}">${icon('copy')}Copy iframe</button></div>
      <div class="field"><label>Plain link HTML <small>works anywhere</small></label><pre class="code bd-snip">${esc(sn.link)}</pre><button type="button" class="btn xs bd-cp" data-copy="${esc(sn.link)}">${icon('copy')}Copy link HTML</button></div>
      <div class="bd-url-row"><span class="mono ellipsis">${esc(linkUrl(slug).replace(/^https?:\/\//, ''))}</span><button type="button" class="btn xs" data-copy="${esc(linkUrl(slug))}">${icon('copy')}Copy URL</button></div>
    </div>`;
  };
  const showMode = () => {
    setSeg(q('#bdMode'), 'data-mode', st.mode);
    if (st.mode === 'embed') { paintEmbed(); return; }
    paintStudio();
    if (topBoards) fillMarkets(marketOptions(topBoards)); else loadTop();
  };

  /* ---------- events ---------- */
  const offs = [];
  offs.push(on(root, 'click', '[data-mode]', (e, b) => { st.mode = b.dataset.mode; showMode(); }));
  offs.push(on(root, 'click', '[data-fee]', (e, b) => { setFee(b.dataset.fee); $('[name=fee]', regForm).value = st.fee; }));
  offs.push(on(regForm, 'input', '[name=fee]', (e, i) => { if (i.value !== '') setFee(i.value); }));
  offs.push(on(regForm, 'input', '[name=code]', (e, i) => { const v = i.value.toLowerCase().replace(/[^a-z0-9_]/g, ''); if (v !== i.value) i.value = v; }));
  offs.push(on(root, 'click', '[data-usecode]', (e, b) => {
    st.mode = 'link';
    showMode();
    const s = $('select[name=builder]', studio);
    if (s) s.value = b.dataset.usecode;
    studio.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }));
  regForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!state.session) { if (await requireAuth()) paintReg(); return; }
    const f = regForm.elements;
    const code = f.code.value.trim().toLowerCase();
    const fee = Number(f.fee.value);
    const recipient = f.recipient.value.trim();
    const url = f.url.value.trim();
    if (!/^[a-z0-9_]{3,20}$/.test(code)) { toast('Code must be 3–20 characters: a-z, 0-9 or underscore', 'err'); f.code.focus(); return; }
    if (!Number.isInteger(fee) || fee < 0 || fee > 50) { toast('Fee must be a whole number between 0 and 50 bps', 'err'); f.fee.focus(); return; }
    if (!/^0x[0-9a-fA-F]{40}$/.test(recipient)) { toast('Fee recipient must be a full 0x address', 'err'); f.recipient.focus(); return; }
    const btn = $('button[type=submit]', regForm);
    btn.classList.add('loading');
    try {
      if (!(await checkOrvs('lock', 'Registering a builder code'))) return;
      const { message, signature } = await signAction('Builder Code', [`Code: ${code}`, `Fee: ${fee} bps`]);
      await api('builders', { method: 'POST', body: { code, feeBps: fee, recipient, url, message, signature } });
      toast(`Builder code ${code} registered: +150 pts`);
      refreshUser();
      await loadLists();
    } catch (err) { toastErr(err); } finally { btn.classList.remove('loading'); }
  });
  offs.push(on(studio, 'click', '[data-kind]', (e, b) => { st.kind = b.dataset.kind; setSeg(studio, 'data-kind', st.kind); }));
  offs.push(on(studio, 'click', '[data-side]', (e, b) => { st.side = Number(b.dataset.side); paintPreview(); }));
  offs.push(on(studio, 'change', '#bdMsel', (e, s) => { st.marketId = s.value || null; st.side = 0; paintPreview(); }));
  offs.push(on(studio, 'input', '#bdMq', (e, i) => searchMarkets(i.value.trim())));
  offs.push(on(studio, 'keydown', '#bdMq', (e) => { if (e.key === 'Enter') e.preventDefault(); }));
  offs.push(on(studio, 'input', '[name=headline],[name=thesis]', (e, i) => {
    const c = $(`[data-c="${i.name}"]`, studio);
    if (c) c.textContent = `${i.value.length}/${i.maxLength}`;
  }));
  offs.push(on(studio, 'change', '[data-embedsel]', (e, s) => { st.embedSlug = s.value; paintEmbed(); }));
  offs.push(on(root, 'click', '[data-copy]', async (e, b) => { await copyText(b.dataset.copy); toast('Copied to clipboard'); }));
  offs.push(on(studio, 'submit', '#bdMint', async (e, f) => {
    e.preventDefault();
    if (!state.session) { if (await requireAuth()) { paintStudio(); fillMarkets(marketOptions(topBoards || [])); } return; }
    const marketId = st.marketId;
    if (!marketId) { toast('Pick a live market first', 'err'); return; }
    const headline = f.headline.value.trim();
    const thesis = f.thesis.value.trim();
    const builder = f.builder.value || undefined;
    const size = Number(f.size.value) || 0;
    const btn = $('button[type=submit]', f);
    btn.classList.add('loading');
    try {
      const { message, signature } = await signAction('Action Link', [`Market: ${marketId}`]);
      const { link } = await api('links', { method: 'POST', body: { kind: st.kind, marketId, side: st.side, builder, headline, thesis, size, message, signature } });
      st.minted = link;
      st.embedSlug = link.slug;
      $('#bdOut', studio).innerHTML = resultHTML(link);
      f.headline.value = '';
      f.thesis.value = '';
      for (const c of $$('[data-c]', studio)) c.textContent = c.textContent.replace(/^\d+/, '0');
      toast('Action link minted: +25 pts');
      refreshUser();
      loadLists();
    } catch (err) { toastErr(err); } finally { btn.classList.remove('loading'); }
  }));

  const onAuth = () => {
    if (!isCurrent()) return;
    paintReg();
    if (st.mode === 'link') {
      const btn = $('#bdMint button[type=submit]', studio);
      const signed = Boolean(state.session);
      if (btn) { btn.className = `btn ${signed ? 'primary' : 'white'} block lg`; btn.innerHTML = `${icon(signed ? 'share' : 'wallet')}${signed ? 'Sign &amp; mint action link' : 'Connect wallet to mint'}`; }
      paintBuilderSelect();
    }
  };
  offs.push(sub('session', onAuth), sub('wallet', onAuth), sub('orvs', () => isCurrent() && paintReg()));
  loadOrvs().then(() => loadMyOrvs()).catch(() => null);

  paintReg();
  showMode();
  const stop = every(30000, loadLists);
  return () => {
    offs.forEach((f) => f());
    stop();
  };
}
