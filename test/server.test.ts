// Starts the real server on a spare port with an empty database and talks to it over HTTP.
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { pathToFileURL } from 'node:url';

const PORT = 4300 + Math.floor(Math.random() * 90) + 20, root = path.resolve(import.meta.dirname, '..'), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'housescout-api-'));
const start = (env: Record<string, string>) => spawn(process.execPath, ['--disable-warning=ExperimentalWarning', '--import', pathToFileURL(path.join(root, 'test/offline.mjs')).href, 'server/index.ts'], { cwd: root, env: { ...process.env, HOUSESCOUT_DATA: dir, PORT: String(PORT), ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
let child: ChildProcess;
before(async () => {
  child = start({});
  await new Promise<void>((ok, no) => { let out = ''; const see = (b: Buffer) => { out += b; if (out.includes('is running')) ok(); }; child.stdout!.on('data', see); child.stderr!.on('data', see); child.once('exit', () => no(new Error(out))); });
});
after(async () => { const gone = new Promise((r) => child.once('exit', r)); child.kill(); await gone; fs.rmSync(dir, { recursive: true, force: true }); });

/** Plain http so the Host and Origin headers can be set to anything. */
const call = (method: string, url: string, body?: unknown, headers: Record<string, string> = {}) => new Promise<{ status: number; text: string; json: any; headers: http.IncomingHttpHeaders }>((ok, no) => {
  const q = http.request({ host: '127.0.0.1', port: PORT, path: url, method, headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...headers } }, (r) => { let t = ''; r.setEncoding('utf8').on('data', (x) => (t += x)).on('end', () => ok({ status: r.statusCode!, text: t, headers: r.headers, get json() { return JSON.parse(t); } })); });
  q.on('error', no); q.end(body ? JSON.stringify(body) : undefined);
});

test('other websites cannot read or drive the app', async () => {
  assert.equal((await call('GET', '/api/bootstrap')).status, 200);
  assert.equal((await call('GET', '/api/bootstrap', undefined, { host: 'evil.example' })).status, 403, 'DNS rebinding');
  assert.equal((await call('POST', '/api/runs', {}, { origin: 'https://evil.example' })).status, 403);
  assert.ok((await call('POST', '/api/runs', {}, { origin: 'null' })).status >= 400);
});

test('it refuses to open to the network without a real password', async () => {
  const c = start({ HOST: '0.0.0.0', HOUSESCOUT_PASSWORD: 'short', PORT: String(PORT + 100) });
  assert.equal(await new Promise((r) => c.once('exit', r)), 1);
});

test('searches, favorites, notes and export work end to end', async () => {
  assert.match((await call('POST', '/api/runs', {})).json.error, /Create a search/);
  const s = (await call('POST', '/api/searches', { name: 'Akron', criteria: { locations: [{ kind: 'zip', zip: '44301', state: 'OH' }], priceMax: 200000 } })).json;
  assert.equal(s.name, 'Akron');
  await call('PUT', '/api/settings', { sources: { coldwell: false, weichert: false } });
  const [f] = (await call('POST', '/api/favorites', { input: '12 Sample St, Akron, OH 44301', targetPrice: 90000 })).json;
  assert.ok(f.id);
  const facts = (await call('PATCH', `/api/properties/${f.id}/facts`, { beds: 3, baths: 1, sqft: 1300, price: 100000, description: '=HYPERLINK("https://evil.example")' })).json;
  assert.equal(facts.price, 100000);
  assert.equal((await call('POST', '/api/searches/preview', { criteria: s.criteria })).json.count, 1);
  assert.equal((await call('POST', '/api/properties/query', { criteria: { priceMax: 50000 } })).json.stats.total, 0);
  await call('POST', `/api/properties/${f.id}/notes`, { body: 'Called the agent', kind: 'call' });
  const full = (await call('GET', `/api/properties/${f.id}`)).json;
  assert.equal(full.notes[0].body, 'Called the agent');
  assert.equal(full.property.targetPrice, 90000);
  assert.ok(full.suggestedPlan.length > 20);
  await call('PATCH', `/api/properties/${f.id}/track`, { stage: 'offer' });
  assert.equal((await call('GET', '/api/pipeline')).json.length, 1);
  const csv = await call('POST', '/api/export', { criteria: {} });
  assert.match(csv.headers['content-type']!, /csv/);
  assert.match(csv.text, /12 Sample St/);
  assert.equal((await call('GET', '/api/properties/99999')).status, 400);
  assert.equal((await call('GET', '/api/nope')).status, 404);
  const backup = await call('GET', '/api/backup');
  assert.ok(backup.text.startsWith('SQLite format 3'));
});

test('changing the money settings re-scores every home', async () => {
  const mao = async () => (await call('POST', '/api/properties/query', { criteria: {} })).json.rows[0].metrics;
  await call('PATCH', `/api/properties/${(await call('GET', '/api/favorites')).json[0].id}/track`, { overrides: { arv: 200000 } });
  const a = await mao();
  await call('PUT', '/api/settings', { assumptions: { minProfit: 60000 } });
  const b = await mao();
  assert.ok(b.mao < a.mao, `${b.mao} should be under ${a.mao}`);
  assert.equal(b.flipProfit, a.flipProfit);
});
