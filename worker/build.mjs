// Bundles the Cloudflare Worker (worker/index.js and the server modules it uses) into dist/worker/index.js
// (outside the folders wrangler watches, so a rebuild does not trigger another one).
// Usage: npm run build:worker (wrangler runs it too, before `wrangler dev` and `wrangler deploy`; see wrangler.toml).
//
// The server modules are shared with the Node server. Three imports are swapped for the Worker:
//   express       -> standalone/shims/express.js (the small router the single-file build also uses)
//   node:crypto   -> standalone/shims/crypto.js  (Web Crypto)
//   ./persist.js  -> worker/persist.js           (the Durable Object keeps the document in Upstash)
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(here, '..');
const SERVER = path.join(ROOT, 'server');
const shim = (name) => path.join(ROOT, 'standalone', 'shims', name);

const ALIASES = {
  express: shim('express.js'),
  'node:crypto': shim('crypto.js'),
  crypto: shim('crypto.js'),
};

const workerShims = {
  name: 'oravis-worker-shims',
  setup(build) {
    build.onResolve({ filter: /.*/ }, (args) => {
      if (ALIASES[args.path]) return { path: ALIASES[args.path] };
      if (args.path === './persist.js' && args.importer.startsWith(SERVER + path.sep)) return { path: path.join(here, 'persist.js') };
      if (/^cloudflare:/.test(args.path)) return { path: args.path, external: true };
      // nodejs_compat provides these two in Workers.
      if (args.path === 'node:zlib' || args.path === 'node:buffer') return { path: args.path, external: true };
      if (/^(node:)?(fs|path|url|http|https|net|os|child_process|worker_threads)$/.test(args.path) || args.path === '@anthropic-ai/sdk') {
        return { errors: [{ text: `${args.path} cannot go into the Worker (imported by ${path.relative(ROOT, args.importer)})` }] };
      }
      return undefined;
    });
  },
};

const out = path.join(ROOT, 'dist', 'worker', 'index.js');
await esbuild.build({
  entryPoints: [path.join(here, 'index.js')],
  outfile: out,
  bundle: true,
  format: 'esm',
  platform: 'browser',
  conditions: ['workerd', 'worker', 'browser'],
  target: ['es2022'],
  minify: false,
  legalComments: 'none',
  logLevel: 'warning',
  plugins: [workerShims],
});
console.log(`wrote ${path.relative(ROOT, out)}`);
