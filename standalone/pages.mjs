// Builds dist/site/: the static Oravis site served by GitHub Pages at useoravis.app.
// Usage: npm run build:pages
//
// It is the single-file build plus the few files a static host can serve next to it: the Privy login
// bundle, the share image, icons, a CNAME for the custom domain and a 404 page that sends old path URLs
// (/markets) to their hash route (/#/markets). There is no Node server behind it, so the developer docs
// point at a locally run server for the REST and MCP endpoints.
//
// Settings, all optional: PAGES_DOMAIN (default useoravis.app), PRIVY_APP_ID (default the Oravis app,
// "off" to use the built-in wallet picker), API_ORIGIN (default http://localhost:3000), SOCIAL_API (URL of
// the social API Worker, e.g. https://oravis.<account>.workers.dev; without it, sign-ins, posts and points
// stay in each visitor's browser). Once the Node server is deployed on the same domain, host that instead of
// this folder.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(here, '..');
const PUBLIC = path.join(ROOT, 'public');
const SITE = path.join(ROOT, 'dist', 'site');

const domain = (process.env.PAGES_DOMAIN || 'useoravis.app').replace(/^https?:\/\//, '').replace(/\/+$/, '');
const origin = `https://${domain}`;
const privy = process.env.PRIVY_APP_ID === 'off' ? '' : process.env.PRIVY_APP_ID || 'cmxwwkjpq009r0hlcstb524ol';

fs.rmSync(SITE, { recursive: true, force: true });
fs.mkdirSync(SITE, { recursive: true });

// PRIVY_APP_ID=off must not reach the page as an app id.
const { PRIVY_APP_ID: _privySetting, ...buildEnv } = process.env;
execFileSync(process.execPath, [path.join(here, 'build.mjs')], {
  stdio: 'inherit',
  env: {
    ...buildEnv,
    ORAVIS_OUT: path.join(SITE, 'index.html'),
    PUBLIC_URL: origin,
    API_ORIGIN: process.env.API_ORIGIN || 'http://localhost:3000',
    ...(privy ? { PRIVY_APP_ID: privy } : {}),
  },
});

// Share cards need absolute image URLs, which the single file leaves out.
const indexPath = path.join(SITE, 'index.html');
let index = fs.readFileSync(indexPath, 'utf8');
const head = [
  `<link rel="canonical" href="${origin}/">`,
  `<meta property="og:image" content="${origin}/img/og.png">`,
  `<meta name="twitter:image" content="${origin}/img/og.png">`,
  '<link rel="icon" href="/favicon-32.png" sizes="32x32" type="image/png">',
  '<link rel="apple-touch-icon" href="/apple-touch-icon.png">',
].map((l) => `  ${l}\n`).join('');
if (!index.includes('</head>')) throw new Error('index.html has no </head>');
index = index.replace(/<meta property="og:url" content="[^"]*">/, `<meta property="og:url" content="${origin}/">`);
index = index.replace('</head>', `${head}</head>`);
fs.writeFileSync(indexPath, index);

const copy = (rel) => fs.cpSync(path.join(PUBLIC, rel), path.join(SITE, rel), { recursive: true });
if (privy) copy('js/vendor/privy');
copy('deploy'); // owner tool: /deploy/staking.html deploys the $ORVS staking contract from the owner's wallet
for (const f of ['img/og.png', 'img/logo-256.png', 'img/logo.svg', 'img/icon-192.png', 'img/icon-512.png', 'favicon.svg', 'favicon-32.png', 'apple-touch-icon.png']) copy(f);

// GitHub Pages answers unknown paths with 404.html. Send them to the same route in the hash router.
fs.writeFileSync(path.join(SITE, '404.html'), `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>Oravis</title>
  <meta name="robots" content="noindex">
  <script>
    (function () {
      var p = location.pathname.replace(/\\/+$/, '') || '/';
      location.replace('/#' + p + location.search);
    })();
  </script>
</head>
<body>
  <p><a href="/">Oravis</a></p>
</body>
</html>
`);

fs.writeFileSync(path.join(SITE, 'CNAME'), `${domain}\n`);
fs.writeFileSync(path.join(SITE, '.nojekyll'), '');
fs.writeFileSync(path.join(SITE, 'robots.txt'), `User-agent: *\nAllow: /\n`);

const size = (dir) => fs.readdirSync(dir, { withFileTypes: true })
  .reduce((n, e) => n + (e.isDirectory() ? size(path.join(dir, e.name)) : fs.statSync(path.join(dir, e.name)).size), 0);
console.log(`wrote dist/site for ${origin} (${(size(SITE) / 1048576).toFixed(1)} MB, Privy ${privy ? 'on' : 'off'}, social API ${process.env.SOCIAL_API && !/^off$/i.test(process.env.SOCIAL_API) ? process.env.SOCIAL_API : 'in the browser'})`);
