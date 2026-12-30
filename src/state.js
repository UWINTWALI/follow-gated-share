/**
 * Reads the app's data through a very short cache.
 *
 * Several copies of the app can run at once (Netlify and Vercel start them as needed), so storage
 * is always the truth. Memory only saves a busy post from one database read per view.
 */
import { sampleData } from './hook.js';

// Also the longest time an edit can take to reach visitors on another copy.
const CACHE_MS = 5_000;

export function createState(storage, cacheMs = CACHE_MS) {
  let cached = null;
  let cachedAt = 0;
  let loading = null;

  async function load() {
    const data = await storage.load();
    if (data) return data;
    const sample = sampleData();
    try {
      await storage.init(sample);
      return sample;
    } catch (error) {
      // Another copy may have set things up at the same moment. Use its data.
      const existing = await storage.load();
      if (existing) return existing;
      throw error;
    }
  }

  async function refresh() {
    const startedAt = Date.now();
    cached = await load();
    cachedAt = startedAt;
    return cached;
  }

  /** Data for visitors: up to `cacheMs` old, or older if storage is unreachable. */
  async function read() {
    if (cached && Date.now() - cachedAt < cacheMs) return cached;
    // Visits that arrive together share one read.
    loading ??= refresh().finally(() => { loading = null; });
    try {
      return await loading;
    } catch (error) {
      if (!cached) throw error;
      console.error('Could not refresh, using older data:', error.message);
      cachedAt = Date.now();   // wait before trying again
      return cached;
    }
  }

  return {
    read,
    /** Data for the admin: always straight from storage. */
    readFresh: refresh,
    /** Call after a change, so visitors to this copy see it on their next request. */
    expire() { cachedAt = 0; },
  };
}
