// One visit to the hosted site, in its own process: opens the published files with whatever the browser had saved, makes the requests
// given on stdin, and prints the answers plus what the browser holds afterwards.
import fs from 'node:fs';
import zlib from 'node:zlib';

const { dir, saved, ops, github } = JSON.parse(fs.readFileSync(0, 'utf8')) as { dir: string; saved: Record<string, string>; ops: [string, string, unknown?][]; github?: { key: string } };
const store = new Map(Object.entries(saved)), sent: any[] = [];
Object.assign(globalThis, {
  localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, String(v)), removeItem: (k: string) => void store.delete(k) },
  document: { hidden: false }, window: globalThis, location: { hostname: 'owner.github.io' },
  fetch: async (url: string, init: any = {}) => {
    if (!github || !String(url).startsWith('https://api.github.com/repos/owner/site/')) throw new Error(`No network in tests: ${url}`);
    const path = String(url).slice('https://api.github.com/repos/owner/site'.length);
    sent.push({ path, method: init.method ?? 'GET', auth: init.headers.Authorization, body: init.body && JSON.parse(init.body) });
    return path.endsWith('/public-key') ? Response.json({ key: github.key, key_id: '7' }) : path.includes('/runs') ? Response.json({ workflow_runs: [] }) : new Response(null, { status: 204 });
  },
});

const { files } = await import('../web/src/cloud/files.ts');
const read = (f: string) => zlib.gunzipSync(fs.readFileSync(f));
Object.assign(files, { sqlite3: await (await import('@sqlite.org/sqlite-wasm')).default(), db: new Uint8Array(read(`${dir}/housescout.db.gz`)), geo: read(`${import.meta.dirname}/../assets/geo.json.gz`).toString() });
const mine = await import('../web/src/cloud/personal.ts'), { handle } = await import('../web/src/cloud/backend.ts');
mine.setMeta(JSON.parse(fs.readFileSync(`${dir}/meta.json`, 'utf8')));
await mine.apply(mine.read());
const answers = [];
for (const [method, url, body] of ops) answers.push(await handle(method, url, body));
process.stdout.write(JSON.stringify({ answers, saved: Object.fromEntries(store), sent }), () => process.exit(0));
