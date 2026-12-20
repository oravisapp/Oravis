// node:crypto stand-in for the browser build: just the two calls the server modules make.
const webcrypto = globalThis.crypto;

const encode = (bytes, enc) => {
  if (enc === 'hex') return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  const b64 = btoa(String.fromCharCode(...bytes));
  return enc === 'base64url' ? b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') : b64;
};

export function randomBytes(n) {
  const bytes = webcrypto.getRandomValues(new Uint8Array(n));
  return { toString: (enc = 'hex') => encode(bytes, enc) };
}

export function randomUUID() {
  if (typeof webcrypto.randomUUID === 'function') return webcrypto.randomUUID();
  // Plain-http pages have no randomUUID; build a v4 UUID by hand.
  const b = webcrypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = encode(b, 'hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export default { randomBytes, randomUUID };
