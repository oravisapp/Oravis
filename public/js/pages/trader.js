// Public trader dossier: any 0x address or @handle. Follow, signed posts, season points and Robinhood Chain wallet.
import { $, esc, copyText, on } from '../core/dom.js';
import { icon } from '../core/icons.js';
import { api, sub } from '../core/store.js';
import { pageHead, empty, skel, skelRows } from '../core/ui.js';
import { toast, toastErr } from '../core/overlay.js';
import { num, shortAddr } from '../core/format.js';
import { postsHTML, wirePosts, followBtn, toggleFollow, nameOf, viewerAddr, cachedPost } from './feed.js';
import { chainCardHTML, heroHTML, profileStats, desksCardHTML, linksRowHTML } from './profile.js';
import { appUrl } from '../core/router.js';

export const title = (p) => {
  const a = String(p.address || '');
  return /^0x[0-9a-f]{40}$/i.test(a) ? `Trader ${shortAddr(a)}` : `@${a.replace(/^@/, '')}`;
};

function tierOf(tiers, total) {
  let t = tiers[0];
  for (const x of tiers) if (total >= x.min) t = x;
  const next = tiers[tiers.indexOf(t) + 1] || null;
  return { ...t, next, progress: next ? (total - t.min) / (next.min - t.min) : 1 };
}

