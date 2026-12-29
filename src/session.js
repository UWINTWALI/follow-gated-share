/** Signed cookies: who is the admin, and how far each visitor has got. */
import crypto from 'node:crypto';
import { makeCookie, readCookie } from './http.js';
import { STAGE } from './hook.js';

const ADMIN_DAYS = 14;
const VISITOR_DAYS = 365;

export function createSessions({ secret, password }) {
  const hmac = value => crypto.createHmac('sha256', secret).update(value).digest('base64url');
  // Hashing both sides first gives equal lengths, which timingSafeEqual requires.
  const isSame = (a, b) => crypto.timingSafeEqual(Buffer.from(hmac(a)), Buffer.from(hmac(b)));

  const sign = value => `${value}.${hmac(value)}`;
  function unsign(signed) {
    const dot = signed.lastIndexOf('.');
    const value = signed.slice(0, Math.max(dot, 0));
    return value && isSame(signed.slice(dot + 1), hmac(value)) ? value : '';
  }

  // Part of every admin cookie, so changing the password signs everyone out.
  const passwordTag = hmac(`pw:${password}`).slice(0, 16);

  return {
    isAdmin(req) {
      const [kind, expires, tag] = unsign(readCookie(req, 'admin')).split(':');
      return kind === 'admin' && Number(expires) > Date.now() && tag === passwordTag;
    },

    isPassword: given => isSame(String(given ?? ''), password),

    logIn(req) {
      const expires = Date.now() + ADMIN_DAYS * 86_400_000;
      return makeCookie(req, 'admin', sign(`admin:${expires}:${passwordTag}`), { days: ADMIN_DAYS, sameSite: 'Strict' });
    },

    logOut: req => makeCookie(req, 'admin', '', { days: 0, sameSite: 'Strict' }),

    stageOf(req, hook) {
      const [id, stage] = unsign(readCookie(req, `h_${hook.id}`)).split(':');
      return id === hook.id ? Number(stage) : STAGE.START;
    },

    // Lax, not Strict: visitors arrive from X and must still be recognised.
    stageCookie: (req, hook, stage) =>
      makeCookie(req, `h_${hook.id}`, sign(`${hook.id}:${stage}`), { days: VISITOR_DAYS, sameSite: 'Lax' }),
  };
}
