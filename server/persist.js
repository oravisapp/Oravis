// Persistence for the JSON document store. Two backends:
//   - a file in DATA_DIR, written atomically (write-then-rename), with a copy of any corrupt file kept aside;
//   - Upstash Redis over its REST API, for hosts without a persistent disk such as Render's free plan. It is used
//     when UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN are set. The document is stored gzipped under one key
//     and written at most once every REMOTE_EVERY ms, which keeps a busy month well inside the free command quota.
// The single-file browser build swaps this module for one backed by localStorage.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { config } from './config.js';
import { logger, sleep } from './util.js';

const log = logger('persist');
const FILE = path.join(config.dataDir, 'db.json');
const R = config.redis;
const REMOTE = Boolean(R.url && R.token);
const REMOTE_EVERY = 20_000;
const MAX_VALUE = 9 * 1024 * 1024; // Upstash rejects requests over 10 MB

async function redis(cmd) {
  const res = await fetch(R.url, {
    method: 'POST',
    headers: { authorization: `Bearer ${R.token}`, 'content-type': 'application/json' },
    body: JSON.stringify(cmd),
    signal: AbortSignal.timeout(15_000),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || body.error) throw new Error(body.error || `HTTP ${res.status}`);
  return body.result;
}

const encode = (json) => 'gz:' + zlib.gzipSync(json).toString('base64');
const decode = (v) => JSON.parse(String(v).startsWith('gz:') ? zlib.gunzipSync(Buffer.from(String(v).slice(3), 'base64')).toString('utf8') : v);

// Remote writes stay off until a read has succeeded, so a failed read can never overwrite stored data.
let remoteReady = false;
let initial = null;

if (REMOTE) {
  for (let attempt = 1; attempt <= 5 && !remoteReady; attempt++) {
    let raw;
    try {
      raw = await redis(['GET', R.key]);
    } catch (e) {
      log(`Upstash read failed (${attempt}/5): ${e.message}`);
      if (attempt < 5) await sleep(1500 * attempt);
      continue;
    }
    if (raw == null) {
      log(`Upstash: no document under "${R.key}" yet, starting empty`);
      remoteReady = true;
      break;
    }
    try {
      initial = decode(raw);
      log(`Upstash: loaded "${R.key}" (${(String(raw).length / 1024).toFixed(1)} KB stored)`);
      remoteReady = true;
    } catch (e) {
      const aside = `${R.key}:corrupt-${Date.now()}`;
      try {
        await redis(['SET', aside, raw]);
        log(`Upstash: stored document is unreadable (${e.message}); kept a copy as "${aside}" and starting empty`);
        remoteReady = true;
      } catch (e2) {
        log(`Upstash: stored document is unreadable and could not be copied aside (${e2.message})`);
      }
      break;
    }
  }
  if (!remoteReady) log('Upstash unreachable: running WITHOUT persistence so the stored document is not overwritten');
}

/** Which backend is in use: "upstash", "file", or "off" when Upstash was configured but could not be read. */
export const persistMode = () => (REMOTE ? (remoteReady ? 'upstash' : 'off') : 'file');

/** Returns the stored document, or null when there is none yet. Throws on a corrupt file after keeping a copy. */
export function readStore() {
  if (REMOTE) return initial;
  fs.mkdirSync(config.dataDir, { recursive: true });
  if (!fs.existsSync(FILE)) return null;
  try {
    return JSON.parse(fs.readFileSync(FILE, 'utf8'));
  } catch (e) {
    try {
      fs.copyFileSync(FILE, `${FILE}.corrupt-${Date.now()}`);
    } catch {}
    throw e;
  }
}

// ---- remote write queue: keeps only the latest document and sends it no more than once per REMOTE_EVERY ----
let pending = null;
let timer = null;
let inflight = null;
let lastSent = 0;

function schedule() {
  if (timer || pending == null) return;
  timer = setTimeout(() => {
    timer = null;
    push();
  }, Math.max(0, lastSent + REMOTE_EVERY - Date.now()));
}

async function push() {
  if (inflight) await inflight.catch(() => {});
  if (pending == null || !remoteReady) return;
  const json = pending;
  pending = null;
  lastSent = Date.now();
  const value = encode(json);
  if (value.length > MAX_VALUE) {
    log(`document is ${(value.length / 1048576).toFixed(1)} MB gzipped, too large for Upstash; not saved`);
    return;
  }
  inflight = redis(['SET', R.key, value]);
  try {
    await inflight;
  } catch (e) {
    log('Upstash write failed, will retry:', e.message);
    if (pending == null) pending = json;
    schedule();
  } finally {
    inflight = null;
  }
}

export function writeStore(json) {
  if (REMOTE) {
    pending = json;
    schedule();
    return;
  }
  const tmp = `${FILE}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, json);
  fs.renameSync(tmp, FILE);
}

/** Final write on shutdown. Returns a promise for the remote backend, which the caller should await. */
export function writeStoreSync(json) {
  if (REMOTE) {
    if (timer) clearTimeout(timer);
    timer = null;
    pending = json;
    return push();
  }
  fs.writeFileSync(FILE, json);
}
