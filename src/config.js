/** Settings read once from the environment. See README.md for what each one does. */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

export const config = {
  port: Number(process.env.PORT ?? 3000),
  viewsDir: path.join(root, 'views'),
  /** On Vercel these files are served directly and never reach the app. */
  staticDir: path.join(root, 'public', 'static'),
  dataDir: process.env.DATA_DIR || path.join(root, 'data'),
  /** Overrides the generated password when set. */
  adminPassword: process.env.ADMIN_PASSWORD || '',
  /** Public address without a trailing slash. Empty means "use the request's host". */
  baseUrl: (process.env.BASE_URL || '').replace(/\/$/, ''),
};
