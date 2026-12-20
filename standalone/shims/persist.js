// Browser persistence for the JSON document store: one localStorage entry per browser profile.
// Everything a visitor signs (posts, points, duels, builder codes) stays in their own browser.
const KEY = 'oravis.db.v1';

export function readStore() {
  const raw = localStorage.getItem(KEY);
  return raw ? JSON.parse(raw) : null;
}

export function writeStore(json) {
  localStorage.setItem(KEY, json);
}

export const writeStoreSync = writeStore;
