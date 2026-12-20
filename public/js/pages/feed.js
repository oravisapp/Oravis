// Trader Feeds: wallet-signed dispatches, follow graph, live catalysts. Also exports the shared post/composer helpers
// used by the profile and trader pages.
import { $, $$, esc, avatar, every, debounce, copyText, on } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { api, state, sub } from '../core/store.js';
import { requireAuth, signAction } from '../core/wallet.js';
import { pageHead, stat, seg, setSeg, empty, skelRows } from '../core/ui.js';
import { toast, toastErr, confirmBox, modal } from '../core/overlay.js';
import { setQuery } from '../core/router.js';
import { num, usd, cents, ago, dateUTC, shortAddr } from '../core/format.js';

export const title = 'Trader Feeds';

/* ------------------------------------------------------------------ shared helpers */
export const viewerAddr = () => state.session?.address || null;
/** "1 post", "2 posts". */
export const pl = (n, w) => `${num(n ?? 0)} ${w}${Number(n) === 1 ? '' : 's'}`;
export const nameOf = (u) => (u?.handle ? `@${u.handle}` : shortAddr(u?.address || ''));

const RX = /(https?:\/\/[^\s<]+)|(\$[A-Za-z][A-Za-z0-9]{1,11})(?![A-Za-z0-9])|(^|[^\w&#/])@([A-Za-z0-9_]{3,20})(?![A-Za-z0-9_])/g;

/** Escapes the post body, then links URLs, $TICKERS and @handles. */
export function richText(body) {
  return esc(body).replace(RX, (m, url, tk, pre, handle) => {
    if (url) {
      const clean = url.replace(/[.,;:!?)\]]+$/, '');
      return `<a class="soc-url" href="${clean}" target="_blank" rel="noopener nofollow ugc">${clean.replace(/^https?:\/\//, '')}</a>${url.slice(clean.length)}`;
    }
    if (tk) return `<a class="tk" href="/feed?q=${encodeURIComponent(tk.toUpperCase())}">${tk}</a>`;
    if (handle) return `${pre}<a class="soc-at" href="/trader/${handle.toLowerCase()}">@${handle}</a>`;
    return m;
  });
}

export function marketChip(mk) {
  if (!mk) return '';
  if (!mk.live && !mk.title) return `<span class="soc-mk off">${icon('markets')}<span class="ellipsis">Market #${esc(mk.id)}</span><span class="mono dim">closed</span></span>`;
  const lbl = mk.yesNo === false && mk.outcomes ? (mk.abbr?.[0] || mk.outcomes[0]) : 'YES';
  return `<a class="soc-mk" href="/markets/${esc(mk.id)}">${mk.image ? `<img class="mimg sm" src="${esc(mk.image)}" alt="" loading="lazy" onerror="this.style.visibility='hidden'">` : `<span class="mimg sm"></span>`}<span class="ellipsis">${esc(mk.title)}</span><span class="mono soc-mkp">${esc(lbl)} ${cents(mk.price)}</span>${icon('chevR')}</a>`;
}

export function followBtn(address, following, cls = 'sm') {
  if (!address || address === viewerAddr()) return '';
  return `<button type="button" class="btn ${cls} ${following ? '' : 'white'} soc-follow" data-follow="${esc(address)}" data-on="${following ? 1 : 0}">${following ? `${icon('check')}Following` : `${icon('plus')}Follow`}</button>`;
}

/** Toggles a follow; resolves { following, user } or null when the visitor did not sign in. */
export async function toggleFollow(address) {
  if (!(await requireAuth())) return null;
  return api(`follow/${encodeURIComponent(address)}`, { method: 'POST' });
}

