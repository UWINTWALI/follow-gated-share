/**
 * Where data is kept: Supabase when its settings are present, otherwise local files.
 * Both offer the same methods, and each write changes only what it names, so copies of
 * the app running side by side don't overwrite each other.
 */
import fs from 'node:fs';
import path from 'node:path';
import { HttpError } from './http.js';

const REQUEST_TIMEOUT_MS = 10_000;

/** For development and tests. Safe for one running copy only. */
export function fileStorage(dir) {
  const uploads = path.join(dir, 'uploads');
  const file = path.join(dir, 'db.json');
  fs.mkdirSync(uploads, { recursive: true });

  const read = () => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null);
  function write(data) {
    // Rename is all or nothing, so a crash can't leave half a file.
    fs.writeFileSync(`${file}.tmp`, JSON.stringify(data, null, 2));
    fs.renameSync(`${file}.tmp`, file);
  }
  function change(edit) {
    const data = read();
    edit(data);
    write(data);
  }

  let loginAttempts = [];

  return {
    name: 'local files',
    uploads,
    load: async () => read(),
    init: async data => write(data),

    addHook: async hook => change(data => { data.hooks.push(hook); }),
    updateHook: async hook => change(data => {
      const index = data.hooks.findIndex(h => h.id === hook.id);
      data.hooks[index] = { ...hook, stats: data.hooks[index].stats };
    }),
    deleteHook: async id => change(data => { data.hooks = data.hooks.filter(h => h.id !== id); }),
    setHome: async id => change(data => { data.home = id; }),
    addCount: async (id, key) => change(data => {
      const hook = data.hooks.find(h => h.id === id);
      if (hook) hook.stats[key]++;
    }),

    async allowLoginAttempt(max, windowSeconds) {
      loginAttempts = loginAttempts.filter(time => time > Date.now() - windowSeconds * 1000);
      if (loginAttempts.length >= max) return false;
      loginAttempts.push(Date.now());
      return true;
    },
    clearLoginAttempts: async () => { loginAttempts = []; },

    createUploadUrl: async name => `/api/admin/upload/${name}`,
    saveImage: async (name, type, bytes) => fs.writeFileSync(path.join(uploads, name), bytes),
    imageUrl: storedPath => storedPath,
  };
}

export function supabaseStorage(url, key) {
  const base = new URL(url).origin;
  // Older service_role keys are JWTs and also need the Authorization header.
  const auth = { apikey: key, ...(key.startsWith('eyJ') ? { Authorization: `Bearer ${key}` } : {}) };

  async function call(method, route, body, headers = {}) {
    const isRaw = Buffer.isBuffer(body);
    const response = await fetch(base + route, {
      method,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      headers: { ...auth, ...(isRaw ? {} : { 'Content-Type': 'application/json' }), ...headers },
      body: isRaw ? body : body && JSON.stringify(body),
    });
    const text = await response.text();
    if (!response.ok) {
      const error = new Error(`Supabase ${method} ${route.split('?')[0]} failed (${response.status}): ${text.slice(0, 300)}`);
      error.status = response.status;
      throw error;
    }
    return text ? JSON.parse(text) : null;
  }

  const toRow = ({ id, slug, stats, ...data }) => ({ id, slug, data });
  const fromRow = row => ({
    ...row.data,
    id: row.id,
    slug: row.slug,
    stats: { views: row.views, linkPasted: row.link_pasted, unlocked: row.unlocked },
  });

  /** The database has the final say on duplicates, even when two edits arrive together. */
  async function saveRow(method, route, row) {
    try {
      await call(method, route, row, { Prefer: 'return=minimal' });
    } catch (error) {
      if (error.status === 409) throw new HttpError('Another hook already uses that address.');
      throw error;
    }
  }

  return {
    name: 'Supabase',

    async load() {
      const [rows, [settings]] = await Promise.all([
        call('GET', '/rest/v1/hooks?select=*&order=created_at,id'),
        call('GET', '/rest/v1/settings?select=*&id=eq.1'),
      ]);
      if (!settings) {
        if (rows.length) throw new Error('Supabase has hooks but no settings row. Refusing to add sample data.');
        return null;
      }
      return { secret: settings.secret, password: settings.password, home: settings.home || '', hooks: rows.map(fromRow) };
    },

    // Settings go last: their presence marks a complete setup.
    async init({ secret, password, home, hooks }) {
      const rows = hooks.map(hook => ({
        ...toRow(hook), views: hook.stats.views, link_pasted: hook.stats.linkPasted, unlocked: hook.stats.unlocked,
      }));
      if (rows.length) await call('POST', '/rest/v1/hooks', rows, { Prefer: 'return=minimal' });
      await call('POST', '/rest/v1/settings', { id: 1, secret, password, home: home || null }, { Prefer: 'return=minimal' });
    },

    addHook: hook => saveRow('POST', '/rest/v1/hooks', toRow(hook)),
    updateHook: hook => saveRow('PATCH', `/rest/v1/hooks?id=eq.${hook.id}`, toRow(hook)),
    deleteHook: id => call('DELETE', `/rest/v1/hooks?id=eq.${id}`),
    setHome: id => call('PATCH', '/rest/v1/settings?id=eq.1', { home: id || null }, { Prefer: 'return=minimal' }),
    addCount: (id, key) => call('POST', '/rest/v1/rpc/add_hook_counts', {
      hook: id, v: Number(key === 'views'), l: Number(key === 'linkPasted'), u: Number(key === 'unlocked'),
    }),

    async allowLoginAttempt(max, windowSeconds) {
      try {
        return await call('POST', '/rest/v1/rpc/allow_login_attempt', { max_attempts: max, window_seconds: windowSeconds });
      } catch (error) {
        // Refuse rather than skip the limit when the database is missing the function.
        if (error.status === 404) throw new HttpError('The database needs an update. Run supabase.sql again in Supabase.', 503);
        throw error;
      }
    },
    clearLoginAttempts: () => call('POST', '/rest/v1/rpc/clear_login_attempts', {}),

    /** A one-time address the browser can upload to directly, without seeing the secret key. */
    async createUploadUrl(name) {
      const { url: signed } = await call('POST', `/storage/v1/object/upload/sign/covers/${name}`, {});
      return `${base}/storage/v1${signed}`;
    },
    saveImage: (name, type, bytes) => call('POST', `/storage/v1/object/covers/${name}`, bytes, { 'Content-Type': type }),
    imageUrl: storedPath => storedPath.replace(/^\/uploads\//, `${base}/storage/v1/object/public/covers/`),
  };
}

export function openStorage(dir, allowLocalFiles = true) {
  const { SUPABASE_URL: url, SUPABASE_SECRET_KEY: key } = process.env;
  if (url && key) return supabaseStorage(url, key);
  if (url || key) throw new Error('Set both SUPABASE_URL and SUPABASE_SECRET_KEY, or neither.');
  if (!allowLocalFiles) throw new Error('This host cannot keep local files. Set SUPABASE_URL and SUPABASE_SECRET_KEY.');
  return fileStorage(dir);
}
