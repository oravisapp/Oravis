// Durable JSON document store with atomic, debounced writes. Small, dependency-free, good to ~100k rows.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { config } from './config.js';
import { logger } from './util.js';

const log = logger('store');
const FILE = path.join(config.dataDir, 'db.json');

const EMPTY = () => ({
  users: {}, // addr -> { address, handle, bio, hue, createdAt, verifiedAt }
  posts: [], // { id, author, body, tickers, marketId, sig, message, createdAt, likes, replies, parent }
  follows: {}, // addr -> [addr]
  likes: {}, // postId -> [addr]
  sessions: {}, // token -> { address, exp }
  builders: {}, // code -> { code, owner, feeBps, recipient, url, sig, createdAt, clicks, routed }
  links: {}, // slug -> { slug, owner, kind, marketId, builder, headline, thesis, size, sig, createdAt, clicks }
  proposals: [], // market proposals from Builder Studio
  points: {}, // addr -> { total, pillars:{}, events:[], daily:{} }
  referrals: {}, // addr -> { code, referrer, boundAt }
  signals: [], // tracked agent calls
  duels: [], // PvP reputation duels
  stats: { visits: 0 },
});

export const db = load();

function load() {
  try {
    fs.mkdirSync(config.dataDir, { recursive: true });
    if (fs.existsSync(FILE)) {
      const data = JSON.parse(fs.readFileSync(FILE, 'utf8'));
      return { ...EMPTY(), ...data };
    }
  } catch (e) {
    log('load failed, starting fresh', e.message);
    try {
      fs.copyFileSync(FILE, `${FILE}.corrupt-${Date.now()}`);
    } catch {}
  }
  return EMPTY();
}

let timer = null;
let writing = false;
export function save() {
  if (timer) return;
  timer = setTimeout(flush, 600);
}
function flush() {
  timer = null;
  if (writing) return save();
  writing = true;
  const tmp = `${FILE}.${process.pid}.tmp`;
  try {
    // Expired sessions are dropped on every write.
    const now = Date.now();
    for (const [k, s] of Object.entries(db.sessions)) if (s.exp < now) delete db.sessions[k];
    fs.writeFileSync(tmp, JSON.stringify(db));
    fs.renameSync(tmp, FILE);
  } catch (e) {
    log('write failed', e.message);
  } finally {
    writing = false;
  }
}
export function flushSync() {
  if (timer) clearTimeout(timer);
  timer = null;
  try {
    fs.writeFileSync(FILE, JSON.stringify(db));
  } catch (e) {
    log('final write failed', e.message);
  }
}

export const id = (n = 10) => crypto.randomBytes(n).toString('base64url');

export const lc = (a) => String(a || '').toLowerCase();

export function user(addr) {
  const a = lc(addr);
  return db.users[a] || null;
}

export function ensureUser(addr) {
  const a = lc(addr);
  if (!db.users[a]) {
    db.users[a] = { address: a, handle: null, bio: '', hue: parseInt(a.slice(2, 6), 16) % 360, createdAt: Date.now() };
    save();
  }
  return db.users[a];
}

export function publicUser(addr) {
  const a = lc(addr);
  const u = db.users[a];
  const followers = Object.values(db.follows).filter((list) => list.includes(a)).length;
  const following = (db.follows[a] || []).length;
  const posts = db.posts.filter((p) => p.author === a).length;
  return {
    address: a,
    handle: u?.handle || null,
    bio: u?.bio || '',
    hue: u?.hue ?? parseInt(a.slice(2, 6), 16) % 360,
    createdAt: u?.createdAt || null,
    verified: Boolean(u?.verifiedAt),
    followers,
    following,
    posts,
    points: Math.round(db.points[a]?.total || 0),
  };
}