/** One wallet-signed post. */
export function postHTML(p, { viewer = viewerAddr(), reply = false } = {}) {
  const u = p.author || { address: '' };
  const mine = viewer && u.address === viewer;
  return `<article class="post soc-post${reply ? ' soc-reply' : ''}" data-post="${esc(p.id)}" data-author="${esc(u.address)}">
    <a href="/trader/${esc(u.address)}" class="soc-av" aria-label="${esc(nameOf(u))}">${avatar(u.address, u.handle, reply ? 'sm' : '')}</a>
    <div class="pb">
      <div class="ph">
        <a href="/trader/${esc(u.address)}" class="soc-name"><b class="${u.handle ? '' : 'mono priv'}">${esc(nameOf(u))}</b></a>
        ${u.verified ? `<span class="soc-ver" title="Wallet verified with an EIP-191 signature">${icon('shieldCheck')}</span>` : ''}
        ${u.handle ? `<span class="mono dim priv soc-addr">${esc(shortAddr(u.address))}</span>` : ''}
        <span class="dim">·</span><time class="mono dim soc-time" title="${esc(dateUTC(p.createdAt))}">${ago(p.createdAt)}</time>
        <span class="sp"></span>
        ${mine ? `<button type="button" class="soc-del" data-del title="Delete post" aria-label="Delete post">${icon('trash')}</button>` : ''}
      </div>
      <div class="txt">${richText(p.body)}</div>
      ${p.market ? marketChip(p.market) : ''}
      <div class="acts">
        ${reply ? '' : `<button type="button" data-replies aria-expanded="false" title="Replies">${icon('msg')}<span data-rc>${num(p.replies || 0)}</span></button>`}
        <button type="button" data-like class="${p.liked ? 'on' : ''}" title="Like">${icon('heart')}<span data-lc>${num(p.likes || 0)}</span></button>
        ${reply ? '' : `<button type="button" data-share title="Copy dossier link">${icon('share')}Share</button>`}
        <span class="sp"></span>
        ${p.sig ? `<button type="button" data-sig class="soc-sig" title="View the EIP-191 signed message">${icon('key')}Signed</button>` : ''}
        ${reply ? '' : `<a class="btn xs soc-dos" href="/trader/${esc(u.address)}">Dossier ${icon('ext')}</a>`}
      </div>
      ${reply ? '' : '<div class="soc-thread" hidden></div>'}
    </div>
  </article>`;
}

export function postsHTML(posts, opts) {
  return posts.map((p) => postHTML(p, opts)).join('');
}

/** Wires like / delete / share / signature / reply threads by delegation. Returns an unbind function. */
export function wirePosts(root, { onChange, findPost } = {}) {
  const offs = [];
  offs.push(on(root, 'click', '[data-like]', async (e, b) => {
    const art = b.closest('[data-post]');
    if (!(await requireAuth())) return;
    b.classList.add('loading');
    try {
      const r = await api(`posts/${encodeURIComponent(art.dataset.post)}/like`, { method: 'POST' });
      b.classList.toggle('on', r.liked);
      $('[data-lc]', b).textContent = num(r.likes);
    } catch (err) { toastErr(err); } finally { b.classList.remove('loading'); }
  }));
  offs.push(on(root, 'click', '[data-del]', async (e, b) => {
    const art = b.closest('[data-post]');
    if (!(await confirmBox('Delete post', 'This removes the dispatch from the feed and your dossier.', 'Delete'))) return;
    try {
      await api(`posts/${encodeURIComponent(art.dataset.post)}`, { method: 'DELETE' });
      const thread = art.parentElement?.closest('.soc-thread');
      art.remove();
      if (thread) {
        const parent = thread.closest('[data-post]');
        const rc = parent && $('[data-rc]', parent);
        if (rc) rc.textContent = num(Math.max(0, Number(rc.textContent.replace(/,/g, '')) - 1));
      }
      toast('Post deleted', 'info');
      onChange?.();
    } catch (err) { toastErr(err); }
  }));
  offs.push(on(root, 'click', '[data-share]', async (e, b) => {
    const art = b.closest('[data-post]');
    await copyText(`${location.origin}/trader/${art.dataset.author}`);
    toast('Dossier link copied');
  }));
  offs.push(on(root, 'click', '[data-sig]', (e, b) => {
    const p = findPost?.(b.closest('[data-post]').dataset.post);
    if (!p) return;
    modal({
      title: 'EIP-191 signed dispatch',
      icon: 'key',
      width: 520,
      body: `<p class="sub" style="margin:0 0 10px">The author signed this exact message with their wallet. Anyone can recover the signer from the message and signature.</p>
        <pre class="code soc-sigpre">${esc(p.message || '')}</pre>
        <div class="lbl" style="margin:12px 0 6px">Signature</div>
        <pre class="code soc-sigpre">${esc(p.sig || '')}</pre>`,
    });
  }));
  offs.push(on(root, 'click', '[data-replies]', async (e, b) => {
    const art = b.closest('[data-post]');
    const box = $(':scope > .pb > .soc-thread', art);
    const open = box.hidden;
    box.hidden = !open;
    b.setAttribute('aria-expanded', String(open));
    b.classList.toggle('act', open);
    if (open) await loadThread(art, box, findPost);
  }));
  offs.push(on(root, 'submit', 'form[data-reply]', async (e, f) => {
    e.preventDefault();
    const art = f.closest('[data-post]');
    const input = $('input', f);
    const body = input.value.trim();
    if (!body) { input.focus(); return; }
    const btn = $('button[type=submit]', f);
    btn.classList.add('loading');
    try {
      const { message, signature } = await signAction('Post', [body]);
      const { post } = await api('posts', { method: 'POST', body: { body, parent: art.dataset.post, message, signature } });
      input.value = '';
      const list = $('.soc-replies', f.parentElement);
      list.querySelector('.soc-noreply')?.remove();
      list.insertAdjacentHTML('beforeend', postHTML(post, { reply: true }));
      remember(post);
      const rc = $('[data-rc]', art);
      if (rc) rc.textContent = num(Number(rc.textContent.replace(/,/g, '')) + 1);
      toast('Reply published');
    } catch (err) { toastErr(err); } finally { btn.classList.remove('loading'); }
  }));
  offs.push(on(root, 'click', '[data-reply-auth]', async () => {
    if (await requireAuth()) for (const box of $$('.soc-thread:not([hidden])', root)) loadThread(box.closest('[data-post]'), box, findPost);
  }));
  return () => offs.forEach((f) => f());
}

