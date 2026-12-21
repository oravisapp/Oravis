// Write-side API: wallet sessions, signed dispatches, profiles, builder codes, action links, proposals, duels, points.
import express from 'express';
import { config } from './config.js';
import { db, save, id, lc, ensureUser, publicUser } from './store.js';
import { issueNonce, verifySignIn, sessionFrom, requireSession, verifyAction } from './auth.js';
import { award, pointsFor, standingsList, seasonStats, bindReferral, referralCode, TIERS, RULES } from './points.js';
import { pm, getMarketRemote } from './polymarket.js';
import { isAddress, logger } from './util.js';

export const social = express.Router();
const log = logger('social');

const wrap = (fn) => (req, res) => Promise.resolve(fn(req, res)).catch((e) => res.status(e.code || 400).json({ error: e.message }));
const fail = (msg, code = 400) => Object.assign(new Error(msg), { code });

// Simple per-IP limiter for write endpoints.
const hits = new Map();
function limit(req, res, next) {
  const key = `${req.ip}:${req.path.split('/')[1]}`;
  const now = Date.now();
  const h = (hits.get(key) || []).filter((t) => now - t < 60e3);
  if (h.length >= 30) return res.status(429).json({ error: 'Too many requests, slow down.' });
  h.push(now);
  hits.set(key, h);
  if (hits.size > 20000) hits.clear();
  next();
}
social.use((req, res, next) => (req.method === 'POST' ? limit(req, res, next) : next()));

export const marketBrief = (marketId) => {
  if (!marketId) return null;
  const m = pm.markets.get(String(marketId));
  if (!m) return { id: String(marketId), live: false };
  return { id: m.id, title: m.eventTitle !== m.question && m.label ? `${m.eventTitle} · ${m.label}` : m.question, price: m.prices[0], outcomes: m.outcomes, prices: m.prices, category: m.category, image: m.image, abbr: m.abbr, yesNo: m.yesNo, live: true };
};

// A market that can still be traded. The Node server and the browser build poll the live books into pm.markets; the
// Cloudflare Worker polls nothing, so it reads the market upstream and checks that the book is still open.
async function liveMarket(marketId) {
  const key = String(marketId || '');
  if (!key) return null;
  if (!config.worker) return pm.markets.get(key) || null;
  const m = pm.markets.get(key) || (await getMarketRemote(key).catch(() => null));
  if (!m || m.acceptingOrders === false || m.ended || (m.endDate && new Date(m.endDate) < new Date())) return null;
  return m;
}

// ---------- Auth ----------
social.post('/auth/nonce', wrap(async (req, res) => {
  const { address } = req.body || {};
  if (!isAddress(address)) throw fail('valid address required');
  res.json(issueNonce(address, req.get('x-forwarded-host') || req.get('host')));
}));
social.post('/auth/verify', wrap(async (req, res) => {
  const { address, message, signature } = req.body || {};
  const out = verifySignIn(address, message, signature);
  award(out.address, 'signin');
  referralCode(out.address);
  res.json({ ...out, user: publicUser(out.address) });
}));
social.get('/auth/me', (req, res) => {
  const s = sessionFrom(req);
  if (!s) return res.json({ user: null });
  res.json({ user: publicUser(s.address) });
});
social.post('/auth/logout', (req, res) => {
  const s = sessionFrom(req);
  if (s) {
    delete db.sessions[s.token];
    save();
  }
  res.json({ ok: true });
});

// ---------- Feed ----------
function hydrate(p, viewer) {
  return {
    ...p,
    author: publicUser(p.author),
    likes: (db.likes[p.id] || []).length,
    liked: viewer ? (db.likes[p.id] || []).includes(viewer) : false,
    replies: db.posts.filter((x) => x.parent === p.id).length,
    market: marketBrief(p.marketId),
  };
}

