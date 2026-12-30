import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'hooks-'));
process.env.PORT = '0';
delete process.env.SUPABASE_URL;          // tests must never touch the real database
delete process.env.SUPABASE_SECRET_KEY;
process.env.ADMIN_PASSWORD = 'test-pass';
const { server } = await import('../server.js');
const { parsePost } = await import('../src/hook.js');
const { createState } = await import('../src/state.js');
const { fileStorage, openStorage } = await import('../src/storage.js');
const { createApp } = await import('../src/app.js');
const { toFetchHandler } = await import('../src/fetch-adapter.js');
if (!server.listening) await new Promise(r => server.once('listening', r));
const base = `http://localhost:${server.address().port}`;
test.after(() => { server.closeAllConnections(); server.close(); });

const call = (method, url, body, cookie = '') => fetch(base + url, { method, headers: { 'Content-Type': 'application/json', cookie }, body: body && JSON.stringify(body) });
const jar = r => r.headers.get('set-cookie').split(';')[0];
const hook = {
  slug: 'demo', handle: '@me', postUrl: 'https://x.com/me/status/111', headline: '<b>Hi</b>\nthere', accent: '#d4145a', highlight: 'Free',
  tools: [{ name: 'Secret', url: 'https://secret.example/tool' }],
};
let admin, id;