// Replies fetched for open threads, so the signature dialog can find them.
const replyCache = new Map();
const remember = (p) => { replyCache.set(p.id, p); if (replyCache.size > 400) replyCache.delete(replyCache.keys().next().value); };
export const cachedPost = (id) => replyCache.get(id);

async function loadThread(art, box, findPost) {
  box.innerHTML = `<div class="soc-replies">${skelRows(1, 30)}</div>`;
  try {
    const { posts } = await api(`feed?parent=${encodeURIComponent(art.dataset.post)}&limit=100`);
    posts.forEach(remember);
    const list = posts.slice().reverse();
    const signed = Boolean(state.session);
    box.innerHTML = `<div class="soc-replies">${list.length ? postsHTML(list, { reply: true }) : '<div class="soc-noreply sub">No replies yet.</div>'}</div>
      ${signed
    ? `<form class="soc-replyf" data-reply><input class="input" maxlength="500" placeholder="Write a signed reply…" aria-label="Reply"><button class="btn sm acc" type="submit">${icon('send')}Reply</button></form>`
    : `<button type="button" class="btn sm soc-replyauth" data-reply-auth>${icon('wallet')}Sign in to reply</button>`}`;
  } catch (err) {
    box.innerHTML = `<div class="sub down">${esc(err.message)}</div>`;
  }
}

/* ------------------------------------------------------------------ composer */
export function composerHTML() {
  const a = viewerAddr();
  if (!a) {
    return `<div class="card fd-guest"><span class="pic">${icon('feed')}</span><div class="grow">Sign with your wallet (EIP-191) to publish market theses, <span class="tk">$TICKER</span> calls and setups. No gas, no transaction.</div><button type="button" class="btn white" data-compose-auth>${icon('wallet')}${state.wallet.address ? 'Verify wallet' : 'Connect Wallet'}</button></div>`;
  }
  const u = state.user;
  return `<form class="card fd-comp" data-composer autocomplete="off">
    <div class="fd-comp-row">${avatar(a, u?.handle)}<textarea class="fd-ta" name="body" maxlength="500" rows="2" placeholder="Publish a market thesis, a $TICKER call or a setup…" aria-label="Post"></textarea></div>
    <div class="fd-attached" data-attached hidden></div>
    <div class="fd-comp-f">
      <div class="search fd-pick">${icon('link')}<input class="input" data-mksearch placeholder="Attach a live market (optional)" aria-label="Attach a live market"><div class="fd-res" data-mkres hidden></div></div>
      <span class="sp"></span>
      <span class="mono dim fd-count" data-count>0/500</span>
      <button class="btn primary sm" type="submit">${icon('send')}Sign &amp; post</button>
    </div>
  </form>`;
}

