// The hosted version: what gets published, what stays private, and that a returning visitor finds their things and their news.
import './setup.ts';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { before, test } from 'node:test';
import { pathToFileURL } from 'node:url';
import zlib from 'node:zlib';
import { DatabaseSync } from 'node:sqlite';
import { blake2b } from 'blakejs';
import nacl from 'tweetnacl';
import { TIMES_UTC, type Plan } from '../shared/plan.ts';
import type { RawListing } from '../server/lib/normalize.ts';
import type { LocationSpec } from '../shared/types.ts';

const { all, DATA_DIR, get, run } = await import('../server/lib/db.ts');
const { ingest } = await import('../server/lib/ingest.ts');
const { analyze } = await import('../server/lib/analyze.ts');
const { loadStore, props } = await import('../server/lib/store.ts');
const { applyPlan, publish, readPlan } = await import('../server/cloud.ts');
const { condense, readCondition } = await import('../server/lib/condition.ts');
const { matches } = await import('../server/lib/match.ts');

const root = path.resolve(import.meta.dirname, '..'), out = (n: number) => path.join(DATA_DIR, `pub${n}`);
const ZIP: LocationSpec = { kind: 'zip', zip: '44301', state: 'OH' };
let n = 0;
const home = (x: Partial<RawListing> = {}): RawListing => ({ source: 'coldwell', sourceId: `c${++n}`, url: `https://example.test/${n}`, address: `${200 + n} Cloud St`, city: 'Akron', state: 'OH', zip: '44301', lat: 41.05, lng: -81.52, type: 'house', beds: 3, baths: 1, sqft: 1300, yearBuilt: 1950, price: 90_000 + n * 1000, status: 'active', ...x });
const REMARKS = 'Investor special, needs work and a new roof. Sold as-is. Call Pat at (330) 555-0142 or pat@example.test. The sunny breakfast nook overlooks a garden planted by three generations of the same family, and the neighbours still meet on the porch every Sunday evening in summer. Currently rented for $900/month.';
const notify = { newMatch: true, priceDrop: true, statusChange: false, backOnMarket: true, push: false };

type Op = [string, string, unknown?];
function visit(dir: string, saved: Record<string, string>, ops: Op[], github?: { key: string }) {
  const r = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', '--import', pathToFileURL(path.join(root, 'test/browser.mjs')).href, path.join(root, 'test/visitor.ts')], { input: JSON.stringify({ dir, saved, ops, github }), encoding: 'utf8', maxBuffer: 1e8 });
  assert.equal(r.status, 0, r.stderr);
  const j = JSON.parse(r.stdout);
  return { ...j, json: j.answers.map((a: any) => a.json) } as { answers: any[]; json: any[]; saved: Record<string, string>; sent: any[] };
}
const query = (x = {}): Op => ['POST', '/properties/query', { criteria: { locations: [], excludeLocations: [], ...x } }];
const publicDb = (dir: string) => { const f = path.join(dir, 'x.db'); fs.writeFileSync(f, zlib.gunzipSync(fs.readFileSync(path.join(dir, 'housescout.db.gz')))); return f; };

before(async () => {
  const plan: Plan = { v: 1, settings: {}, searches: [{ name: 'Zebra secret search', strategy: 'flip', active: true, color: '#123456', criteria: { locations: [ZIP], excludeLocations: [] }, notify }], watch: [{ key: '', address: '77 Quiet Favorite Ln', unit: null, city: 'Akron', state: 'OH', zip: '44301', favorite: true, stage: 'offer', targetPrice: 50_000 }] };
  for (let i = 0; i < 6; i++) ingest(home(i ? {} : { description: REMARKS, detail: true }), 'z');
  loadStore();
  await applyPlan(plan, null);
  run("INSERT INTO notes(property_id, at, body) VALUES (1, '2026-01-01', 'Private walrus note')");
  await analyze();
  await publish(out(1), '2026-12-01T10:00:00.000Z', 'done', [ZIP]);
  // Half a day later one home is cheaper, one has gone, and one is new.
  ingest(home({ sourceId: 'c2', address: '202 Cloud St', price: 80_000 }), 'z');
  ingest(home({ sourceId: 'c3', address: '203 Cloud St', status: 'off_market' }), 'z');
  ingest(home({ sourceId: 'fresh', address: '999 Brand New Ave' }), 'z');
  loadStore();
  await analyze();
  await publish(out(2), '2099-01-01T10:00:00.000Z', 'done', [ZIP]);
});

