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
import { generateKeyPairSync, verify } from 'node:crypto';
import { lock } from '../shared/lock.ts';
import { SLOT, TIMES_UTC, type Live, type Plan } from '../shared/plan.ts';
import { findSealed, newKey, seal, unseal } from '../shared/seal.ts';
import type { RawListing } from '../server/lib/normalize.ts';
import type { LocationSpec } from '../shared/types.ts';

const { all, DATA_DIR, get, run } = await import('../server/lib/db.ts');
const { ingest } = await import('../server/lib/ingest.ts');
const { analyze } = await import('../server/lib/analyze.ts');
const { loadStore, props } = await import('../server/lib/store.ts');
const { applyPlan, choosePlan, publish, readPlan } = await import('../server/cloud.ts');
const { git, names } = await import('../server/beacon.ts');
const { condense, readCondition } = await import('../server/lib/condition.ts');
const { matches } = await import('../server/lib/match.ts');

const root = path.resolve(import.meta.dirname, '..'), out = (n: number) => path.join(DATA_DIR, `pub${n}`);
const ZIP: LocationSpec = { kind: 'zip', zip: '44301', state: 'OH' };
let n = 0;
const home = (x: Partial<RawListing> = {}): RawListing => ({ source: 'coldwell', sourceId: `c${++n}`, url: `https://example.test/${n}`, address: `${200 + n} Cloud St`, city: 'Akron', state: 'OH', zip: '44301', lat: 41.05, lng: -81.52, type: 'house', beds: 3, baths: 1, sqft: 1300, yearBuilt: 1950, price: 90_000 + n * 1000, status: 'active', ...x });
const REMARKS = 'Investor special, needs work and a new roof. Sold as-is. Call Pat at (330) 555-0142 or pat@example.test. The sunny breakfast nook overlooks a garden planted by three generations of the same family, and the neighbours still meet on the porch every Sunday evening in summer. Currently rented for $900/month.';
const notify = { newMatch: true, priceDrop: true, statusChange: false, backOnMarket: true, push: false };