/** Wires a composer rendered by composerHTML inside host. onPosted(post) runs after a successful post. */
export function wireComposer(host, { onPosted } = {}) {
  let marketId = null;
  const offs = [];
  offs.push(on(host, 'click', '[data-compose-auth]', () => requireAuth()));
  offs.push(on(host, 'input', 'textarea[name=body]', (e, ta) => {
    const c = $('[data-count]', host);
    if (c) c.textContent = `${ta.value.length}/500`;
  }));
  offs.push(on(host, 'keydown', 'textarea[name=body]', (e, ta) => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); ta.form.requestSubmit(); }
  }));
  let seq = 0;
  const search = debounce(async (q) => {
    const res = $('[data-mkres]', host);
    if (!res) return;
    if (q.length < 2) { res.hidden = true; return; }
    const id = ++seq;
    try {
      const { results } = await api(`search?q=${encodeURIComponent(q)}`);
      if (id !== seq) return;
      const opts = [];
      for (const b of results) {
        for (const m of (b.markets || []).slice(0, b.type === 'multi' ? 4 : 1)) {
          const label = b.type === 'multi' && m.label ? `${b.title} · ${m.label}` : (m.question || b.title);
          opts.push(`<button type="button" data-pickmk="${esc(m.id)}" data-title="${esc(label)}">${b.image ? `<img class="mimg sm" src="${esc(b.image)}" alt="" loading="lazy">` : '<span class="mimg sm"></span>'}<span class="ellipsis grow">${esc(label)}</span><span class="mono dim">${cents(m.prices?.[0])}</span></button>`);
        }
      }
      res.innerHTML = opts.slice(0, 10).join('') || '<div class="sub" style="padding:10px">No live market matches.</div>';
      res.hidden = false;
    } catch { res.hidden = true; }
  }, 220);
  offs.push(on(host, 'input', '[data-mksearch]', (e, i) => search(i.value.trim())));
  offs.push(on(host, 'click', '[data-pickmk]', (e, b) => {
    marketId = b.dataset.pickmk;
    const box = $('[data-attached]', host);
    box.innerHTML = `<span class="soc-mk">${icon('markets')}<span class="ellipsis">${esc(b.dataset.title)}</span><button type="button" data-unpick aria-label="Remove market">${icon('x')}</button></span>`;
    box.hidden = false;
    $('[data-mkres]', host).hidden = true;
    $('[data-mksearch]', host).value = '';
  }));
  offs.push(on(host, 'click', '[data-unpick]', () => {
    marketId = null;
    const box = $('[data-attached]', host);
    box.hidden = true;
    box.innerHTML = '';
  }));
  const closeRes = (e) => { if (!e.target.closest('.fd-pick')) { const r = $('[data-mkres]', host); if (r) r.hidden = true; } };
  document.addEventListener('click', closeRes);
  offs.push(() => document.removeEventListener('click', closeRes));
  offs.push(on(host, 'submit', 'form[data-composer]', async (e, f) => {
    e.preventDefault();
    const ta = $('textarea', f);
    const body = ta.value.trim();
    if (!body) { ta.focus(); toast('Write something first', 'info'); return; }
    const btn = $('button[type=submit]', f);
    btn.classList.add('loading');
    try {
      const { message, signature } = await signAction('Post', [body]);
      const { post } = await api('posts', { method: 'POST', body: { body, marketId: marketId || undefined, message, signature } });
      ta.value = '';
      $('[data-count]', f).textContent = '0/500';
      $('[data-unpick]', f)?.click();
      toast('Dispatch signed and published');
      onPosted?.(post);
    } catch (err) { toastErr(err); } finally { btn.classList.remove('loading'); }
  }));
  return () => offs.forEach((f) => f());
}

