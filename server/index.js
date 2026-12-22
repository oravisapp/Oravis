// Oravis server: static app, REST + SSE API, MCP endpoint and background live-data pollers.
import express from 'express';
import compression from 'compression';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from './config.js';
import { startChain } from './chain.js';
import { startBooks, pm } from './polymarket.js';
import { startPerps } from './hyperliquid.js';
import { startSignals } from './signals.js';
import { api } from './api.js';
import { social } from './social.js';
import { mountMcp } from './mcp.js';
import { db, flushSync } from './store.js';
import { persistMode } from './persist.js';
import { logger } from './util.js';
import { sessionFrom } from './auth.js';
import { orvsLive, isHolder, overLimit, API_LIMITS } from './orvs.js';

const log = logger('server');
const here = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(here, '..', 'public');
const INDEX = fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8');

const app = express();
app.set('trust proxy', true);
app.disable('x-powered-by');
app.use(compression());
app.use(express.json({ limit: '64kb' }));
app.use((req, res, next) => {
  res.set({ 'x-content-type-options': 'nosniff', 'referrer-policy': 'strict-origin-when-cross-origin' });
  // Action links (/x/:slug) are embeddable by builders; everything else stays same-origin only.
  if (req.path.startsWith('/x/')) res.set('content-security-policy', 'frame-ancestors *');
  else res.set('x-frame-options', 'SAMEORIGIN');
  next();
});
app.use('/api', (req, res, next) => {
  res.set('cache-control', 'no-store');
  res.set('access-control-allow-origin', '*');
  res.set('access-control-allow-headers', 'content-type, authorization');
  if (req.method === 'OPTIONS') return res.status(204).end();
  next();
});
app.use('/mcp', (req, res, next) => {
  res.set('access-control-allow-origin', '*');
  res.set('access-control-allow-headers', 'content-type, mcp-session-id, mcp-protocol-version, authorization');
  res.set('access-control-expose-headers', 'mcp-session-id');
  res.set('access-control-allow-methods', 'POST, GET, DELETE, OPTIONS');
  if (req.method === 'OPTIONS') return res.status(204).end();
  next();
});

app.get('/health', (req, res) => res.json({ ok: true, books: pm.boards.length, store: persistMode(), at: Date.now() }));
// REST requests from outside the site (scripts, bots, other origins): API_LIMITS.anon a minute per IP, and
// API_LIMITS.holder for a signed-in wallet holding the $ORVS holder minimum. The site's own pages are not counted.
app.use('/api/v1', async (req, res, next) => {
  if (!orvsLive() || req.get('sec-fetch-site') === 'same-origin') return next();
  const addr = sessionFrom(req)?.address;
  const holder = addr ? await isHolder(addr) : false;
  const max = holder ? API_LIMITS.holder : API_LIMITS.anon;
  if (overLimit(`api:${holder ? addr : req.ip}`, max)) {
    return res.status(429).json({ error: `Rate limit: ${max} requests a minute.${holder ? '' : ` Sign in with a wallet holding $ORVS for ${API_LIMITS.holder}.`}` });
  }
  next();
});
app.use('/api/v1', api);
app.use('/api', social);
mountMcp(app);
app.use('/api', (req, res) => res.status(404).json({ error: 'not found' }));

app.use(express.static(PUBLIC, {
  index: false,
  setHeaders(res, file) {
    // Privy chunks carry a content hash in their file name, so they never change.
    if (/[\\/]vendor[\\/]privy[\\/]chunks[\\/]/.test(file)) res.set('cache-control', 'public, max-age=31536000, immutable');
    else if (/\.(woff2|png|svg|jpg|webp|ico)$/.test(file)) res.set('cache-control', 'public, max-age=604800');
    else res.set('cache-control', 'no-cache');
  },
}));

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// Every app route serves the SPA shell; action links get their own share-card metadata.
app.get('*', (req, res) => {
  if (path.extname(req.path)) return res.status(404).send('Not found');
  // Social crawlers need absolute image URLs.
  const origin = config.publicUrl || `${req.protocol}://${req.get('x-forwarded-host') || req.get('host')}`;
  let html = INDEX.replace(/content="\/img\/og\.png"/g, `content="${esc(origin)}/img/og.png"`)
    .replace(/(<meta property="og:url" content=")[^"]*"/, `$1${esc(origin + req.path)}"`);
  const m = req.path.match(/^\/x\/([A-Za-z0-9]+)$/);
  if (m && db.links[m[1]]) {
    const l = db.links[m[1]];
    const mk = pm.markets.get(l.marketId);
    const title = l.headline || (mk ? mk.question : `${config.brand.name} action link`);
    const desc = l.thesis || `Live outcome book on ${config.brand.name}, built on Robinhood Chain.`;
    html = html
      .replace(/<title>[^<]*<\/title>/, `<title>${esc(title)} · ${esc(config.brand.name)}</title>`)
      .replace(/(<meta property="og:title" content=")[^"]*"/, `$1${esc(title)}"`)
      .replace(/(<meta property="og:description" content=")[^"]*"/, `$1${esc(desc)}"`)
      .replace(/(<meta name="twitter:title" content=")[^"]*"/, `$1${esc(title)}"`)
      .replace(/(<meta name="twitter:description" content=")[^"]*"/, `$1${esc(desc)}"`);
  }
  res.set('cache-control', 'no-cache').type('html').send(html);
});

app.use((err, req, res, next) => {
  log('error', err.message);
  if (res.headersSent) return;
  res.status(err.status || 500).json({ error: err.type === 'entity.parse.failed' ? 'invalid JSON body' : 'internal error' });
});

startChain();
startBooks();
startPerps();
startSignals();

const server = app.listen(config.port, () => log(`${config.brand.name} live on http://localhost:${config.port}`));

let stopping = false;
const shutdown = async () => {
  if (stopping) return;
  stopping = true;
  log('shutting down');
  setTimeout(() => process.exit(0), 10_000).unref();
  await flushSync();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 3000).unref();
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