social.get('/v1/feed', (req, res) => {
  const s = sessionFrom(req);
  const viewer = s?.address;
  const { tab = 'latest', q, author, limit = 50, parent } = req.query;
  let list = db.posts;
  if (parent) list = list.filter((p) => p.parent === parent);
  else list = list.filter((p) => !p.parent);
  if (tab === 'following') {
    const f = new Set(viewer ? db.follows[viewer] || [] : []);
    list = list.filter((p) => f.has(p.author));
  }
  if (author) list = list.filter((p) => p.author === lc(author));
  if (q) {
    const term = String(q).toLowerCase().replace(/^@/, '');
    list = list.filter((p) => p.body.toLowerCase().includes(term) || p.author.includes(term) || (db.users[p.author]?.handle || '').includes(term));
  }
  const posts = list.slice(0, Math.min(200, Number(limit) || 50)).map((p) => hydrate(p, viewer));
  res.json({ posts, total: db.posts.filter((p) => !p.parent).length, handles: Object.values(db.users).filter((u) => u.handle).length, viewer: viewer || null });
});

social.post('/v1/posts', wrap(async (req, res) => {
  const s = requireSession(req, res);
  if (!s) return;
  const { body, marketId, parent, message, signature } = req.body || {};
  const text = String(body || '').trim();
  if (!text || text.length > 500) throw fail('post must be 1-500 characters');
  verifyAction(s, 'Post', message, signature);
  if (!message.includes(text)) throw fail('signed message does not contain the post');
  if (parent && !db.posts.some((p) => p.id === parent)) throw fail('reply target not found');
  const tickers = [...new Set((text.match(/\$[A-Za-z][A-Za-z0-9]{1,11}/g) || []).map((t) => t.toUpperCase()))];
  const post = { id: id(8), author: s.address, body: text, tickers, marketId: marketId ? String(marketId) : null, parent: parent || null, message, sig: signature, createdAt: Date.now() };
  db.posts.unshift(post);
  ensureUser(s.address);
  award(s.address, 'post', { ref: post.id });
  save();
  res.json({ post: hydrate(post, s.address) });
}));

social.post('/v1/posts/:id/like', wrap(async (req, res) => {
  const s = requireSession(req, res);
  if (!s) return;
  const post = db.posts.find((p) => p.id === req.params.id);
  if (!post) throw fail('post not found', 404);
  const list = db.likes[post.id] || (db.likes[post.id] = []);
  const i = list.indexOf(s.address);
  if (i >= 0) list.splice(i, 1);
  else {
    list.push(s.address);
    if (post.author !== s.address) award(post.author, 'like_received', { ref: post.id });
  }
  save();
  res.json({ liked: i < 0, likes: list.length });
}));

social.delete('/v1/posts/:id', wrap(async (req, res) => {
  const s = requireSession(req, res);
  if (!s) return;
  const i = db.posts.findIndex((p) => p.id === req.params.id && p.author === s.address);
  if (i < 0) throw fail('post not found', 404);
  db.posts.splice(i, 1);
  save();
  res.json({ ok: true });
}));

social.post('/v1/follow/:address', wrap(async (req, res) => {
  const s = requireSession(req, res);
  if (!s) return;
  const target = lc(req.params.address);
  if (!isAddress(target)) throw fail('invalid address');
  if (target === s.address) throw fail('you cannot follow yourself');
  const list = db.follows[s.address] || (db.follows[s.address] = []);
  const i = list.indexOf(target);
  if (i >= 0) list.splice(i, 1);
  else {
    list.push(target);
    award(target, 'follow_received', { ref: s.address });
  }
  save();
  res.json({ following: i < 0, user: publicUser(target) });
}));

social.get('/v1/users/:address', wrap(async (req, res) => {
  const a = lc(req.params.address);
  const byHandle = Object.values(db.users).find((u) => u.handle && u.handle === a.replace(/^@/, ''));
  const addr = isAddress(a) ? a : byHandle?.address;
  if (!addr) throw fail('trader not found', 404);
  const s = sessionFrom(req);
  res.json({
    user: publicUser(addr),
    isFollowing: s ? (db.follows[s.address] || []).includes(addr) : false,
    posts: db.posts.filter((p) => p.author === addr && !p.parent).slice(0, 50).map((p) => hydrate(p, s?.address)),
  });
}));

