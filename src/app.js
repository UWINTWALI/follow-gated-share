/** Wires the parts together. Shared by server.js and api/index.js. */
import { config } from './config.js';
import { createRequestHandler } from './routes.js';
import { createState } from './state.js';
import { openStorage } from './storage.js';

export function createApp() {
  const storage = openStorage(config.dataDir);
  const state = createState(storage);
  return { storage, state, handler: createRequestHandler({ state, storage }) };
}