test('parses X links only', () => {
  assert.deepEqual(parsePost('https://x.com/me/status/111?s=20'), { handle: 'me', id: '111' });
  assert.deepEqual(parsePost('twitter.com/me/status/111'), { handle: 'me', id: '111' });
  assert.equal(parsePost('https://x.com/i/web/status/111').id, '111');
  for (const bad of ['', 'hello', 'https://evil.com/me/status/1', 'https://x.com.evil.com/me/status/1', 'https://x.com/me']) assert.equal(parsePost(bad), null);
});
test('admin needs the password', async () => {
  assert.equal((await call('GET', '/api/admin/hooks')).status, 401);
  assert.equal((await call('POST', '/api/admin/login', { password: 'no' })).status, 401);
  const r = await call('POST', '/api/admin/login', { password: 'test-pass' });
  assert.equal(r.status, 200); admin = jar(r);
});
test('create validates and escapes', async () => {
  assert.equal((await call('POST', '/api/admin/hooks', { ...hook, slug: 'admin' }, admin)).status, 400);
  assert.equal((await call('POST', '/api/admin/hooks', { ...hook, tools: [{ name: 'x', url: 'javascript:alert(1)' }] }, admin)).status, 400);
  const r = await call('POST', '/api/admin/hooks', hook, admin);
  assert.equal(r.status, 201); id = (await r.json()).id;
  const page = await fetch(base + '/demo');
  assert.equal(page.status, 200, 'a new hook must be live at once');
  const html = await page.text();
  assert.ok(!html.includes('<b>Hi</b>'));
  assert.ok(!html.includes('secret.example'), 'tools must not leak before unlocking');
  assert.ok(!html.includes('{{') && !html.includes('undefined'));
});
test('two hooks cannot share an address', async () => {
  assert.equal((await call('POST', '/api/admin/hooks', hook, admin)).status, 400);
});
test('visitor flow, in order, and remembered', async () => {
  assert.equal((await call('POST', '/api/hook/demo/unlock', {})).status, 403);
  assert.equal((await call('POST', '/api/hook/demo/unlock', {}, `h_${id}=${id}:2.forged`)).status, 403);
  assert.equal((await call('POST', '/api/hook/demo/link', { url: 'https://x.com/me/status/222' })).status, 400);
  const one = await call('POST', '/api/hook/demo/link', { url: 'https://x.com/me/status/111?s=20' });
  assert.equal(one.status, 200);
  const two = await call('POST', '/api/hook/demo/unlock', {}, jar(one));
  assert.equal((await two.json()).tools[0].name, 'Secret');
  const html = await (await fetch(base + '/demo', { headers: { cookie: jar(two) } })).text();
  assert.ok(html.includes('secret.example'));
  const { hooks } = await (await call('GET', '/api/admin/hooks', null, admin)).json();
  assert.deepEqual(hooks.find(h => h.id === id).stats, { views: 2, linkPasted: 1, unlocked: 1 });
});
test('opens for everyone after the deadline; the admin sees edits at once', async () => {
  const r = await call('PUT', '/api/admin/hooks/' + id, { ...hook, headline: 'New message', deadline: '2020-01-01T00:00:00Z' }, admin);
  assert.equal(r.status, 200);
  const html = await (await fetch(base + '/demo?preview', { headers: { cookie: admin } })).text();
  assert.ok(html.includes('New message') && html.includes('secret.example'));
});
test('static files cannot escape their folder', async () => {
  for (const p of ['/static/..%2Fserver.js', '/static/..%2F.env', '/uploads/..%2Fdb.json', '/static/admin.html']) assert.equal((await fetch(base + p)).status, 404);
});
test('pictures: upload, type check, and login needed', async () => {
  const start = await call('POST', '/api/admin/image', { type: 'image/png', size: 4 }, admin);
  const { path: stored, uploadUrl } = await start.json();
  const put = cookie => fetch(base + uploadUrl, { method: 'PUT', headers: { 'Content-Type': 'image/png', cookie }, body: Buffer.from([1, 2, 3, 4]) });
  assert.equal((await put('')).status, 401);
  assert.equal((await put(admin)).status, 200);
  assert.equal((await (await fetch(base + stored)).arrayBuffer()).byteLength, 4);
  for (const type of ['text/html', 'image/svg+xml', 'toString']) assert.equal((await call('POST', '/api/admin/image', { type, size: 4 }, admin)).status, 400);
  assert.equal((await call('POST', '/api/admin/image', { type: 'image/png', size: 5e6 }, admin)).status, 413);
});
test('a second copy of the app sees edits once its cache expires', async () => {
  const storage = fileStorage(process.env.DATA_DIR);
  const copy = createState(storage, 50);
  const before = (await copy.read()).hooks.find(h => h.id === id);
  await storage.updateHook({ ...before, headline: 'From the other copy' });
  assert.equal((await copy.read()).hooks.find(h => h.id === id).headline, before.headline);
  await new Promise(r => setTimeout(r, 80));
  assert.equal((await copy.read()).hooks.find(h => h.id === id).headline, 'From the other copy');
});
test('visitors still get the page while storage is down', async () => {
  const storage = fileStorage(process.env.DATA_DIR);
  const copy = createState(storage, 0);
  const good = await copy.read();
  storage.load = async () => { throw new Error('down (expected in this test)'); };
  assert.equal(await copy.read(), good);
});
test('works on hosts that use web requests, such as Netlify', async () => {
  const handle = toFetchHandler(createApp().handler);
  const site = 'https://site.example';
  const logIn = password => handle(new Request(`${site}/api/admin/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password }),
  }));
  const page = await handle(new Request(`${site}/demo`));
  assert.equal(page.status, 200);
  assert.ok((await page.text()).includes('content="https://site.example/demo"'));
  assert.equal(await (await handle(new Request(`${site}/demo`, { method: 'HEAD' }))).text(), '');
  assert.equal((await logIn('no')).status, 401);
  assert.match((await logIn('test-pass')).headers.get('set-cookie'), /^admin=.*; Secure$/);
});
test('hosts without file storage need the Supabase settings', () => {
  assert.throws(() => openStorage(process.env.DATA_DIR, false), /Set SUPABASE_URL/);
});
test('password guessing is limited, even in parallel', async () => {
  const guesses = await Promise.all(Array.from({ length: 30 }, () => call('POST', '/api/admin/login', { password: 'no' })));
  assert.equal(guesses.filter(r => r.status === 401).length, 20);
  assert.equal((await call('POST', '/api/admin/login', { password: 'test-pass' })).status, 429);
});
