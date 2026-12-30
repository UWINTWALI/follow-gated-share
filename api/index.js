/**
 * Entry point on Vercel. vercel.json sends every request here, except files in public/.
 * On your computer and on ordinary hosts, server.js is used instead.
 */
import { createApp } from '../src/app.js';

export default createApp({ allowLocalFiles: false }).handler;