/* ------------------------------------------------------------------ page */
const DESKS = [
  ['/markets', 'markets', 'Markets', 'Live outcome books'],
  ['/duels', 'swords', 'PvP Duels', 'Signed 1v1 calls'],
  ['/hunt', 'crosshair', 'Whale Hunt', 'Liquidation radar'],
  ['/arbitrage', 'scale', 'Arbitrage', 'Dutch-book scanner'],
];

function catalystHTML(b) {
  const m = b.markets?.[0];
  if (!m) return '';
  const two = m.prices?.length >= 2;
  const l0 = m.yesNo ? 'YES' : (m.abbr?.[0] || m.outcomes?.[0] || 'YES');
  const l1 = m.yesNo ? 'NO' : (m.abbr?.[1] || m.outcomes?.[1] || 'NO');
  const ttl = b.type === 'multi' && m.label ? `${b.title} · ${m.label}` : b.title;
  return `<div class="fd-cat">
    <div class="row"><span class="tag">${esc(b.category || 'Live')}</span><span class="sp"></span><span class="mono dim fd-catv">${usd(b.vol24)} 24h</span></div>
    <a class="fd-catt" href="/markets/${esc(b.id)}">${esc(ttl)}</a>
    <div class="fd-catp"><div class="row mono"><span class="up">${esc(String(l0).toUpperCase())} ${cents(m.prices[0], 0)}</span><span class="sp"></span>${two ? `<span class="down">${esc(String(l1).toUpperCase())} ${cents(m.prices[1], 0)}</span>` : ''}</div>
      <div class="bar split thick"><i style="width:${(m.prices[0] * 100).toFixed(1)}%;background:var(--yes)"></i><i style="flex:1;background:var(--no);opacity:.55"></i></div></div>
    <a class="btn sm block fd-catb" href="/markets/${esc(b.id)}">Open market ${icon('arrowR')}</a>
  </div>`;
}

