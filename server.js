/** Entry point for running as an ordinary server: npm start. Vercel uses api/index.js. */
import http from 'node:http';
import { createApp } from './src/app.js';
import { config } from './src/config.js';

const { handler, state, storage } = createApp();
// Load now, so a wrong key or missing table shows up at start and not on the first visit.
const { password } = await state.read();

export const server = http.createServer(handler);

server.listen(config.port, () => {
  const address = `http://localhost:${server.address().port}`;
  console.log(`Data:          ${storage.name}`);
  console.log(`Landing page:  ${address}/`);
  console.log(`Admin:         ${address}/admin`);
  console.log(`Password:      ${config.adminPassword ? '(from ADMIN_PASSWORD)' : password}`);
});
