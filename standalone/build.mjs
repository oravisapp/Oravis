// Builds dist/oravis.html: the whole Oravis site (app, server engine, styles, fonts, logo) in one HTML file.
// Usage: npm run build:html
// Optional, non-secret settings baked into the file: TOKEN_CA, X_URL, X_HANDLE, PUBLIC_URL, API_ORIGIN, PRIVY_APP_ID,
// RH_RPC, RH_EXPLORER, BRAND_NAME, BRAND_TICKER, SOCIAL_API (URL of the shared social API, e.g. the Cloudflare Worker;
// leave unset to keep posts, profiles and points in each visitor's browser). ORAVIS_OUT changes where the file is written.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(here, '..');
const PUBLIC = path.join(ROOT, 'public');
const OUT = process.env.ORAVIS_OUT ? path.resolve(process.env.ORAVIS_OUT) : path.join(ROOT, 'dist', 'oravis.html');

const shim = (name) => path.join(here, 'shims', name);
const ALIASES = {
  express: shim('express.js'),
  'node:crypto': shim('crypto.js'),
  crypto: shim('crypto.js'),
  '@anthropic-ai/sdk': shim('anthropic.js'),
};

const browserShims = {
  name: 'oravis-browser-shims',
  setup(build) {
    build.onResolve({ filter: /.*/ }, (args) => {
      if (ALIASES[args.path]) return { path: ALIASES[args.path] };
      if (/^\.\/persist\.js$/.test(args.path) && args.importer.startsWith(path.join(ROOT, 'server'))) return { path: shim('persist.js') };
      if (/^(node:)?(fs|path|url|http|net|os|child_process)$/.test(args.path)) {
        return { errors: [{ text: `${args.path} is Node-only and cannot go into the single-file build (imported by ${path.relative(ROOT, args.importer)})` }] };
      }
      return undefined;
    });
  },
};

const js = await esbuild.build({
  entryPoints: [path.join(here, 'entry.js')],
  bundle: true,
  format: 'iife',
  platform: 'browser',
  target: ['es2022'],
  minify: true,
  legalComments: 'none',
  write: false,
  logLevel: 'warning',
  // config.js only reads import.meta under Node, which this build never runs.
  logOverride: { 'empty-import-meta': 'silent' },
  plugins: [browserShims],
});
const bundle = js.outputFiles[0].text;

// Styles, in the same order as index.html, with the fonts inlined.
const html = fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8');
const cssFiles = [...html.matchAll(/<link rel="stylesheet" href="([^"]+)">/g)].map((m) => m[1]);
let css = cssFiles.map((f) => fs.readFileSync(path.join(PUBLIC, f), 'utf8')).join('\n');
css = css.replace(/url\('(\/fonts\/[^']+\.woff2)'\)/g, (_, f) => `url(data:font/woff2;base64,${fs.readFileSync(path.join(PUBLIC, f)).toString('base64')})`);
if (/url\(['"]?\//.test(css)) throw new Error('a stylesheet still points at a server path');
css = (await esbuild.transform(css, { loader: 'css', minify: true })).code;

// One copy of the logo, as a compact SVG data URI shared by the favicon, the loader and the app.
const svg = fs.readFileSync(path.join(PUBLIC, 'img', 'logo.svg'), 'utf8').replace(/\s+/g, ' ').trim();
const logo = `data:image/svg+xml,${svg.replace(/"/g, "'").replace(/[%#<>\n]/g, (c) => encodeURIComponent(c))}`;

const ENV_KEYS = ['TOKEN_CA', 'X_URL', 'X_HANDLE', 'PUBLIC_URL', 'API_ORIGIN', 'PRIVY_APP_ID', 'RH_RPC', 'RH_EXPLORER', 'BRAND_NAME', 'BRAND_TICKER', 'SOCIAL_API', 'STAKING_CA'];
const env = Object.fromEntries(ENV_KEYS.filter((k) => process.env[k]).map((k) => [k, process.env[k]]));

const safeScript = (s) => s.replace(/<\/script/gi, '<\\/script').replace(/<!--/g, '<\\!--');
const config = `window.ORAVIS_STANDALONE=true;window.ORAVIS_ENV=${JSON.stringify(env)};window.ORAVIS_LOGO=${JSON.stringify(logo)};` +
  `(function(){var l=document.createElement('link');l.rel='icon';l.type='image/svg+xml';l.href=window.ORAVIS_LOGO;document.head.appendChild(l);})();`;

let page = html
  .replace(/\s*<link rel="(?:icon|apple-touch-icon|preload|modulepreload)"[^>]*>/g, '')
  .replace(/\s*<meta (?:property|name)="(?:og|twitter):image"[^>]*>/g, '')
  .replace(/\s*<link rel="stylesheet" href="[^"]+">/g, '')
  .replace('</head>', `  <style>${css}</style>\n  <script>${safeScript(config)}</script>\n</head>`)
  .replace('<img src="/img/logo.svg" alt="">', '<img alt=""><script>document.currentScript.previousElementSibling.src=window.ORAVIS_LOGO;</script>')
  .replace(/\s*<script type="module" src="\/js\/app\.js"><\/script>/, '\n  <script>__BUNDLE__</script>');

// The shell itself must not point at any server path (the bundle keeps its own fallbacks for the hosted site).
for (const leftover of ['/css/', '/js/', '/img/', '/fonts/', '/favicon']) {
  if (page.includes(`"${leftover}`) || page.includes(`'${leftover}`)) throw new Error(`page still references ${leftover}`);
}
page = page.replace('__BUNDLE__', () => safeScript(bundle));

fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, page);
console.log(`wrote ${path.relative(ROOT, OUT)} (${(page.length / 1024).toFixed(0)} KB)`);