social.get('/v1/traders', (req, res) => {
  const s = sessionFrom(req);
  const set = new Set([...db.posts.map((p) => p.author), ...Object.values(db.users).filter((u) => u.handle || u.verifiedAt).map((u) => u.address)]);
  const list = [...set].map(publicUser).sort((a, b) => b.followers - a.followers || b.posts - a.posts || b.points - a.points).slice(0, 30);
  const following = new Set(s ? db.follows[s.address] || [] : []);
  res.json({ traders: list.map((u) => ({ ...u, isFollowing: following.has(u.address) })) });
});

social.post('/v1/profile', wrap(async (req, res) => {
  const s = requireSession(req, res);
  if (!s) return;
  const { handle, bio = '', message, signature } = req.body || {};
  const h = String(handle || '').toLowerCase().replace(/^@/, '');
  if (!/^[a-z0-9_]{3,20}$/.test(h)) throw fail('handle must be 3-20 characters: a-z, 0-9, underscore');
  if (String(bio).length > 160) throw fail('bio must be at most 160 characters');
  verifyAction(s, 'Profile', message, signature);
  if (!message.includes(`Handle: @${h}`)) throw fail('signed message does not match handle');
  const taken = Object.values(db.users).find((u) => u.handle === h && u.address !== s.address);
  if (taken) throw fail('handle already claimed');
  const u = ensureUser(s.address);
  const first = !u.handle;
  u.handle = h;
  u.bio = String(bio).trim();
  u.profileSig = signature;
  if (first) award(s.address, 'handle');
  save();
  res.json({ user: publicUser(s.address) });
}));

// ---------- Builder codes & action links ----------
social.get('/v1/builders', (req, res) => {
  const list = Object.values(db.builders).map((b) => ({
    ...b, sig: undefined, owner: b.owner, ownerUser: publicUser(b.owner),
    links: Object.values(db.links).filter((l) => l.builder === b.code).length,
  })).sort((a, b) => b.clicks - a.clicks || b.links - a.links || a.createdAt - b.createdAt);
  res.json({ builders: list, totals: { builders: list.length, links: Object.keys(db.links).length, clicks: Object.values(db.links).reduce((s, l) => s + (l.clicks || 0), 0) } });
});

social.post('/v1/builders', wrap(async (req, res) => {
  const s = requireSession(req, res);
  if (!s) return;
  const { code, feeBps, recipient, url = '', message, signature } = req.body || {};
  const c = String(code || '').toLowerCase();
  const fee = Number(feeBps);
  if (!/^[a-z0-9_]{3,20}$/.test(c)) throw fail('code must be 3-20 characters: a-z, 0-9, underscore');
  if (!Number.isInteger(fee) || fee < 0 || fee > 50) throw fail('fee must be an integer between 0 and 50 bps');
  if (!isAddress(recipient)) throw fail('fee recipient must be a valid 0x address');
  if (String(url).length > 256) throw fail('url must be at most 256 characters');
  verifyAction(s, 'Builder Code', message, signature);
  if (!message.includes(`Code: ${c}`) || !message.includes(`Fee: ${fee} bps`)) throw fail('signed message does not match the form');
  if (db.builders[c]) throw fail('code already registered');
  if (Object.values(db.builders).some((b) => b.owner === s.address)) throw fail('this wallet already registered a builder code');
  db.builders[c] = { code: c, owner: s.address, feeBps: fee, recipient: lc(recipient), url: String(url), sig: signature, createdAt: Date.now(), clicks: 0, routed: 0 };
  award(s.address, 'builder_code', { ref: c });
  save();
  res.json({ builder: db.builders[c] });
}));

social.get('/v1/links', (req, res) => {
  const list = Object.values(db.links).sort((a, b) => b.createdAt - a.createdAt).slice(0, 40).map((l) => ({ ...l, sig: undefined, message: undefined, owner: publicUser(l.owner), market: marketBrief(l.marketId) }));
  res.json({ links: list });
});

