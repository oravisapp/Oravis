// Hands the Worker's plain-text settings to server/config.js, which reads globalThis.ORAVIS_ENV outside Node.
// It must be the first import of worker/index.js, so it runs before config.js is evaluated.
import { env } from 'cloudflare:workers';

const KEYS = ['PUBLIC_URL', 'BRAND_NAME', 'BRAND_TICKER', 'X_URL', 'X_HANDLE', 'RH_RPC', 'RH_EXPLORER', 'TOKEN_CA', 'STAKING_CA'];
const vars = env || {};
globalThis.ORAVIS_ENV = Object.fromEntries(KEYS.filter((k) => typeof vars[k] === 'string' && vars[k]).map((k) => [k, vars[k]]));
