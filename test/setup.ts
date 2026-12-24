// Import first: gives each test file its own empty database and makes any real network call fail loudly.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after } from 'node:test';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'housescout-test-'));
process.env.HOUSESCOUT_DATA = dir;
const real = globalThis.fetch;
globalThis.fetch = ((url: any, init: any) => {
  const host = new URL(url?.url ?? url).hostname;
  return host === '127.0.0.1' || host === 'localhost' ? real(url, init) : Promise.reject(new Error(`Tests must not reach ${host}`));
}) as typeof fetch;

after(async () => {
  const { db } = await import('../server/lib/db.ts');
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});
