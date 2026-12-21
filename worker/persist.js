// Stands in for server/persist.js inside the Worker. The store starts empty at load time (Workers may not do I/O
// while modules load); the Durable Object fills it from Upstash and takes over the writes through onWrite().
let writer = null;

/** The Durable Object registers the function that queues a write of the latest document. */
export function onWrite(fn) {
  writer = fn;
}

export const readStore = () => null;

export function writeStore(json) {
  writer?.(json);
}

export const writeStoreSync = writeStore;

export const persistMode = () => 'upstash';
