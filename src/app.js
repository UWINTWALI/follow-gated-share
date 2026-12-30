/** Wires the parts together. Shared by server.js and api/index.js. */
import { config } from './config.js';
import { createRequestHandler } from './routes.js';
import { createState } from './state.js';
import { openStorage } from './storage.js';

/** @param {{allowLocalFiles?: boolean}} options false on hosts that don't keep files */
export function createApp({ allowLocalFiles = true } = {}) {
  const storage = openStorage(config.dataDir, allowLocalFiles);
  const state = createState(storage);
  return { storage, state, handler: createRequestHandler({ state, storage }) };
}
