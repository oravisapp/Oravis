// Writes build/: the ABI and bytecode the deploy page uses, plus a Standard JSON input for explorer
// verification that holds only the sources OravisStaking imports (no test mocks).
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const NAME = 'OravisStaking';
const SOURCE = 'src/OravisStaking.sol';
const art = JSON.parse(fs.readFileSync(path.join(ROOT, 'artifacts', SOURCE, `${NAME}.json`), 'utf8'));
const dbg = JSON.parse(fs.readFileSync(path.join(ROOT, 'artifacts', SOURCE, `${NAME}.dbg.json`), 'utf8'));
const info = JSON.parse(fs.readFileSync(path.join(ROOT, 'artifacts', SOURCE, dbg.buildInfo), 'utf8'));

// walk the import graph from the contract
const sources = info.input.sources;
const keep = new Set();
const resolve = (from, spec) => (spec.startsWith('.') ? path.posix.normalize(path.posix.join(path.posix.dirname(from), spec)) : spec);
(function walk(file) {
  if (keep.has(file)) return;
  if (!sources[file]) throw new Error(`missing source ${file}`);
  keep.add(file);
  for (const m of sources[file].content.matchAll(/^\s*import\s+(?:[^"']*from\s+)?["']([^"']+)["'];/gm)) walk(resolve(file, m[1]));
})(SOURCE);

const input = { ...info.input, sources: Object.fromEntries([...keep].sort().map((f) => [f, sources[f]])) };
const out = path.join(ROOT, 'build');
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, `${NAME}.standard-input.json`), JSON.stringify(input, null, 2) + '\n');
fs.writeFileSync(path.join(out, `${NAME}.json`), JSON.stringify({
  contractName: NAME,
  sourceName: SOURCE,
  compiler: `v${info.solcLongVersion}`,
  settings: { optimizer: info.input.settings.optimizer, evmVersion: info.input.settings.evmVersion },
  constructor: 'constructor(address token_, uint64 cooldown_, address owner_)',
  abi: art.abi,
  bytecode: art.bytecode,
  deployedBytecode: art.deployedBytecode,
}, null, 2) + '\n');
// the owner deploy page at /deploy/staking.html loads the same build
fs.mkdirSync(path.join(ROOT, '..', 'public', 'deploy'), { recursive: true });
fs.copyFileSync(path.join(out, `${NAME}.json`), path.join(ROOT, '..', 'public', 'deploy', `${NAME}.json`));
console.log(`build/${NAME}.json and build/${NAME}.standard-input.json (${keep.size} sources, solc ${info.solcLongVersion})`);