social.get('/v1/links/:slug', wrap(async (req, res) => {
  const l = db.links[req.params.slug];
  if (!l) throw fail('action link not found', 404);
  let market = marketBrief(l.marketId);
  if (market && !market.live) {
    try {
      const m = await getMarketRemote(l.marketId);
      market = { id: m.id, title: m.question, price: m.prices[0], outcomes: m.outcomes, prices: m.prices, category: m.category, image: m.image, abbr: m.abbr, yesNo: m.yesNo, live: m.acceptingOrders };
    } catch {}
  }
  res.json({ link: { ...l, owner: publicUser(l.owner), market, builderInfo: l.builder ? db.builders[l.builder] || null : null } });
}));

const clickSeen = new Map();
social.post('/v1/links/:slug/click', (req, res) => {
  const l = db.links[req.params.slug];
  if (!l) return res.status(404).json({ error: 'not found' });
  const key = `${req.ip}:${l.slug}:${new Date().toISOString().slice(0, 10)}`;
  if (!clickSeen.has(key)) {
    clickSeen.set(key, 1);
    if (clickSeen.size > 50000) clickSeen.clear();
    l.clicks = (l.clicks || 0) + 1;
    if (l.builder && db.builders[l.builder]) db.builders[l.builder].clicks = (db.builders[l.builder].clicks || 0) + 1;
    award(l.owner, 'link_click', { ref: l.slug });
    save();
  }
  res.json({ clicks: l.clicks });
});

social.post('/v1/links', wrap(async (req, res) => {
  const s = requireSession(req, res);
  if (!s) return;
  const { kind = 'trade', marketId, side = 0, builder, headline = '', thesis = '', size = 0, message, signature } = req.body || {};
  if (!['trade', 'parlay', 'duel', 'thesis'].includes(kind)) throw fail('unknown action link type');
  if (!marketId || !(await liveMarket(marketId))) throw fail('pick a live market');
  if (builder && !db.builders[String(builder).toLowerCase()]) throw fail('builder code not found');
  if (String(headline).length > 110 || String(thesis).length > 280) throw fail('headline max 110 and thesis max 280 characters');
  verifyAction(s, 'Action Link', message, signature);
  if (!message.includes(`Market: ${marketId}`)) throw fail('signed message does not match the market');
  const slug = id(5).replace(/[-_]/g, 'x');
  db.links[slug] = {
    slug, owner: s.address, kind, marketId: String(marketId), side: Number(side) === 1 ? 1 : 0, builder: builder ? String(builder).toLowerCase() : null,
    headline: String(headline).trim(), thesis: String(thesis).trim(), size: Math.max(0, Number(size) || 0), message, sig: signature, createdAt: Date.now(), clicks: 0,
  };
  award(s.address, 'action_link', { ref: slug });
  save();
  res.json({ link: db.links[slug] });
}));

// ---------- Market proposals (Builder Studio) ----------
social.get('/v1/proposals', (req, res) => {
  const s = sessionFrom(req);
  const list = db.proposals.slice(0, 60).map((p) => ({ ...p, sig: undefined, message: undefined, author: publicUser(p.author), votes: p.voters.length, voted: s ? p.voters.includes(s.address) : false, voters: undefined }));
  res.json({ proposals: list, total: db.proposals.length });
});

