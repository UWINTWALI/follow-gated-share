// Copies local data (data/db.json and pictures) into Supabase. Run once: npm run migrate
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fileStorage, openStorage } from './src/storage.js';

const dir = process.env.DATA_DIR || path.join(path.dirname(fileURLToPath(import.meta.url)), 'data');
const from = fileStorage(dir), to = openStorage(dir);
if (to.name !== 'Supabase') throw new Error('Fill in .env first.');
const db = await from.load();
if (!db) throw new Error('There is no local data to copy.');
if (await to.load()) throw new Error('Supabase already has data. Nothing was changed.');
const types = { '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp' };
let pictures = 0;
for (const { coverImage } of db.hooks) {
  if (!coverImage) continue;
  const name = path.basename(coverImage);
  try { await to.saveImage(name, types[path.extname(name)], fs.readFileSync(path.join(from.uploads, name))); }
  catch (e) { if (!/Duplicate|already exists/i.test(e.message)) throw e; }   // left by an earlier, interrupted run
  pictures++;
}
await to.init(db);
console.log(`Copied ${db.hooks.length} hook(s) and ${pictures} picture(s). Your local data was not changed.`);