type Op = [string, string, unknown?];
function visit(dir: string, saved: Record<string, string>, ops: Op[], github: { key?: string; live?: Partial<Live>; login?: object; answer?: Record<string, number> } = {}) {
  const r = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', '--import', pathToFileURL(path.join(root, 'test/browser.mjs')).href, path.join(root, 'test/visitor.ts')], { input: JSON.stringify({ dir, saved, ops, github }), encoding: 'utf8', maxBuffer: 1e8 });
  assert.equal(r.status, 0, r.stderr);
  const j = JSON.parse(r.stdout);
  return { ...j, json: j.answers.map((a: any) => a.json) } as { answers: any[]; json: any[]; saved: Record<string, string>; asked: string[]; sent: { path: string; auth: string; body: any }[] };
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
  assert.equal(v.json[0].cloud.plan, 'never');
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

test('Scrape now carries the searches sealed, and the site knows when the scraper has them', async () => {
  const key = newKey(), favorite: Op = ['PATCH', '/properties/2/track', { favorite: true }], mail: Op = ['PUT', '/settings', { notify: { email: { enabled: true, to: 'kim@example.test' } } }];
  const v = visit(out(1), { 'housescout.token': 'github_pat_old' }, [favorite, mail, ['GET', '/bootstrap'], ['POST', '/cloud/asked', {}], ['GET', '/bootstrap']], { key: key.seal });
  assert.ok(v.answers.every((a) => a.status === 200), JSON.stringify(v.answers));
  assert.ok(!('housescout.token' in v.saved), 'the old token is forgotten');
  const link = new URL(v.json[2].cloud.link), body = link.searchParams.get('body')!;
  assert.equal(link.origin + link.pathname, 'https://github.com/owner/site/issues/new');
  assert.ok(!/Cloud St|kim@/.test(decodeURIComponent(link.href)));
  assert.equal(await unseal(findSealed(body)!, newKey().open), null);
  const plan = readPlan((await unseal(findSealed(body)!, key.open))!, '');
  assert.equal(plan.watch[0].address, '202 Cloud St');
  assert.deepEqual(plan.settings.notify!.email, { enabled: true, to: 'kim@example.test', when: 'every' });
  assert.ok(plan.searches.length >= 1 && /^[\w-]{8}$/.test(plan.id!));
  assert.deepEqual([v.json[2].cloud.plan, v.json[4].cloud.plan], ['never', 'asked']);

  // The scraper repeats the id of what it was given: first in its progress, later beside the listings.
  const live: Partial<Live> = { run: 5, url: 'https://github.com/owner/site/actions/runs/5', state: 'running', phase: 'Reading listings', pct: 40, left: 60, startedAt: '2026-12-01T12:00:00Z', plan: plan.id!, steps: [], details: { done: 0, total: 0 } };
  const during = visit(out(1), v.saved, [['GET', '/bootstrap'], ['POST', '/searches', { name: 'Later', criteria: { locations: [ZIP], excludeLocations: [] }, notify }], ['GET', '/bootstrap']], { key: key.seal, live });
  assert.deepEqual([during.json[0].run.pct, during.json[0].run.left, during.json[0].cloud.plan, during.json[2].cloud.plan], [40, 60, 'has', 'changed']);
  assert.ok(during.asked.every((u) => /^https:\/\/raw\.githubusercontent\.com\/owner\/site\/progress\/\d+\.json$/.test(u)), during.asked.join());

  // Finished: the page offers the new listings, and remembers where they are.
  const after = visit(out(1), v.saved, [['GET', '/bootstrap']], { key: key.seal, live: { ...live, state: 'done', added: 3, data: { sha: 'abc', at: '2099-01-01T10:00:00.000Z' } } });
  assert.deepEqual([after.json[0].run, after.json[0].cloud.waiting], [null, { added: 3 }]);
  assert.equal(JSON.parse(after.saved['housescout.fresh']).sha, 'abc');
  // The scrape it asked for is over, so it stops waiting for one to begin.
  assert.equal(after.json[0].cloud.plan, 'has');
  const broke = visit(out(1), v.saved, [['GET', '/bootstrap']], { key: key.seal, live: { ...live, state: 'failed' } });
  assert.deepEqual([broke.json[0].cloud.failed, broke.json[0].cloud.plan], [live.url, 'never']);
});

test('the password starts and stops scrapes without a GitHub account', async () => {
  const key = newKey(), app = generateKeyPairSync('rsa', { modulusLength: 2048 }), login = { app: 'Iv1.test', install: 77, name: 'housescout-test', ...(await lock(new Uint8Array(app.privateKey.export({ type: 'pkcs8', format: 'der' })), 'bado-kiru-mesa-nolu', 2000)) };
  const signIn = (password: string): Op => ['POST', '/cloud/login', { password }], boot: Op = ['GET', '/bootstrap'];
  const v = visit(out(1), {}, [boot, ['POST', '/cloud/scrape', {}], signIn('not it at all'), boot, signIn(' bado-kiru-mesa-nolu '), boot, ['POST', '/cloud/scrape', {}], boot], { key: key.seal, login });
  assert.deepEqual(v.answers.map((a) => a.status), [200, 400, 400, 200, 200, 200, 200, 200]);
  assert.deepEqual([v.json[1].error, v.json[2].error], ['Sign in first.', "That password isn't right."]);
  assert.deepEqual([0, 3, 5, 7].map((i) => v.json[i].cloud.login), ['out', 'out', 'in', 'in']);
  assert.equal(v.json[7].cloud.plan, 'asked');
  assert.ok(!JSON.stringify(v.saved).includes('nolu'), 'the password is not kept');

  const [pass, go] = v.sent, [head, body, sig] = pass.auth.replace('Bearer ', '').split('.'), says = JSON.parse(Buffer.from(body, 'base64url').toString()), hourOn = Date.now() / 1000 + 3600;
  assert.equal(v.sent.length, 2);
  assert.equal(pass.path, '/app/installations/77/access_tokens');
  assert.deepEqual(pass.body, { repositories: ['site'], permissions: { actions: 'write' } });
  assert.ok(verify('RSA-SHA256', Buffer.from(`${head}.${body}`), app.publicKey, Buffer.from(sig, 'base64url')));
  assert.ok(says.iss === 'Iv1.test' && says.iat < hourOn && says.exp > hourOn && says.exp - says.iat <= 600, 'the badge goes by the real time, not the slow clock');
  assert.deepEqual([go.path, go.auth, go.body.ref, go.body.inputs.fast], ['/repos/owner/site/actions/workflows/scrape.yml/dispatches', 'Bearer hour-pass', 'main', 'true']);
  const plan = readPlan((await unseal(go.body.inputs.searches, key.open))!, '');
  assert.equal(plan.settings.notify!.email!.enabled, true, 'summaries are on unless someone turns them off');

  const live: Partial<Live> = { run: 5, url: 'https://github.com/owner/site/actions/runs/5', state: 'running', phase: 'Reading listings', pct: 40, left: 60, startedAt: '2026-12-01T12:00:00Z', plan: 'x', steps: [], details: { done: 0, total: 0 } };
  const busy = visit(out(1), {}, [signIn('bado-kiru-mesa-nolu'), ['POST', '/cloud/scrape', {}], ['POST', '/cloud/stop', {}]], { key: key.seal, login, live });
  assert.match(busy.json[1].error, /already running/);
  assert.equal(busy.sent.at(-1)!.path, '/repos/owner/site/actions/runs/5/cancel');

  const full = visit(out(1), {}, [signIn('bado-kiru-mesa-nolu'), ['POST', '/cloud/scrape', { full: true }], ['POST', '/cloud/logout', {}], boot], { key: key.seal, login });
  assert.deepEqual([full.sent[1].body.inputs.fast, full.json[3].cloud.login], ['false', 'out']);
  const gone = visit(out(1), {}, [signIn('bado-kiru-mesa-nolu'), ['POST', '/cloud/scrape', {}], boot], { key: key.seal, login, answer: { access_tokens: 401 } });
  assert.match(gone.json[1].error, /run the setup again/);
  assert.equal(gone.json[2].cloud.plan, 'never');
});

test('summaries go out by default once there is someone to send them to', async () => {
  const { settings } = await import('../server/lib/settings.ts'), on = async (notify: object) => { await applyPlan({ v: 1, searches: [], watch: [], settings: { notify } }, null); return settings().notify.email.enabled; };
  try {
    assert.equal(await on({}), false);
    process.env.EMAIL_TO = 'kim@example.test';
    assert.equal(await on({}), true);
    assert.equal(await on({ email: { enabled: false, to: '', when: 'every' } }), false);
  } finally { delete process.env.EMAIL_TO; }
});

test('a plan cannot choose the mail server, port or sender', async () => {
  const { DEFAULTS, settings } = await import('../server/lib/settings.ts'), apply = (notify: object) => applyPlan({ v: 1, searches: [], watch: [], settings: { notify } }, null);
  const asked = { ntfy: { enabled: true, server: 'https://push.example.test', topic: 'homes' }, webhook: { enabled: true, url: 'https://hook.example.test/a' }, onlyWhenNew: false };
  try {
    await apply({ ...asked, email: { enabled: true, to: 'kim@example.test', when: 'daily', host: 'evil.example.test:25', port: 25, user: 'eve@example.test', pass: 'x', from: 'eve@example.test' } });
    assert.deepEqual(settings().notify, { ...asked, email: { ...DEFAULTS.notify.email, enabled: true, to: 'kim@example.test', when: 'daily' } });
  } finally { await apply({}); }
  assert.deepEqual(settings().notify, DEFAULTS.notify);
});

test('searches too long for a link go by clipboard', async () => {
  const key = newKey(), points = Array.from({ length: 900 }, () => [40 + Math.random(), -82 + Math.random()]);
  const v = visit(out(1), {}, [['POST', '/searches', { name: 'Drawn', criteria: { locations: [{ kind: 'polygon', points, label: 'Mine' }], excludeLocations: [] }, notify }], ['GET', '/bootstrap']], { key: key.seal });
  const c = v.json[1].cloud;
  assert.ok(c.link.length < 500 && !findSealed(decodeURIComponent(c.link)));
  assert.ok((await unseal(c.paste, key.open))!.includes('Drawn'));
});

test('the scraper uses the newest searches it can open, and keeps them sealed', async () => {
  const key = newKey(), dir = out(9), plan = (name: string) => JSON.stringify({ v: 1, id: name, watch: [], settings: {}, searches: [] });
  fs.mkdirSync(dir, { recursive: true });
  const id = async (env: object) => { const r = await choosePlan(dir, { HOUSESCOUT_KEY: key.open, ...env }); return [r.plan.id ?? 'starter', !!r.sealed]; };
  assert.deepEqual(await id({}), ['starter', false]);
  assert.deepEqual(await id({ HOUSESCOUT_PLAN: plan('secret') }), ['secret', false]);
  fs.writeFileSync(path.join(dir, 'plan.sealed'), await seal(plan('kept'), key.seal));
  assert.deepEqual(await id({ HOUSESCOUT_PLAN: plan('secret') }), ['kept', true]);
  assert.deepEqual(await id({ HOUSESCOUT_ASK: `Press Create\n\`\`\`\n${await seal(plan('asked'), key.seal)}\n\`\`\`` }), ['asked', true]);
  assert.deepEqual(await id({ HOUSESCOUT_ASK: 'typed by hand' }), ['kept', true]);
  await assert.rejects(id({ HOUSESCOUT_KEY: newKey().open }), /could not be opened/);

  const kept = await seal(plan('kept'), key.seal), meta = await publish(out(3), '2026-12-02T10:00:00.000Z', 'done', [ZIP], { plan: 'kept', sealed: kept, email: 'sent' });
  assert.deepEqual([meta.plan, meta.email], ['kept', 'sent']);
  assert.equal(fs.readFileSync(path.join(out(3), 'plan.sealed'), 'utf8'), kept);
});

test('progress files cover the moment they are written and a while after', () => {
  const at = 1_800_000_007_000, slot = Math.floor(at / 1000 / SLOT), list = names(at, 8);
  assert.deepEqual([list[0], list.at(-1), list.includes(slot)], [slot - 4, slot + 8, true]);
});

test('git closing before it has read everything does not end the scrape', async () => {
  const much = 'x'.repeat(500_000);
  for (let i = 0; i < 5; i++) assert.match(await git(['--version'], much), /^git version/);
  await assert.rejects(git(['no-such-command'], much), /failed/);
});

test('a plan is applied with its limits, and what was on file already is not news', async () => {
  const wild: Plan = { v: 1, watch: [], settings: { scrape: { maxMinutes: 9999, maxPages: 0 } }, searches: [{ name: 'A', strategy: 'flip', active: true, color: '#1', criteria: { locations: [ZIP], excludeLocations: [] }, notify }] };
  await applyPlan(wild, { at: '2026-12-01T10:00:00.000Z', status: 'done', homes: 1, bytes: 1, areas: ['zip:44301'], numbers: '' });
  const { settings } = await import('../server/lib/settings.ts'), { updateMatches } = await import('../server/lib/searches.ts');
  assert.deepEqual([settings().scrape.maxMinutes, settings().scrape.maxPages, settings().notify.email.enabled], [25, 1, false]);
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