social.post('/v1/proposals', wrap(async (req, res) => {
  const s = requireSession(req, res);
  if (!s) return;
  const { question, category, horizonDays, openingYes, verifyUrl, criteria, ticker, message, signature } = req.body || {};
  const q = String(question || '').trim();
  if (q.length < 12 || q.length > 160) throw fail('question must be 12-160 characters');
  if (!['Crypto', 'Macro', 'Sports', 'Tech', 'Politics'].includes(category)) throw fail('pick a category');
  if (![7, 14, 30, 60].includes(Number(horizonDays))) throw fail('pick a settlement horizon');
  const yes = Number(openingYes);
  if (!(yes >= 5 && yes <= 95)) throw fail('opening YES must be between 5 and 95 cents');
  if (!/^https:\/\/[^\s]{4,300}$/.test(String(verifyUrl || ''))) throw fail('verification URL must be an https link');
  const crit = String(criteria || '').trim();
  if (crit.length < 20 || crit.length > 400) throw fail('settlement criteria must be 20-400 characters');
  verifyAction(s, 'Market Proposal', message, signature);
  if (!message.includes(q)) throw fail('signed message does not contain the question');
  const p = {
    id: id(6), author: s.address, question: q, category, horizonDays: Number(horizonDays), openingYes: yes, verifyUrl: String(verifyUrl), criteria: crit,
    ticker: String(ticker || '').slice(0, 40), status: 'In review', voters: [], message, sig: signature, createdAt: Date.now(), settlesAt: Date.now() + Number(horizonDays) * 864e5,
  };
  db.proposals.unshift(p);
  award(s.address, 'proposal', { ref: p.id });
  save();
  res.json({ proposal: { ...p, voters: undefined, votes: 0 } });
}));

social.post('/v1/proposals/:id/vote', wrap(async (req, res) => {
  const s = requireSession(req, res);
  if (!s) return;
  const p = db.proposals.find((x) => x.id === req.params.id);
  if (!p) throw fail('proposal not found', 404);
  const i = p.voters.indexOf(s.address);
  if (i >= 0) p.voters.splice(i, 1);
  else {
    p.voters.push(s.address);
    if (p.author !== s.address) award(p.author, 'vote_received', { ref: p.id });
  }
  save();
  res.json({ votes: p.voters.length, voted: i < 0 });
}));

// ---------- PvP reputation duels ----------
function duelView(d) {
  return { ...d, sig: undefined, message: undefined, creator: publicUser(d.creator), challenger: d.challenger ? publicUser(d.challenger) : null, market: marketBrief(d.marketId) };
}
social.get('/v1/duels', (req, res) => res.json({ duels: db.duels.slice(0, 60).map(duelView) }));

social.post('/v1/duels', wrap(async (req, res) => {
  const s = requireSession(req, res);
  if (!s) return;
  const { marketId, side = 0, note = '', message, signature } = req.body || {};
  const m = await liveMarket(marketId);
  if (!m) throw fail('pick a live market');
  if (String(note).length > 140) throw fail('note max 140 characters');
  if (db.duels.filter((d) => d.creator === s.address && d.status === 'open').length >= 5) throw fail('you already have 5 open duels');
  verifyAction(s, 'Duel', message, signature);
  if (!message.includes(`Market: ${m.id}`)) throw fail('signed message does not match the market');
  const sd = Number(side) === 1 ? 1 : 0;
  if (m.acceptingOrders === false || !(m.prices[sd] > 0.02 && m.prices[sd] < 0.98)) throw fail('this book is already decided; pick a contested market');
  const d = { id: id(6), marketId: m.id, title: m.question, creator: s.address, side: sd, sideLabel: m.yesNo ? (sd ? 'NO' : 'YES') : m.outcomes[sd], counterLabel: m.yesNo ? (sd ? 'YES' : 'NO') : m.outcomes[1 - sd], entry: m.prices[sd], note: String(note), status: 'open', createdAt: Date.now(), message, sig: signature };
  db.duels.unshift(d);
  award(s.address, 'duel_open', { ref: d.id });
  save();
  res.json({ duel: duelView(d) });
}));

social.post('/v1/duels/:id/accept', wrap(async (req, res) => {
  const s = requireSession(req, res);
  if (!s) return;
  const d = db.duels.find((x) => x.id === req.params.id);
  if (!d) throw fail('duel not found', 404);
  if (d.status !== 'open') throw fail('duel is no longer open');
  if (d.creator === s.address) throw fail('you cannot accept your own duel');
  // No free wins: the book must still be trading and undecided when the challenger takes the other side.
  const m = pm.markets.get(d.marketId) || await getMarketRemote(d.marketId).catch(() => null);
  const px = m?.prices?.[d.side];
  if (!m || m.acceptingOrders === false || !Number.isFinite(px) || px >= 0.995 || px <= 0.005) {
    d.status = 'expired';
    d.expiredAt = Date.now();
    save();
    throw fail('market is no longer live; this duel has expired');
  }
  d.challenger = s.address;
  d.status = 'live';
  d.acceptedAt = Date.now();
  award(s.address, 'duel_accept', { ref: d.id });
  save();
  res.json({ duel: duelView(d) });
}));