test('published files hold the listings and nothing personal', () => {
  const f = publicDb(out(1)), db = new DatabaseSync(f, { readOnly: true }), raw = fs.readFileSync(f).toString('latin1');
  assert.equal((db.prepare('SELECT count(*) n FROM properties').get() as any).n, 6);
  for (const t of ['searches', 'tracking', 'notes', 'matches', 'alerts', 'comps']) assert.equal((db.prepare(`SELECT count(*) n FROM ${t}`).get() as any).n, 0, t);
  for (const word of ['Zebra', 'Quiet Favorite', 'walrus', 'sunny breakfast nook', 'three generations', '555-0142', 'pat@example', '#123456']) assert.ok(!raw.includes(word), `${word} was published`);
  db.close();
  assert.ok(!fs.readFileSync(path.join(out(1), 'meta.json'), 'utf8').includes('Zebra'));
});

test('scores survive losing the remarks', () => {
  const live = props().get(1)!, db = new DatabaseSync(publicDb(out(1)), { readOnly: true }), kept = JSON.parse((db.prepare('SELECT remarks FROM properties WHERE id = 1').get() as any).remarks);
  db.close();
  const facts = { yearBuilt: live.yearBuilt, saleType: live.saleType, type: live.type, ppsfRatio: 1 };
  const a = readCondition({ ...facts, description: REMARKS }), b = readCondition({ ...facts, description: null, remarks: kept });
  assert.deepEqual([b.grade, b.score, b.statedRent, b.signals.map((s) => s.key)], [a.grade, a.score, a.statedRent, a.signals.map((s) => s.key)]);
  assert.equal(b.statedRent, 900);
  assert.doesNotMatch(JSON.stringify(condense(REMARKS)), /0142|@|330/);
  const bare = { ...live, description: null, remarks: kept };
  assert.ok(matches(bare, { locations: [], excludeLocations: [], keywordsAll: ['roof', 'new roof'] }));
  assert.ok(!matches(bare, { locations: [], excludeLocations: [], keywordsAny: ['swimming pool'] }));
});

test('a first visit shows the listings with the starter searches and no alerts', () => {
  const v = visit(out(1), {}, [['GET', '/bootstrap'], query(), ['GET', '/alerts'], ['GET', '/nowhere']]);
  assert.equal(v.json[0].total, 6);
  assert.ok(v.json[0].searches.length >= 1);
  assert.equal(v.json[0].cloud.connected, false);
  assert.equal(v.json[1].stats.total, 6);
  assert.deepEqual(v.json[2], []);
  assert.equal(v.answers[3].status, 404);
});

test('what a visitor saves comes back, moves to the new listings, and turns into alerts', () => {
  const ids = Object.fromEntries(visit(out(1), {}, [query()]).json[0].rows.map((r: any) => [r.address, r.id]));
  const id = ids['202 Cloud St'], gone = ids['203 Cloud St'], plain = ids['204 Cloud St'];
  const one = visit(out(1), {}, [
    ['PATCH', `/properties/${id}/track`, { favorite: true, targetPrice: 85_000 }], ['PATCH', `/properties/${gone}/track`, { stage: 'offer', overrides: { arv: 200_000 } }],
    ['POST', `/properties/${id}/notes`, { body: 'Seller is moving', kind: 'call' }], ['PATCH', `/properties/${id}/facts`, { sqft: 1555 }], ['POST', `/properties/${plain}/seen`, {}],
    ['POST', '/favorites', { input: '5 Unlisted Way, Akron, OH 44301' }],
    ['POST', '/searches', { name: 'Mine', strategy: 'rent', active: true, color: '#111', criteria: { locations: [ZIP], excludeLocations: [] }, notify }],
    ['PUT', '/settings', { assumptions: { holdMonths: 9 } }], ['GET', '/bootstrap'],
  ]);
  assert.ok(one.answers.every((a) => a.status === 200), JSON.stringify(one.answers.filter((a) => a.status !== 200)));
  const mine = one.json[8].searches.find((s: any) => s.name === 'Mine');
  assert.equal(mine.lastRunAt, '2026-12-01T10:00:00.000Z', 'its area is already published');

  const two = visit(out(2), one.saved, [['GET', '/favorites'], ['GET', '/pipeline'], ['GET', `/properties/${id}`], ['GET', '/alerts'], ['GET', '/bootstrap'], ['POST', '/properties/query', { criteria: { locations: [], excludeLocations: [] }, unseen: true }]]);
  const [favs, pipe, detail, alerts, boot, unseen] = two.json;
  assert.deepEqual(favs.map((f: any) => [f.address, f.price, f.favoritePrice, f.status]).sort(), [['202 Cloud St', 80_000, 92_000, 'active'], ['5 Unlisted Way', null, null, 'not_listed']]);
  assert.equal(pipe[0].address, '203 Cloud St');
  assert.equal(pipe[0].metrics.arv, 200_000);
  assert.equal(detail.property.sqft, 1555);
  assert.equal(detail.notes[0].body, 'Seller is moving');
  assert.equal(boot.settings.assumptions.holdMonths, 9);
  assert.ok(!unseen.rows.some((r: any) => r.address === '204 Cloud St'));
  const kinds = alerts.map((a: any) => [a.type, a.title]);
  assert.ok(kinds.some(([k, t]: string[]) => k === 'target' && t.includes('202 Cloud St')), JSON.stringify(kinds));
  assert.ok(kinds.some(([k, t]: string[]) => k === 'gone' && t.includes('203 Cloud St')), JSON.stringify(kinds));
  assert.ok(kinds.some(([k, t]: string[]) => k === 'match' && t.includes('999 Brand New Ave')), JSON.stringify(kinds));

  // The same listings again are not news twice, and a backup carries everything to an empty browser.
  const three = visit(out(2), two.saved, [['GET', '/alerts'], ['GET', '/backup']]);
  assert.equal(three.json[0].length, alerts.length);
  const four = visit(out(2), {}, [['POST', '/restore', three.json[1]], ['GET', '/favorites'], ['GET', '/bootstrap'], ['POST', '/restore', { hello: 1 }]]);
  assert.equal(four.json[1].length, 2);
  assert.ok(four.json[2].searches.some((s: any) => s.name === 'Mine'));
  assert.equal(four.answers[3].status, 400);
});

