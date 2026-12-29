/** What a hook is, and the rules for a valid one. No storage or HTTP here. */
import crypto from 'node:crypto';
import { HttpError } from './http.js';

/** How far a visitor has got. Stored in their cookie, so the numbers must not change. */
export const STAGE = { START: 0, LINK_PASTED: 1, UNLOCKED: 2 };

// These would clash with the app's own addresses.
const RESERVED_SLUGS = new Set(['admin', 'api', 'static', 'uploads']);
const MAX_TOOLS = 50;

export const newStats = () => ({ views: 0, linkPasted: 0, unlocked: 0 });

/** Starting data for a brand new install. */
export function sampleData() {
  const id = crypto.randomUUID();
  return {
    secret: crypto.randomBytes(32).toString('hex'),
    password: crypto.randomBytes(9).toString('base64url'),
    home: id,
    hooks: [{
      id, slug: 'my-first-hook', handle: 'your_handle', postUrl: '',
      headline: 'Use my AI tools\nwithout paying', struck: 'Credit card required', highlight: 'Free forever',
      subtext: 'Paste the post link, follow me on X, and start using the tools.',
      coverTop: 'A complete toolkit', coverTitle: 'My AI Tools', coverBottom: 'Built in public',
      coverImage: '', accent: '#d4145a', deadline: '',
      tools: [{ name: 'Example tool', description: 'Replace this with your own tool.', url: 'https://example.com' }],
      stats: newStats(),
    }],
  };
}

/** After its deadline, a hook is open to everyone without the steps. */
export const isOpen = hook => Boolean(hook.deadline) && Date.parse(hook.deadline) <= Date.now();

/**
 * Reads an X post link.
 * @returns {{handle: string, id: string} | null} null when it is not a post link.
 *   The handle is "i" for links that don't name the author.
 */
export function parsePost(input) {
  const raw = String(input ?? '').trim();
  let url;
  try { url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`); } catch { return null; }
  if (!/^(www\.|mobile\.)?(x|twitter)\.com$/.test(url.hostname)) return null;
  const match = url.pathname.match(/^\/(?:i\/web|([A-Za-z0-9_]{1,15}))\/status\/(\d+)/);
  return match ? { handle: match[1] || 'i', id: match[2] } : null;
}

/** Throws a message for the visitor unless the link is the right post for this hook. */
export function requireMatchingPost(hook, input) {
  const post = parsePost(input);
  if (!post) throw new HttpError(`That is not an X post link. It should look like https://x.com/${hook.handle}/status/123…`);

  const expected = parsePost(hook.postUrl);
  if (expected) {
    if (post.id !== expected.id) throw new HttpError('That is a different post. Copy the link of the post that brought you here.');
  } else if (post.handle.toLowerCase() !== hook.handle.toLowerCase()) {
    throw new HttpError(`That post is not from @${hook.handle}.`);
  }
}

const text = (value, max) => String(value ?? '').trim().slice(0, max);

function cleanTool(tool) {
  const name = text(tool?.name, 80);
  const url = text(tool?.url, 1000);
  // Only web links: a javascript: address would run on the visitor's page.
  if (!name || !/^https?:\/\//i.test(url) || !URL.canParse(url)) {
    throw new HttpError('Every tool needs a name and a link starting with https://');
  }
  return { name, url, description: text(tool.description, 300) };
}

/**
 * Turns admin form input into a safe hook, or throws a message for the admin.
 * @param {object} input raw request body
 * @param {string[]} takenSlugs addresses used by other hooks
 */
export function cleanHook(input, takenSlugs) {
  const slug = text(input.slug, 60).toLowerCase();
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug)) throw new HttpError('Page address: use lowercase letters, numbers and dashes.');
  if (RESERVED_SLUGS.has(slug)) throw new HttpError(`"${slug}" is reserved. Pick another address.`);
  if (takenSlugs.includes(slug)) throw new HttpError('Another hook already uses that address.');

  const handle = text(input.handle, 40).replace(/^@/, '');
  if (!/^[A-Za-z0-9_]{1,15}$/.test(handle)) throw new HttpError('Enter your X username, for example @jack.');

  const postUrl = text(input.postUrl, 300);
  if (postUrl && !parsePost(postUrl)) throw new HttpError('Your X post link does not look right.');

  const headline = text(input.headline, 200);
  if (!headline) throw new HttpError('Write a headline.');

  // The colour is written into the page's CSS, so nothing but a hex value may pass.
  const accent = text(input.accent, 7);
  if (!/^#[0-9a-f]{6}$/i.test(accent)) throw new HttpError('Pick a colour.');

  const deadline = input.deadline ? new Date(input.deadline) : null;
  if (deadline && Number.isNaN(deadline.getTime())) throw new HttpError('The deadline is not a valid date.');

  const coverImage = text(input.coverImage, 100);
  if (coverImage && !/^\/uploads\/[a-f0-9-]+\.(png|jpg|webp)$/.test(coverImage)) throw new HttpError('Upload the image again.');

  const tools = (Array.isArray(input.tools) ? input.tools : []).slice(0, MAX_TOOLS).map(cleanTool);
  if (!tools.length) throw new HttpError('Add at least one tool to unlock.');

  return {
    slug, handle, postUrl, headline, accent, coverImage, tools,
    deadline: deadline?.toISOString() ?? '',
    struck: text(input.struck, 80),
    highlight: text(input.highlight, 80),
    subtext: text(input.subtext, 400),
    coverTop: text(input.coverTop, 60),
    coverTitle: text(input.coverTitle, 80),
    coverBottom: text(input.coverBottom, 80),
  };
}