/** Expires and settles duels. `max` caps the upstream market reads per run (the Worker has a subrequest budget). */
export async function settleDuels({ max = Infinity } = {}) {
  let reads = 0;
  let changed = false;
  const read = (id) => {
    if (reads >= max) return Promise.reject(new Error('read budget used'));
    reads++;
    return getMarketRemote(id);
  };
  // Open duels whose market has decided or closed can no longer be accepted.
  for (const d of db.duels.filter((x) => x.status === 'open')) {
    let m = pm.markets.get(d.marketId);
    if (!m) {
      if (reads >= max) break;
      m = await read(d.marketId).catch(() => null);
    }
    const px = m?.prices?.[d.side];
    if (!m || m.acceptingOrders === false || px >= 0.995 || px <= 0.005 || (m.endDate && new Date(m.endDate) < new Date())) {
      d.status = 'expired';
      d.expiredAt = Date.now();
      changed = true;
    }
  }
  for (const d of db.duels.filter((x) => x.status === 'live')) {
    let m = pm.markets.get(d.marketId);
    try {
      if (!m) m = await read(d.marketId);
    } catch {
      continue;
    }
    const px = m.prices[d.side];
    const done = (px >= 0.995 || px <= 0.005) && (!m.acceptingOrders || (m.endDate && new Date(m.endDate) < new Date()));
    if (!done) continue;
    d.status = 'settled';
    d.winner = px >= 0.995 ? d.creator : d.challenger;
    d.settledAt = Date.now();
    award(d.winner, 'duel_win', { ref: d.id });
    log('duel settled', d.id);
    changed = true;
  }
  if (changed) save();
}
// Workers may not start timers at load time; the Worker runs settleDuels itself (see worker/hub.js).
if (!config.worker) setInterval(() => settleDuels().catch(() => {}), 5 * 60e3);

// ---------- Points & referrals ----------
social.get('/v1/points', (req, res) => {
  const list = standingsList().slice(0, 100).map((r, i) => ({ rank: i + 1, ...r, user: publicUser(r.address) }));
  res.json({ standings: list, stats: seasonStats(), tiers: TIERS, rules: RULES });
});
social.get('/v1/points/:address', wrap(async (req, res) => {
  if (!isAddress(req.params.address)) throw fail('invalid address');
  res.json(await pointsFor(req.params.address));
}));
social.post('/v1/referral/bind', wrap(async (req, res) => {
  const s = requireSession(req, res);
  if (!s) return;
  const owner = bindReferral(s.address, req.body?.code);
  res.json({ ok: true, referrer: publicUser(owner) });
}));
// On the static site the agent desk runs in the visitor's browser, so the Worker never sees the run itself. The page
// reports each completed run here and the signed-in wallet is credited under the same rule as on the Node server
// (3 points, at most 20 runs a day). The Node server credits runs in POST /api/v1/agent, so this route is Worker-only.
social.post('/v1/agent/run', wrap(async (req, res) => {
  if (!config.worker) throw fail('not found', 404);
  const s = requireSession(req, res);
  if (!s) return;
  const intent = String(req.body?.intent || '');
  if (!/^[a-z0-9_-]{2,40}$/i.test(intent)) throw fail('invalid intent');
  const pts = award(s.address, 'agent_run', { intent });
  res.json({ awarded: pts });
}));
social.post('/v1/checkin', wrap(async (req, res) => {
  const s = requireSession(req, res);
  if (!s) return;
  verifyAction(s, 'Check-in', req.body?.message, req.body?.signature);
  const pts = award(s.address, 'checkin');
  res.json({ awarded: pts, points: await pointsFor(s.address) });
}));
