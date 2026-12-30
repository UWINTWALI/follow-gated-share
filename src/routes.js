/** Maps requests to actions. */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { HttpError, readBody, readJson, send, sendFile } from './http.js';
import { STAGE, cleanHook, isOpen, newStats, requireMatchingPost } from './hook.js';
import { renderLandingPage } from './landing-page.js';
import { createSessions } from './session.js';

const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const IMAGE_EXTENSIONS = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };
const IMAGE_NAME = /^[a-f0-9-]{36}\.(png|jpg|webp)$/;
const MAX_LOGIN_ATTEMPTS = 20;
const LOGIN_WINDOW_SECONDS = 15 * 60;

export function createRequestHandler({ state, storage }) {
  const sessionsFor = data => createSessions({
    secret: data.secret,
    password: config.adminPassword || data.password,
  });
  const slugsExcept = (data, id) => data.hooks.filter(h => h.id !== id).map(h => h.slug);

  /**
   * Counts one visit or step. Awaited before replying, because Netlify and Vercel may
   * pause the app as soon as the reply is sent. A failed count must never break the visitor's page.
   */
  async function count(hook, key) {
    try { await storage.addCount(hook.id, key); } catch (error) { console.error('Could not save a count:', error.message); }
  }

  // ----- admin API: /api/admin/... -----

  async function logIn(req, res, sessions) {
    const { password } = await readJson(req);
    // Every attempt is recorded before checking, so parallel guesses can't slip past the limit.
    if (!await storage.allowLoginAttempt(MAX_LOGIN_ATTEMPTS, LOGIN_WINDOW_SECONDS)) {
      throw new HttpError('Too many wrong passwords. Try again in 15 minutes.', 429);
    }
    if (!sessions.isPassword(password)) throw new HttpError('Wrong password.', 401);
    await storage.clearLoginAttempts();
    send(res, 200, { ok: true }, { 'Set-Cookie': sessions.logIn(req) });
  }

  /** The browser uploads straight to storage: Netlify and Vercel refuse large requests. */
  async function startImageUpload(req, res) {
    const { type, size } = await readJson(req);
    const extension = Object.hasOwn(IMAGE_EXTENSIONS, type) && IMAGE_EXTENSIONS[type];
    if (!extension) throw new HttpError('Use a PNG, JPG or WebP image.');
    // Only an early, friendly check. The storage bucket enforces the real limit.
    if (size > MAX_IMAGE_BYTES) throw new HttpError('Images can be up to 4 MB.', 413);
    const name = `${crypto.randomUUID()}.${extension}`;
    send(res, 200, { path: `/uploads/${name}`, uploadUrl: await storage.createUploadUrl(name) });
  }

  /** Stands in for Supabase's upload address when running on local files. */
  async function receiveLocalImage(req, res, name = '') {
    if (!storage.uploads || !IMAGE_NAME.test(name)) throw new HttpError('Not found', 404);
    await storage.saveImage(name, req.headers['content-type'], await readBody(req, MAX_IMAGE_BYTES));
    send(res, 200, { ok: true });
  }

  async function createHook(req, res, data) {
    const id = crypto.randomUUID();
    const hook = { id, ...cleanHook(await readJson(req), slugsExcept(data, id)), stats: newStats() };
    await storage.addHook(hook);
    if (!data.home) await storage.setHome(id);
    send(res, 201, hook);
  }

  async function updateHook(req, res, data, { id, stats }) {
    const hook = { id, ...cleanHook(await readJson(req), slugsExcept(data, id)), stats };
    await storage.updateHook(hook);
    send(res, 200, hook);
  }

  async function deleteHook(res, data, { id }) {
    await storage.deleteHook(id);
    if (data.home === id) await storage.setHome(data.hooks.find(h => h.id !== id)?.id || '');
    send(res, 200, { ok: true });
  }

  async function handleAdmin(req, res, [resource, id]) {
    const data = await state.readFresh();
    const sessions = sessionsFor(data);
    const route = `${req.method} ${resource}`;

    if (route === 'POST login') return logIn(req, res, sessions);
    // Everything below needs a login.
    if (!sessions.isAdmin(req)) throw new HttpError('Please log in.', 401);

    if (route === 'POST logout') return send(res, 200, { ok: true }, { 'Set-Cookie': sessions.logOut(req) });
    if (route === 'POST image') return startImageUpload(req, res);
    if (route === 'PUT upload') return receiveLocalImage(req, res, id);
    if (route === 'GET hooks') return send(res, 200, { hooks: data.hooks, home: data.home });
    if (route === 'POST hooks') return createHook(req, res, data);

    // Everything below acts on one existing hook.
    const hook = data.hooks.find(h => h.id === id);
    if (!hook) throw new HttpError('Not found', 404);

    if (route === 'PUT hooks') return updateHook(req, res, data, hook);
    if (route === 'DELETE hooks') return deleteHook(res, data, hook);
    if (route === 'POST home') {
      await storage.setHome(id);
      return send(res, 200, { ok: true });
    }
    throw new HttpError('Not found', 404);
  }

  // ----- visitor API: /api/hook/:slug/... -----

  async function handleVisitor(req, res, [slug, action]) {
    const data = await state.read();
    const hook = data.hooks.find(h => h.slug === slug);
    if (!hook || req.method !== 'POST') throw new HttpError('Not found', 404);

    const sessions = sessionsFor(data);
    const body = await readJson(req);
    const stage = sessions.stageOf(req, hook);
    // Each visitor counts once per step. The admin's own clicks don't count.
    const advance = async (next, key) => {
      if (stage >= next) return {};
      if (!sessions.isAdmin(req)) await count(hook, key);
      return { 'Set-Cookie': sessions.stageCookie(req, hook, next) };
    };

    if (action === 'link') {
      requireMatchingPost(hook, body.url);
      return send(res, 200, { ok: true }, await advance(STAGE.LINK_PASTED, 'linkPasted'));
    }
    if (action === 'unlock') {
      if (isOpen(hook)) return send(res, 200, { tools: hook.tools });
      if (stage < STAGE.LINK_PASTED) throw new HttpError('Paste the post link first.', 403);
      // X offers no free way to check a follow, so this trusts the visitor.
      return send(res, 200, { tools: hook.tools }, await advance(STAGE.UNLOCKED, 'unlocked'));
    }
    throw new HttpError('Not found', 404);
  }

  // ----- pages -----

  async function showLandingPage(req, res, url, slug) {
    let data = await state.read();
    const sessions = sessionsFor(data);
    const isAdmin = sessions.isAdmin(req);
    // The admin must see an edit right after saving it.
    if (isAdmin) data = await state.readFresh();

    const hook = data.hooks.find(h => (slug ? h.slug === slug : h.id === data.home));
    if (!hook) return send(res, 404, 'Page not found');

    if (!isAdmin && req.method === 'GET') await count(hook, 'views');
    // The admin preview always starts from the first step.
    const isPreview = isAdmin && url.searchParams.has('preview');
    const stage = isPreview ? STAGE.START : sessions.stageOf(req, hook);
    send(res, 200, renderLandingPage(req, hook, stage, storage.imageUrl));
  }

  async function route(req, res) {
    const url = new URL(req.url, 'http://localhost');
    const [first, second, ...rest] = url.pathname.split('/').filter(Boolean);

    if (first === 'api' && second === 'admin') {
      try { return await handleAdmin(req, res, rest); } finally { if (req.method !== 'GET') state.expire(); }
    }
    if (first === 'api' && second === 'hook') return handleVisitor(req, res, rest);

    if (!['GET', 'HEAD'].includes(req.method)) throw new HttpError('Not allowed', 405);
    if (first === 'static') return sendFile(res, config.staticDir, second);
    if (first === 'uploads' && storage.uploads) return sendFile(res, storage.uploads, second);
    if (first === 'admin') return send(res, 200, fs.readFileSync(path.join(config.viewsDir, 'admin.html')));
    if (second || first === 'favicon.ico') return send(res, 404, 'Page not found');
    return showLandingPage(req, res, url, first);
  }

  return async (req, res) => {
    try {
      await route(req, res);
    } catch (error) {
      const isExpected = error instanceof HttpError;
      if (!isExpected) console.error(error);
      if (res.headersSent) return;
      send(res, isExpected ? error.status : 500, { error: isExpected ? error.message : 'Something went wrong.' });
    }
  };
}