test('connecting sends the searches sealed, so only GitHub can read them', () => {
  const pair = nacl.box.keyPair(), key = Buffer.from(pair.publicKey).toString('base64'), token = 'github_pat_abc123';
  const blocked = visit(out(1), {}, [['POST', '/runs', {}], ['POST', '/cloud/connect', { token: 'nope' }]], { key });
  assert.ok(blocked.answers.every((a) => a.status === 400));
  assert.ok(!blocked.sent.some((s) => s.method !== 'GET'));

  const v = visit(out(1), {}, [['PATCH', '/properties/2/track', { favorite: true }], ['POST', '/cloud/connect', { token }], ['GET', '/bootstrap'], ['POST', '/runs', {}]], { key });
  assert.ok(v.answers.every((a) => a.status === 200), JSON.stringify(v.answers));
  assert.deepEqual([v.json[2].cloud.connected, v.json[2].cloud.sent], [true, true]);
  const put = v.sent.find((s) => s.method === 'PUT'), box = Buffer.from(put.body.encrypted_value, 'base64');
  assert.equal(put.path, '/actions/secrets/HOUSESCOUT_PLAN');
  assert.ok(!JSON.stringify(v.sent).includes('Cloud St'));
  const from = box.subarray(0, 32), plain = nacl.box.open(box.subarray(32), blake2b(Buffer.concat([from, pair.publicKey]), undefined, 24), from, pair.secretKey);
  const plan = readPlan(Buffer.from(plain!).toString(), '');
  assert.equal(plan.watch[0].address, '202 Cloud St');
  assert.ok(plan.searches.length >= 1);
  assert.ok(v.sent.some((s) => s.path.endsWith('/dispatches') && s.auth === `Bearer ${token}`));
  assert.ok(!('housescout.token' in JSON.parse(v.saved['housescout.saved'])) && !v.saved['housescout.saved'].includes(token), 'a backup must not carry the token');
});

test('a plan is applied with its limits, and what was on file already is not news', async () => {
  const wild: Plan = { v: 1, watch: [], settings: { scrape: { maxMinutes: 9999, maxPages: 0 } }, searches: [{ name: 'A', strategy: 'flip', active: true, color: '#1', criteria: { locations: [ZIP], excludeLocations: [] }, notify }] };
  await applyPlan(wild, { at: '2026-12-01T10:00:00.000Z', status: 'done', homes: 1, bytes: 1, areas: ['zip:44301'], numbers: '' });
  const { settings } = await import('../server/lib/settings.ts'), { updateMatches } = await import('../server/lib/searches.ts');
  assert.deepEqual([settings().scrape.maxMinutes, settings().scrape.maxPages], [25, 1]);
  const s = get('SELECT id, last_run_at FROM searches')!;
  assert.equal(s.last_run_at, '2026-12-01T10:00:00.000Z');
  assert.deepEqual(updateMatches(s.id), []);
  assert.equal(all('SELECT 1 FROM tracking').length, 0);
});

test('a broken plan is refused without repeating it in the public log', () => {
  assert.throws(() => readPlan('{"v":1,"searches":[{"name":"Zebra', ''), (e: Error) => !e.message.includes('Zebra'));
  assert.throws(() => readPlan('{"v":2}', ''), /different version/);
  assert.equal(readPlan('', path.join(root, 'cloud/plan.json')).searches.length, 3);
});

test('the times shown are the times GitHub runs', () => {
  const yml = fs.readFileSync(path.join(root, '.github/workflows/scrape.yml'), 'utf8');
  const cron = [...yml.matchAll(/cron: '(\d+) (\d+) \* \* \*'/g)].map((m) => `${m[2].padStart(2, '0')}:${m[1].padStart(2, '0')}`).sort();
  assert.deepEqual(cron, [...TIMES_UTC].sort());
});
