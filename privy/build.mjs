// Bundles the Privy login island (privy/connector.jsx) into public/js/vendor/privy/.
// The output is committed so the server needs no build step; rerun after upgrading @privy-io/react-auth.
import { build } from 'esbuild';
import { rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const outdir = `${root}public/js/vendor/privy`;

await rm(outdir, { recursive: true, force: true });
const result = await build({
  entryPoints: { privy: `${root}privy/connector.jsx` },
  outdir,
  bundle: true,
  splitting: true,
  format: 'esm',
  platform: 'browser',
  target: ['es2020'],
  minify: true,
  jsx: 'automatic',
  legalComments: 'none',
  chunkNames: 'chunks/[name]-[hash]',
  define: {
    'process.env.NODE_ENV': '"production"',
    global: 'globalThis',
  },
  logLevel: 'warning',
  metafile: true,
});
const bytes = Object.values(result.metafile.outputs).reduce((s, o) => s + o.bytes, 0);
console.log(`wrote public/js/vendor/privy (${Object.keys(result.metafile.outputs).length} files, ${(bytes / 1024 / 1024).toFixed(2)} MB)`);
