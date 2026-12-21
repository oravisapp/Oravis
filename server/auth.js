// Wallet authentication: EIP-191 personal_sign sign-in and per-action signatures, verified server-side.
import crypto from 'node:crypto';
import { secp256k1 } from '@noble/curves/secp256k1.js';
import { keccak_256 } from '@noble/hashes/sha3.js';
import { config } from './config.js';
import { db, save, lc, ensureUser } from './store.js';
import { isAddress } from './util.js';

const enc = new TextEncoder();
// Plain hex helpers (no Buffer) so this module also runs in the single-file browser build.
// Like Buffer.from(h, 'hex'), decoding stops at the first byte that is not valid hex.
const hex = (b) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
const fromHex = (h) => {
  const s = String(h).replace(/^0x/, '');
  const out = new Uint8Array(s.length >> 1);
  for (let i = 0; i < out.length; i++) {
    const v = /^[0-9a-fA-F]{2}$/.test(s.substr(i * 2, 2)) ? parseInt(s.substr(i * 2, 2), 16) : NaN;
    if (Number.isNaN(v)) return out.slice(0, i);
    out[i] = v;
  }
  return out;
};

export function hashPersonal(message) {
  const body = enc.encode(message);
  const prefix = enc.encode(`\x19Ethereum Signed Message:\n${body.length}`);
  const all = new Uint8Array(prefix.length + body.length);
  all.set(prefix);
  all.set(body, prefix.length);
  return keccak_256(all);
}

export function recoverAddress(message, signature) {
  const sig = fromHex(signature);
  if (sig.length !== 65) throw new Error('signature must be 65 bytes');
  let v = sig[64];
  if (v >= 27) v -= 27;
  if (v !== 0 && v !== 1) throw new Error('bad recovery id');
  const recovered = new Uint8Array(65);
  recovered[0] = v;
  recovered.set(sig.subarray(0, 64), 1);
  const pub = secp256k1.recoverPublicKey(recovered, hashPersonal(message), { prehash: false });
  const full = secp256k1.Point.fromBytes(pub).toBytes(false);
  return `0x${hex(keccak_256(full.subarray(1)).subarray(12))}`;
}

const nonces = new Map(); // addr -> { nonce, exp }

export function issueNonce(address, host) {
  if (!isAddress(address)) throw new Error('invalid address');
  const nonce = crypto.randomBytes(12).toString('hex');
  const issuedAt = new Date().toISOString();
  const domain = host || 'useoravis.app';
  const message = [
    `${domain} wants you to sign in with your Ethereum account:`,
    address,
    '',
    `Sign in to ${config.brand.name}. This request will not trigger a blockchain transaction or cost any gas fees.`,
    '',
    `URI: https://${domain}`,
    'Version: 1',
    `Chain ID: ${config.chain.id}`,
    `Nonce: ${nonce}`,
    `Issued At: ${issuedAt}`,
  ].join('\n');
  nonces.set(lc(address), { nonce, message, exp: Date.now() + 10 * 60e3 });
  if (nonces.size > 5000) nonces.delete(nonces.keys().next().value);
  return { message, nonce };
}

/** The sign-in request waiting for a signature from this address, if any. */
export const pendingNonce = (address) => nonces.get(lc(address)) || null;

/** Puts back a sign-in request kept elsewhere (the Worker stores them, as its process can restart in between). */
export function restoreNonce(address, entry) {
  if (entry && entry.exp > Date.now() && !nonces.has(lc(address))) nonces.set(lc(address), entry);
}

export function verifySignIn(address, message, signature) {
  const a = lc(address);
  const pending = nonces.get(a);
  if (!pending || pending.exp < Date.now()) throw new Error('sign-in request expired, try again');
  if (pending.message !== message) throw new Error('message mismatch');
  const rec = recoverAddress(message, signature);
  if (lc(rec) !== a) throw new Error('signature does not match wallet');
  nonces.delete(a);
  const token = crypto.randomBytes(24).toString('base64url');
  db.sessions[token] = { address: a, exp: Date.now() + 14 * 24 * 3600e3 };
  const u = ensureUser(a);
  if (!u.verifiedAt) u.verifiedAt = Date.now();
  save();
  return { token, address: a };
}

export function sessionFrom(req) {
  const h = req.headers.authorization || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : null;
  if (!token) return null;
  const s = db.sessions[token];
  if (!s || s.exp < Date.now()) return null;
  return { ...s, token };
}

export function requireSession(req, res) {
  const s = sessionFrom(req);
  if (!s) {
    res.status(401).json({ error: 'Sign in with your wallet first.' });
    return null;
  }
  return s;
}

// Verifies a per-action EIP-191 signature: the message must name the action, the signer and a fresh timestamp.
export function verifyAction(session, action, message, signature) {
  if (typeof message !== 'string' || typeof signature !== 'string') throw new Error('signature required');
  if (!message.startsWith(`${config.brand.name} · ${action}`)) throw new Error('wrong action in signed message');
  const addrLine = message.match(/^Address: (0x[0-9a-fA-F]{40})$/m);
  const tsLine = message.match(/^Timestamp: (\d{13})$/m);
  if (!addrLine || lc(addrLine[1]) !== session.address) throw new Error('signed address mismatch');
  if (!tsLine || Math.abs(Date.now() - Number(tsLine[1])) > 15 * 60e3) throw new Error('signature expired, sign again');
  const rec = recoverAddress(message, signature);
  if (lc(rec) !== session.address) throw new Error('signature does not match wallet');
  return true;
}