export default async function render(root, { query, isCurrent }) {
  const st = {
    tab: query.tab === 'following' ? 'following' : 'latest',
    q: query.q || '',
    posts: [],
    handles: 0,
    total: 0,
    loaded: false,
    traders: null,
    season: null,
    sig: '',
  };
  const tabs = () => seg([['latest', 'Latest', st.loaded ? st.total : null], ['following', 'Following']], st.tab);
  const statsHTML = () => {
    const l = state.live || {};
    const signed = Boolean(viewerAddr());
    const u = state.user;
    return stat('Active stream', esc(st.q ? 'Search' : st.tab === 'following' ? 'Following' : 'Global latest'), `${pl(st.posts.length, 'post')} in view`, { dot: true, id: 'fdS1' })
      + stat('Verified handles', st.loaded ? num(st.handles) : '—', 'EIP-191 wallet profiles', { id: 'fdS2' })
      + stat('Live outcome books', `${num(l.books?.books)} active`, `Block #${num(l.chain?.block)}`, { id: 'fdS3' })
      + stat('Your dossier', signed ? esc(u?.handle ? `@${u.handle}` : 'Verified') : 'Read-only', signed ? `${num(u?.points ?? 0)} pts · ${pl(u?.posts, 'post')}` : 'Connect to publish', { id: 'fdS4', cls: signed ? 'up' : '' });
  };

  root.innerHTML = `<div class="page fd">
    ${pageHead({
    icon: 'feed',
    title: 'Trader Feeds',
    tabs: `<span id="fdTabs">${tabs()}</span>`,
    actions: `<a class="btn sm hide-s" href="/leaderboard">Rankings ${icon('ext')}</a><button class="icon-btn" type="button" id="fdRefresh" aria-label="Refresh feed">${icon('refresh')}</button>`,
    below: `<div class="fd-below"><label class="search fd-search">${icon('search')}<input class="input" id="fdQ" placeholder="Search posts, $TICKER or @handle…" value="${esc(st.q)}" autocomplete="off" spellcheck="false" aria-label="Search posts"></label><span class="tag fd-sigtag hide-s">EIP-191 signed · Robinhood Chain wallets</span></div>`,
    stats: statsHTML(),
  })}
    <div class="main-side">
      <div class="stack">
        <div id="fdComposer"></div>
        <div class="card">
          <div class="ch"><span class="ic">${icon('activity')}</span><h3>Live trader stream</h3><span class="sp"></span><span class="tag acc"><span class="dot"></span>EIP-191 verified</span></div>
          <div id="fdList">${skelRows(3, 46)}</div>
        </div>
        <div class="card">
          <div class="ch"><span class="ic">${icon('flame')}</span><h3>Live catalysts</h3><span class="hint hide-s">Top outcome books by 24h volume</span><span class="sp"></span><a class="btn xs" href="/markets">All books ${icon('ext')}</a></div>
          <div class="cb"><div class="fd-cats" id="fdCats">${[0, 1, 2].map(() => '<div class="skel" style="height:150px"></div>').join('')}</div></div>
        </div>
      </div>
      <aside class="side-sticky">
        <div class="card" id="fdId"></div>
        <div class="card">
          <div class="ch"><span class="ic">${icon('users')}</span><h3>Who to follow</h3><span class="sp"></span><span class="tag" id="fdTrN">—</span></div>
          <div class="cb fd-traders" id="fdTraders">${skelRows(3, 34)}</div>
          <a class="cf fd-cflink" href="/leaderboard"><span>Inspect the leaderboard</span><span class="sp"></span>${icon('arrowR')}</a>
        </div>
        <div class="card">
          <div class="ch"><span class="ic">${icon('grid')}</span><h3>Live desks</h3><span class="sp"></span><span class="tag">Chain 4663</span></div>
          <div class="cb fd-desks">${DESKS.map(([href, ic, label, d]) => `<a href="${href}" class="fd-desk"><span class="row"><span class="ic">${icon(ic)}</span><span class="sp"></span>${icon('ext', 'dim')}</span><b>${label}</b><small>${d}</small></a>`).join('')}</div>
        </div>
        <div class="card">
          <div class="ch"><span class="ic">${icon('medal')}</span><h3>Season 1 points</h3><span class="sp"></span><a class="btn xs" href="/points">Open ${icon('arrowR')}</a></div>
          <div class="cb" id="fdSeason">${skelRows(2, 18)}</div>
        </div>
      </aside>
    </div>
  </div>`;

  const list = $('#fdList', root);
  const byId = (id) => st.posts.find((p) => p.id === id) || cachedPost(id);
  const paintStats = () => { const g = $('.statgrid', root); if (g) g.innerHTML = statsHTML(); };

  const paintList = () => {
    if (!st.loaded) return;
    if (st.posts.length) {
      list.innerHTML = postsHTML(st.posts);
      return;
    }
    if (st.tab === 'following' && !viewerAddr()) {
      list.innerHTML = `${empty('Sign in to see dispatches from the wallets you follow.', 'users')}<div class="fd-emptyb"><button type="button" class="btn white" data-auth>${icon('wallet')}Connect Wallet</button></div>`;
    } else if (st.q) {
      list.innerHTML = empty(`No dispatches match “${esc(st.q)}”.`, 'search');
    } else if (st.tab === 'following') {
      list.innerHTML = empty('Nobody you follow has posted yet. Follow verified traders from the list on the right.', 'users');
    } else {
      list.innerHTML = `${empty('No dispatches yet. Be the first verified wallet to publish a market thesis or a $TICKER call.', 'feed')}<div class="fd-emptyb"><button type="button" class="btn primary" data-first>${icon('plus')}Write the first post</button></div>`;
    }
  };

  const loadFeed = async ({ force = false } = {}) => {
    const { tab, q } = st;
    const qs = new URLSearchParams({ tab, limit: '60' });
    if (q) qs.set('q', q);
    const r = await api(`feed?${qs}`);
    if (!isCurrent() || tab !== st.tab || q !== st.q) return;
    st.posts = r.posts;
    st.total = r.total;
    st.handles = r.handles;
    const sig = JSON.stringify(r.posts.map((p) => [p.id, p.likes, p.liked, p.replies, p.author.handle]));
    const threadOpen = $('.soc-thread:not([hidden])', list);
    if (force || !st.loaded || (sig !== st.sig && !threadOpen)) {
      st.loaded = true;
      st.sig = sig;
      paintList();
    }
    $('#fdTabs', root).innerHTML = tabs();
    paintStats();
  };
  const safeLoad = (o) => loadFeed(o).catch((e) => {
    if (!isCurrent()) return;
    st.loaded = true;
    list.innerHTML = empty(`Could not load the feed: ${esc(e.message)}`, 'alert');
  });

  // Composer + identity card re-render with the session.
  const composer = $('#fdComposer', root);
  const paintComposer = () => { composer.innerHTML = composerHTML(); };
  const paintIdentity = () => {
    const a = viewerAddr();
    const u = state.user;
    const card = $('#fdId', root);
    card.innerHTML = `<div class="ch"><span class="ic">${icon('user')}</span><h3>Trader identity</h3><span class="sp"></span><span class="tag ${a ? 'acc' : ''}">${a ? 'Verified' : 'Guest'}</span></div>
      <div class="cb col gap12">
        ${a ? `<a class="row fd-me" href="/profile">${avatar(a, u?.handle)}<span class="grow"><b class="${u?.handle ? '' : 'mono priv'}">${esc(u?.handle ? `@${u.handle}` : shortAddr(a))}</b><small class="sub">${pl(u?.followers, 'follower')} · ${num(u?.points ?? 0)} pts</small></span>${icon('chevR', 'dim')}</a>`
    : '<p class="sub fd-p">Sign once with EIP-191 to claim a @handle and link your market theses to your on-chain dossier.</p>'}
        <div class="fd-feat">
          <div><b>EIP-191 auth</b><small>0-gas signature</small></div>
          <div><b>$TICKER tags</b><small>Live filter</small></div>
          <div><b>Market links</b><small>Attach a live book</small></div>
          <div><b>0x dossier</b><small>Points linked</small></div>
        </div>
        <a class="btn acc block" href="/profile">${icon('at')}${a && u?.handle ? 'Edit profile' : 'Claim @username'}</a>
        <a class="btn block" href="/leaderboard">Explore rankings ${icon('ext')}</a>
      </div>`;
  };
  const paintTraders = () => {
    const box = $('#fdTraders', root);
    if (!st.traders) return;
    const me = viewerAddr();
    const rows = st.traders.filter((t) => t.address !== me).slice(0, 6);
    $('#fdTrN', root).textContent = num(rows.length);
    box.innerHTML = rows.length
      ? rows.map((t) => `<div class="fd-tr"><a href="/trader/${esc(t.address)}" class="row grow">${avatar(t.address, t.handle)}<span class="grow" style="min-width:0"><b class="ellipsis ${t.handle ? '' : 'mono priv'}" style="display:block">${esc(nameOf(t))}${t.verified ? ` <span class="soc-ver">${icon('shieldCheck')}</span>` : ''}</b><small class="mono dim">${pl(t.followers, 'follower')} · ${pl(t.posts, 'post')}</small></span></a>${followBtn(t.address, t.isFollowing)}</div>`).join('')
      : `<div class="sub fd-p">No other verified traders yet. Verify your wallet and claim a handle to be listed here.</div>`;
  };
  const loadTraders = async () => {
    try {
      const { traders } = await api('traders');
      if (!isCurrent()) return;
      st.traders = traders;
      paintTraders();
    } catch (e) { if (isCurrent()) $('#fdTraders', root).innerHTML = `<div class="sub down">${esc(e.message)}</div>`; }
  };
  const loadSeason = async () => {
    try {
      const { stats } = await api('points');
      if (!isCurrent()) return;
      $('#fdSeason', root).innerHTML = `<div class="fd-season">
        <div><span class="lbl">Wallets</span><span class="val">${num(stats.wallets)}</span></div>
        <div><span class="lbl">Points issued</span><span class="val">${num(Math.round(stats.totalPoints))}</span></div>
        <div><span class="lbl">Verified actions</span><span class="val">${num(stats.events)}</span></div>
        <div><span class="lbl">Referrals</span><span class="val">${num(stats.referrals)}</span></div>
      </div>`;
    } catch (e) { if (isCurrent()) $('#fdSeason', root).innerHTML = `<div class="sub down">${esc(e.message)}</div>`; }
  };
  const loadCats = async () => {
    try {
      const { boards } = await api('boards?limit=12&sort=vol24');
      if (!isCurrent()) return;
      const pick = boards.filter((b) => !b.ended && b.markets?.[0]?.prices?.[0] > 0.02 && b.markets[0].prices[0] < 0.98).slice(0, 3);
      $('#fdCats', root).innerHTML = pick.length ? pick.map(catalystHTML).join('') : empty('Live books are loading. Check back in a moment.', 'markets');
    } catch (e) { if (isCurrent()) $('#fdCats', root).innerHTML = empty(`Could not load live books: ${esc(e.message)}`, 'alert'); }
  };

  paintComposer();
  paintIdentity();
  const offs = [
    wireComposer(composer, {
      onPosted: (post) => {
        if (st.tab !== 'latest' || st.q) { safeLoad({ force: true }); return; }
        st.posts.unshift(post);
        st.total += 1;
        paintList();
        $('#fdTabs', root).innerHTML = tabs();
        paintStats();
      },
    }),
    wirePosts(list, { onChange: () => safeLoad({ force: true }), findPost: byId }),
  ];

  // Page-level events
  offs.push(on(root, 'click', '#fdTabs [data-tab]', (e, b) => {
    st.tab = b.dataset.tab;
    setSeg(root, 'data-tab', st.tab);
    setQuery({ tab: st.tab === 'latest' ? null : st.tab });
    list.innerHTML = skelRows(3, 46);
    st.loaded = false;
    safeLoad({ force: true });
  }));
  const qInput = $('#fdQ', root);
  const runSearch = debounce(() => {
    st.q = qInput.value.trim();
    setQuery({ q: st.q || null });
    safeLoad({ force: true });
  }, 320);
  qInput.addEventListener('input', runSearch);
  offs.push(on(root, 'click', '#fdRefresh', (e, b) => {
    b.classList.add('loading');
    Promise.all([safeLoad({ force: true }), loadTraders(), loadSeason()]).finally(() => b.classList.remove('loading'));
  }));
  offs.push(on(root, 'click', '[data-auth]', () => requireAuth()));
  offs.push(on(root, 'click', '[data-first]', async () => {
    if (!(await requireAuth())) return;
    setTimeout(() => $('#fdComposer textarea', root)?.focus(), 60);
  }));
  offs.push(on(root, 'click', '[data-follow]', async (e, b) => {
    b.classList.add('loading');
    try {
      const r = await toggleFollow(b.dataset.follow);
      if (!r) return;
      const t = st.traders?.find((x) => x.address === b.dataset.follow);
      if (t) { t.isFollowing = r.following; t.followers = r.user.followers; }
      paintTraders();
      toast(r.following ? `Following ${nameOf(r.user)}` : `Unfollowed ${nameOf(r.user)}`, r.following ? 'ok' : 'info');
      if (st.tab === 'following') safeLoad({ force: true });
    } catch (err) { toastErr(err); } finally { b.classList.remove('loading'); }
  }));

  // Session / user changes re-render the composer and identity; the viewer changes likes and follow state.
  let lastViewer = viewerAddr();
  const onAuth = () => {
    if (!isCurrent()) return;
    paintComposer();
    paintIdentity();
    paintStats();
    if (viewerAddr() !== lastViewer) {
      lastViewer = viewerAddr();
      safeLoad({ force: true });
      loadTraders();
    }
  };
  offs.push(sub('session', onAuth), sub('user', onAuth), sub('wallet', onAuth));
  offs.push(sub('tick', (l) => {
    const c = $('#fdS3', root);
    if (c && l) {
      $('.val', c).textContent = `${num(l.books?.books)} active`;
      $('.sub', c).textContent = `Block #${num(l.chain?.block)}`;
    }
  }));

  const stopFeed = every(20000, () => (st.loaded ? safeLoad() : null), false);
  await Promise.all([safeLoad({ force: true }), loadTraders(), loadSeason(), loadCats()]);
  const stopCats = every(60000, loadCats, false);

  return () => {
    offs.forEach((f) => f());
    qInput.removeEventListener('input', runSearch);
    stopFeed();
    stopCats();
  };
}
