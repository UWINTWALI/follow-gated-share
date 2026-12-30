/** Entry point on Netlify. Other hosts use api/index.js (Vercel) or server.js. */
import { createApp } from '../../src/app.js';
import { toFetchHandler } from '../../src/fetch-adapter.js';

export default toFetchHandler(createApp({ allowLocalFiles: false }).handler);

// preferStatic lets files in public/ win over the app.
export const config = { path: '/*', preferStatic: true };
