// Disk persistence for the JSON document store: atomic write-then-rename, with a copy of any corrupt file kept aside.
// The single-file browser build swaps this module for one backed by localStorage.
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';

const FILE = path.join(config.dataDir, 'db.json');

/** Returns the stored document, or null when there is none yet. Throws on a corrupt file after keeping a copy. */
export function readStore() {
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

export function writeStore(json) {
  const tmp = `${FILE}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, json);
  fs.renameSync(tmp, FILE);
}

export function writeStoreSync(json) {
  fs.writeFileSync(FILE, json);
}
