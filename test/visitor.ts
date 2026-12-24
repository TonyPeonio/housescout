// One visit to the hosted site, in its own process: opens the published files with whatever the browser had saved, makes the requests
// given on stdin, and prints the answers plus what the browser holds afterwards.
import fs from 'node:fs';
import zlib from 'node:zlib';

const { dir, saved, ops, github } = JSON.parse(fs.readFileSync(0, 'utf8')) as { dir: string; saved: Record<string, string>; ops: [string, string, unknown?][]; github: { key?: string; live?: object; login?: object; answer?: Record<string, number> } };
const store = new Map(Object.entries(saved)), asked: string[] = [], sent: { path: string; auth: string; body: any }[] = [];
if (github.login) process.env.TEST_LOGIN = JSON.stringify(github.login);
if (github.key) process.env.TEST_PLAN_KEY = github.key;
Object.assign(globalThis, {
  localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, String(v)), removeItem: (k: string) => void store.delete(k) },
  document: { hidden: false }, window: globalThis, location: { hostname: 'owner.github.io' },
  addEventListener() {},
  fetch: async (url: string, init: any) => {
    // The visitor's clock is an hour slow; the site's own is right.
    if (init?.method === 'HEAD') return new Response(null, { headers: { date: new Date(Date.now() + 3_600_000).toUTCString() } });
    if (String(url).startsWith('https://api.github.com/')) {
      const path = String(url).slice(22), part = path.split('/').pop()!, status = github.answer?.[part] ?? 200;
      sent.push({ path, auth: init.headers.Authorization, body: JSON.parse(init.body) });
      return status >= 400 ? new Response('{}', { status }) : part === 'access_tokens' ? Response.json({ token: 'hour-pass' }) : new Response(null, { status: 204 });
    }
    if (!String(url).includes('/progress/')) throw new Error(`No network in tests: ${url}`);
    asked.push(String(url));
    return github.live ? Response.json(github.live) : new Response('', { status: 404 });
  },
});

const { files } = await import('../web/src/cloud/files.ts');
const read = (f: string) => zlib.gunzipSync(fs.readFileSync(f));
Object.assign(files, { sqlite3: await (await import('@sqlite.org/sqlite-wasm')).default(), db: new Uint8Array(read(`${dir}/housescout.db.gz`)), geo: read(`${import.meta.dirname}/../assets/geo.json.gz`).toString() });
const mine = await import('../web/src/cloud/personal.ts'), { begin, handle } = await import('../web/src/cloud/backend.ts');
mine.setMeta(JSON.parse(fs.readFileSync(`${dir}/meta.json`, 'utf8')));
await mine.apply(mine.read());
begin();
await new Promise((r) => { setTimeout(r, 50); });
const answers = [];
for (const [method, url, body] of ops) answers.push(await handle(method, url, body));
process.stdout.write(JSON.stringify({ answers, saved: Object.fromEntries(store), asked, sent }), () => process.exit(0));
