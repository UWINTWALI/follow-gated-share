/** Small helpers over node:http. Nothing here knows about hooks. */
import fs from 'node:fs';
import path from 'node:path';

const MAX_JSON_BYTES = 200_000;

const CONTENT_TYPES = {
  '.css': 'text/css', '.js': 'text/javascript',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp',
};

/** An error whose message is safe to show to the person making the request. */
export class HttpError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

/** Sends objects as JSON, and strings as HTML unless `headers` says otherwise. */
export function send(res, status, body, headers = {}) {
  const isJson = typeof body === 'object' && !Buffer.isBuffer(body);
  res.writeHead(status, {
    'Content-Type': isJson ? 'application/json' : 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'SAMEORIGIN',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    ...headers,
  });
  res.end(isJson ? JSON.stringify(body) : body);
}

/** Serves one file by plain name. Anything that looks like a path is refused. */
export function sendFile(res, dir, name = '') {
  const type = CONTENT_TYPES[path.extname(name)];
  const file = path.join(dir, name);
  if (!type || !/^[\w-]+\.\w+$/.test(name) || !fs.existsSync(file)) return send(res, 404, 'Not found');
  send(res, 200, fs.readFileSync(file), { 'Content-Type': type, 'Cache-Control': 'public, max-age=300' });
}

/** Reads the whole request body, refusing anything over `maxBytes`. */
export async function readBody(req, maxBytes) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBytes) throw new HttpError('That is too large.', 413);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

/**
 * Reads a JSON object from the request body.
 * Insisting on the JSON content type also blocks forged form posts from other sites.
 */
export async function readJson(req) {
  if (!req.headers['content-type']?.startsWith('application/json')) throw new HttpError('Expected JSON', 415);

  const body = await readBody(req, MAX_JSON_BYTES);
  let value;
  try { value = JSON.parse(body.toString()); } catch { throw new HttpError('Invalid JSON'); }
  if (!value || typeof value !== 'object') throw new HttpError('Invalid JSON');
  return value;
}

/** True when the visitor used HTTPS, including behind a host's proxy. */
export const isHttps = req => req.headers['x-forwarded-proto']?.split(',')[0] === 'https';

export function readCookie(req, name) {
  for (const pair of (req.headers.cookie || '').split(';')) {
    const split = pair.indexOf('=');
    if (split > 0 && pair.slice(0, split).trim() === name) return pair.slice(split + 1).trim();
  }
  return '';
}

export function makeCookie(req, name, value, { days, sameSite }) {
  const secure = isHttps(req) ? '; Secure' : '';
  return `${name}=${value}; Path=/; HttpOnly; SameSite=${sameSite}; Max-Age=${days * 86400}${secure}`;
}
