/** Fills views/landing.html for one hook. */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { isHttps } from './http.js';
import { STAGE, isOpen } from './hook.js';

const template = fs.readFileSync(path.join(config.viewsDir, 'landing.html'), 'utf8');
// Added to asset links, so browsers fetch new CSS and JS right after a deploy.
const version = ['landing.css', 'landing.js']
  .reduce((hash, name) => hash.update(fs.readFileSync(path.join(config.staticDir, name))), crypto.createHash('sha256'))
  .digest('hex').slice(0, 10);

const escapeHtml = value => String(value).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const paragraph = (className, value) => (value ? `<p class="${className}">${escapeHtml(value)}</p>` : '');

/** Picks black or white text for a background, whichever has more contrast (WCAG luminance). */
function readableInk(hex) {
  const [r, g, b] = [1, 3, 5]
    .map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map(c => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return 1.05 / (luminance + 0.05) >= (luminance + 0.05) / 0.056 ? '#ffffff' : '#111111';
}

/** The uploaded picture, or a book drawn in CSS when there is none. */
function renderCover(hook, imageUrl) {
  if (hook.coverImage) return `<img class="picture gold" src="${escapeHtml(imageUrl(hook.coverImage))}" alt="">`;
  // Hooks saved without book text still get a sensible cover.
  const title = hook.coverTitle || hook.highlight || `@${hook.handle}`;
  return `<div class="book" aria-hidden="true">
    <div class="spine">${escapeHtml(title)}</div>
    <div class="front gold">
      <div class="initial">${escapeHtml([...title][0])}</div>
      <div class="label">${escapeHtml(hook.coverTop || '')}<b>${escapeHtml(title)}</b>${escapeHtml(hook.coverBottom || '')}</div>
      <div class="author">@${escapeHtml(hook.handle)}</div>
    </div>
  </div>`;
}

/**
 * @param {number} stage how far this visitor has got (see STAGE)
 * @param {(path: string) => string} imageUrl turns a stored picture path into its address
 */
export function renderLandingPage(req, hook, stage, imageUrl) {
  const unlocked = isOpen(hook) || stage >= STAGE.UNLOCKED;
  const state = {
    slug: hook.slug,
    deadline: hook.deadline,
    now: Date.now(),
    stage,
    tools: unlocked ? hook.tools : null,   // never sent before unlocking
  };

  const base = config.baseUrl || `${isHttps(req) ? 'https' : 'http'}://${req.headers.host}`;
  const image = hook.coverImage && new URL(imageUrl(hook.coverImage), base).href;

  const values = {
    version,
    accent: hook.accent,
    ink: readableInk(hook.accent),
    title: escapeHtml(hook.headline.replace(/\s+/g, ' ')),
    description: escapeHtml(hook.subtext),
    url: escapeHtml(`${base}/${hook.slug}`),
    image: image ? `<meta property="og:image" content="${escapeHtml(image)}">` : '',
    card: image ? 'summary_large_image' : 'summary',
    handle: escapeHtml(hook.handle),
    headline: escapeHtml(hook.headline).replace(/\r?\n/g, '<br>'),
    struck: paragraph('struck', hook.struck),
    highlight: paragraph('highlight', hook.highlight),
    subtext: paragraph('subtext', hook.subtext),
    cover: renderCover(hook, imageUrl),
    // Escaping "<" stops hook text from closing the script tag.
    state: JSON.stringify(state).replace(/</g, '\\u003c'),
  };
  return template.replace(/\{\{(\w+)\}\}/g, (_, key) => values[key]);
}