export default async function render(root, { params, isCurrent }) {
  const key = String(params.address || '').trim();
  const st = { user: null, posts: [], isFollowing: false, chain: null, chainErr: null, season: null };

  root.innerHTML = `<div class="page pf tr">
    ${pageHead({ icon: 'user', title: 'Trader dossier', actions: '<span id="trAct" class="row tr-act"></span>', desc: 'Public dossier · wallet-signed posts, followers and season points', below: '<div id="trLinks"></div>', stats: profileStats(null, null) })}
    <div class="main-side">
      <div class="stack">
        <div class="card" id="trId"><div class="cb">${skel(56, '56px')}${skelRows(2, 16)}</div></div>
        <div class="card">
          <div class="ch"><span class="ic">${icon('feed')}</span><h3>Signed dispatches</h3><span class="sp"></span><span class="tag" id="trN">—</span></div>
          <div id="trList">${skelRows(3, 40)}</div>
        </div>
      </div>
      <aside class="side-sticky">
        <div class="card" id="trChain">${chainCardHTML(null, '')}</div>
        <div class="card" id="trPts"><div class="cb">${skelRows(3, 18)}</div></div>
        <div class="card">${desksCardHTML('Explore desks')}</div>
      </aside>
    </div>
  </div>`;

  const notFound = (msg) => {
    root.innerHTML = `<div class="page"><div class="card">${empty(`${esc(msg)}<br><span class="sub">Paste a full 0x address or a claimed @handle.</span>`, 'user')}<div class="fd-emptyb"><a class="btn" href="/feed">${icon('arrowL')}Back to the feed</a></div></div></div>`;
  };

  let r;
  try {
    r = await api(`users/${encodeURIComponent(key)}`);
  } catch (e) {
    if (!isCurrent()) return undefined;
    notFound(e.status === 404 ? `No trader found for “${key}”.` : `Could not load this trader: ${e.message}`);
    return undefined;
  }
  if (!isCurrent()) return undefined;
  st.user = r.user;
  st.posts = r.posts;
  st.isFollowing = r.isFollowing;
  const a = st.user.address;
  document.title = `${nameOf(st.user)} · Oravis`;

  const paintHead = () => {
    const h1 = $('.ptitle h1', root);
    if (h1) { h1.textContent = st.user.handle ? `@${st.user.handle}` : shortAddr(a); h1.classList.toggle('mono', !st.user.handle); }
    const self = viewerAddr() === a;
    $('#trAct', root).innerHTML = `${self ? `<a class="btn sm acc" href="/profile">${icon('settings')}Edit my profile</a>` : followBtn(a, st.isFollowing, '') || ''}
      <button type="button" class="btn sm" data-copy-link>${icon('copy')}<span class="hide-s">Copy link</span></button>`;
    $('.statgrid', root).innerHTML = profileStats(st.user, null);
  };
  const paintList = () => {
    $('#trN', root).textContent = `${num(st.posts.length)} ${st.posts.length === 1 ? 'post' : 'posts'}`;
    $('#trList', root).innerHTML = st.posts.length ? postsHTML(st.posts) : empty(`${esc(nameOf(st.user))} has not published a signed dispatch yet.`, 'feed');
  };
  const paintPts = () => {
    const s = st.season;
    if (!s) return;
    const total = st.user.points || 0;
    const t = tierOf(s.tiers, total);
    const rank = s.standings.find((x) => x.address === a)?.rank;
    $('#trPts', root).innerHTML = `<div class="ch"><span class="ic">${icon('medal')}</span><h3>Season 1 points</h3><span class="sp"></span><span class="tag acc">${esc(t.name)}</span></div>
      <div class="cb col gap12">
        <div class="row pf-ptrow"><span class="val lg up">${num(total)}</span><span class="sub">pts</span><span class="sp"></span><span class="mono sub">${rank ? `Rank #${num(rank)} / ${num(s.stats.wallets)}` : 'Not ranked yet'}</span></div>
        <div class="bar thick"><i style="width:${Math.max(2, Math.min(100, t.progress * 100)).toFixed(1)}%"></i></div>
        <div class="sub">${t.next ? `${num(Math.max(0, t.next.min - total))} pts to ${esc(t.next.name)}` : 'Top tier reached'} · ${t.bps ? `${t.bps} bps rebate tier` : 'no rebate tier yet'}</div>
        <a class="btn sm block" href="/points">How points work ${icon('arrowR')}</a>
      </div>`;
  };

  $('#trId', root).innerHTML = `<div class="cb">${heroHTML(st.user)}</div>`;
  $('#trLinks', root).innerHTML = linksRowHTML(a);
  paintHead();
  paintList();

  const findPost = (id) => st.posts.find((p) => p.id === id) || cachedPost(id);
  const offs = [wirePosts($('#trList', root), { findPost, onChange: () => { st.user.posts = Math.max(0, st.user.posts - 1); paintHead(); } })];
  offs.push(on(root, 'click', '[data-follow]', async (e, b) => {
    b.classList.add('loading');
    try {
      const res = await toggleFollow(a);
      if (!res) return;
      st.isFollowing = res.following;
      st.user = { ...st.user, followers: res.user.followers };
      paintHead();
      toast(res.following ? `Following ${nameOf(st.user)}` : `Unfollowed ${nameOf(st.user)}`, res.following ? 'ok' : 'info');
    } catch (err) { toastErr(err); } finally { b.classList.remove('loading'); }
  }));
  offs.push(on(root, 'click', '[data-copy-link]', async () => { await copyText(appUrl(`/trader/${st.user.handle || a}`)); toast('Dossier link copied'); }));
  offs.push(on(root, 'click', '[data-copy-addr]', async (e, b) => { await copyText(b.dataset.copyAddr); toast('Address copied'); }));

  // Follow state and like state depend on the viewer.
  let viewer = viewerAddr();
  const onAuth = async () => {
    if (!isCurrent()) return;
    if (viewerAddr() === viewer) { paintHead(); return; }
    viewer = viewerAddr();
    try {
      const fresh = await api(`users/${encodeURIComponent(a)}`);
      if (!isCurrent()) return;
      st.user = fresh.user;
      st.posts = fresh.posts;
      st.isFollowing = fresh.isFollowing;
      paintHead();
      paintList();
    } catch { /* keep the current view */ }
  };
  offs.push(sub('session', onAuth), sub('user', onAuth));

  const [c, s] = await Promise.allSettled([api(`chain/wallet/${a}`), api('points')]);
  if (!isCurrent()) { offs.forEach((f) => f()); return undefined; }
  $('#trChain', root).innerHTML = chainCardHTML(c.status === 'fulfilled' ? c.value : null, a, c.status === 'rejected' ? c.reason.message : null);
  if (s.status === 'fulfilled') { st.season = s.value; paintPts(); } else $('#trPts', root).innerHTML = `<div class="cb sub down">${esc(s.reason.message)}</div>`;

  return () => offs.forEach((f) => f());
}
