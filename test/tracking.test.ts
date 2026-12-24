// The part the owner relies on most: homes arriving, changing price, leaving, coming back, and the alerts that follow.
import './setup.ts';
import assert from 'node:assert/strict';
import http from 'node:http';
import { beforeEach, test } from 'node:test';
import type { RawListing } from '../server/lib/normalize.ts';
import type { Criteria, SavedSearch } from '../shared/types.ts';

const { all, get, run } = await import('../server/lib/db.ts');
const { ingest, retire, retireStale } = await import('../server/lib/ingest.ts');
const { loadStore, prop, props, refresh } = await import('../server/lib/store.ts');
const { analyze } = await import('../server/lib/analyze.ts');
const { buildAlerts, deliver, storeAlerts, unread } = await import('../server/lib/alerts.ts');
const { matches, sortBy } = await import('../server/lib/match.ts');
const { saveSearch, updateMatches } = await import('../server/lib/searches.ts');
const { addFavorite, setFacts, track } = await import('../server/lib/track.ts');
const { acceptSettings, kv, publicSettings, saveSettings, settings } = await import('../server/lib/settings.ts');
const { nextRun, tick } = await import('../server/lib/scheduler.ts');
const { cancelRun, plan, runState } = await import('../server/lib/runner.ts');
const { SOURCES } = await import('../server/sources/index.ts');

let n = 0;
const home = (x: Partial<RawListing> = {}): RawListing => ({
  source: 'coldwell', sourceId: `s${++n}`, url: `https://example.test/${n}`, address: `${100 + n} Sample St`, city: 'Akron', state: 'OH', zip: '44301', lat: 41.05, lng: -81.52,
  type: 'house', beds: 3, baths: 1.5, sqft: 1400, yearBuilt: 1950, price: 100_000, status: 'active', ...x,
});
const put = (l: RawListing, scope: string | null = 'z') => { const r = ingest(l, scope); refresh([r.id]); return r; };
const c = (x: Partial<Criteria> = {}): Criteria => ({ locations: [], excludeLocations: [], ...x });
const later = () => new Date(Date.now() + 1000).toISOString();

beforeEach(() => {
  for (const t of ['matches', 'alerts', 'events', 'comps', 'notes', 'tracking', 'listings', 'properties', 'searches', 'runs', 'settings']) run(`DELETE FROM ${t}`);
  saveSettings({ sources: Object.fromEntries(SOURCES.map((s) => [s.id, false])), notify: { email: { enabled: false }, ntfy: { enabled: false }, webhook: { enabled: false } }, rentcastKey: '', favoriteDropPct: 0, schedule: { enabled: true, times: ['06:30', '17:30'], days: [0, 1, 2, 3, 4, 5, 6], catchUp: true } });
  loadStore();
});

test('one house on two sites is one record, and only a same-site move is a price change', () => {
  const a = put(home({ address: '9 Oak Street', price: 100_000 })), b = put(home({ source: 'weichert', address: '9 Oak St', price: 101_000, taxesAnnual: 2100 }));
  assert.equal(a.id, b.id);
  assert.deepEqual(b.changes, []);
  assert.equal(prop(a.id)!.price, 100_000, 'the better feed sets the price');
  assert.equal(prop(a.id)!.taxesAnnual, 2100, 'the other fills in what was missing');
  assert.deepEqual(prop(a.id)!.sources.sort(), ['coldwell', 'weichert']);
});

test('a price cut is logged once, with the running total', () => {
  const l = home(), { id } = put(l);
  assert.deepEqual(put({ ...l, price: 90_000 }).changes, [{ propertyId: id, type: 'price', old: '100000', next: '90000' }]);
  assert.deepEqual(put({ ...l, price: 90_000 }).changes, []);
  put({ ...l, price: 81_000 });
  const p = prop(id)!;
  assert.equal(p.priceCuts, 2); assert.equal(Math.round(p.priceCutPct), 19); assert.equal(p.origPrice, 100_000);
  assert.equal(all("SELECT * FROM events WHERE property_id = ? AND type = 'price'", id).length, 2);
});

test('condos in one building stay apart', () => {
  const a = put(home({ address: '12520 Lake Dr', unit: '309', type: 'condo' })), b = put(home({ address: '12520 Lake Dr', unit: '310', type: 'condo' }));
  const x = put(home({ address: '12520 Lake Dr', type: 'condo' })), y = put(home({ source: 'craigslist', address: '12520 Lake Dr', type: 'condo' }));
  assert.equal(new Set([a.id, b.id, x.id, y.id]).size, 4);
});

test('a weaker site cannot overwrite better facts, but a half bath is believed from anyone', () => {
  const { id } = put(home({ address: '5 Elm St', beds: 3, baths: 2, type: 'house' }));
  const other = put(home({ source: 'craigslist', address: '5 Elm Street', beds: 5, baths: 1.5, type: 'townhouse', detail: true }));
  assert.equal(other.id, id); assert.equal(prop(id)!.beds, 3); assert.equal(prop(id)!.type, 'house'); assert.equal(prop(id)!.baths, 1.5);
});

test('a home leaves after two missed sweeps, and coming back is noticed', () => {
  const l = home(), { id } = put(l);
  assert.deepEqual(retire('coldwell', 'z', later()), [], 'one miss could be a hiccup');
  assert.deepEqual(retire('coldwell', 'z', later()), [{ propertyId: id, type: 'gone', old: 'active', next: 'off_market' }]);
  assert.deepEqual(retire('coldwell', 'z', later()), []);
  refresh([id]);
  assert.equal(prop(id)!.status, 'off_market');
  assert.deepEqual(put({ ...l, price: 95_000 }).changes.map((x) => x.type).sort(), ['price', 'relisted']);
});

test('a sweep of one area says nothing about homes in another, and a second site keeps a home alive', () => {
  const a = put(home(), 'zip:1'), b = home({ address: '7 Elm St' });
  put(b, 'zip:2'); put(home({ source: 'hubzu', address: '7 Elm St' }), 'state:OH');
  retire('coldwell', 'zip:2', later()); retire('coldwell', 'zip:2', later());
  refresh(props().keys());
  assert.equal(prop(a.id)!.status, 'active');
  assert.equal([...props().values()].find((p) => p.address === '7 Elm St')!.status, 'active');
});

test('listings nobody has confirmed for days are let go', () => {
  const { id } = put(home());
  run("UPDATE listings SET last_seen = '2020-01-01T00:00:00.000Z'");
  assert.equal(retireStale(8)[0].propertyId, id);
});

test('alerts: favorites, targets, thresholds and hidden homes', () => {
  const [a, b, d, e] = [home(), home(), home(), home()].map((l) => ({ l, id: put(l).id }));
  track(a.id, { favorite: true }); track(b.id, { favorite: true, targetPrice: 95_000 }); track(d.id, { favorite: true, hidden: true });
  const changes = [a, b, d, e].flatMap(({ l }) => put({ ...l, price: 94_000 }).changes);
  const got = buildAlerts(changes, [], () => []);
  assert.deepEqual(got.map((x) => [x.propertyId, x.type, x.push]), [[a.id, 'drop', true], [b.id, 'target', true]]);
  assert.match(got[0].title, /Down \$6,000 \(6\.0%\)/);
  saveSettings({ favoriteDropPct: 10 });
  assert.deepEqual(buildAlerts(changes, [], () => []).map((x) => x.type), ['target'], 'small drops are muted, targets never are');
  const up = put({ ...a.l, price: 99_000 }).changes;
  assert.deepEqual(buildAlerts(up, [], () => []).map((x) => [x.type, x.push]), [['rise', false]]);
  storeAlerts(got);
  assert.equal(unread(), 2);
});

test('alerts follow what each search asked for', () => {
  const l = home(), { id } = put(l);
  const s = (notify: Partial<SavedSearch['notify']>) => saveSearch(null, { name: 'S', criteria: c(), notify: { newMatch: true, priceDrop: true, statusChange: false, backOnMarket: true, push: false, ...notify } });
  const drop = put({ ...l, price: 90_000 }).changes, pend = put({ ...l, price: 90_000, status: 'pending' }).changes;
  assert.deepEqual(pend.map((x) => x.type), ['status']);
  assert.deepEqual(buildAlerts([...drop, ...pend], [], () => [s({})]).map((x) => [x.type, x.push]), [['drop', false]]);
  assert.deepEqual(buildAlerts([...drop, ...pend], [], () => [s({ priceDrop: false, statusChange: true })]).map((x) => x.type), ['status']);
  const many = Array.from({ length: 20 }, () => put(home()).id);
  assert.equal(buildAlerts([], [{ search: s({}), ids: many, first: true }], () => []).length, 1, 'the first run is one summary, not twenty alerts');
  assert.equal(buildAlerts([], [{ search: s({}), ids: many.slice(0, 3), first: false }], () => []).length, 3);
  assert.equal(buildAlerts([], [{ search: s({ newMatch: false }), ids: [id], first: false }], () => []).length, 0);
});

test('filters: every home that fails a rule is left out, and missing facts are the owner’s call', () => {
  const p = prop(put(home({ price: 120_000, beds: 3, yearBuilt: null, hoaMonthly: null, description: 'Fixer with a new roof. Seller is motivated.' })).id)!;
  const yes = (x: Partial<Criteria>) => assert.ok(matches(p, c(x)), JSON.stringify(x)), no = (x: Partial<Criteria>) => assert.ok(!matches(p, c(x)), JSON.stringify(x));
  yes({}); yes({ priceMin: 120_000, priceMax: 120_000 }); no({ priceMax: 119_999 }); no({ bedsMin: 4 }); yes({ bathsMin: 1.5 }); no({ bathsMin: 2 });
  yes({ yearMin: 1990 }); no({ yearMin: 1990, strictUnknown: true });
  no({ types: ['condo'] }); no({ statuses: ['pending'] }); yes({ statuses: ['active', 'pending'] }); no({ sources: ['hubzu'] });
  yes({ keywordsAny: ['fixer', 'pool'] }); no({ keywordsAll: ['fixer', 'pool'] }); no({ keywordsNone: ['roof'] }); yes({ keywordsNone: ['oof'] }); yes({ text: '44301 sample' });
  yes({ locations: [{ kind: 'zip', zip: '44301', state: 'OH' }] }); no({ locations: [{ kind: 'zip', zip: '44302', state: 'OH' }] });
  no({ locations: [{ kind: 'state', state: 'OH' }], excludeLocations: [{ kind: 'zip', zip: '44301', state: 'OH' }] });
  yes({ locations: [{ kind: 'radius', lat: 41.06, lng: -81.52, miles: 2, label: '' }] }); no({ locations: [{ kind: 'radius', lat: 41.2, lng: -81.52, miles: 2, label: '' }] });
  no({ profitMin: 1 }); // no numbers yet, and a profit filter asks for proof
  no({ underMaoOnly: true });
});

test('sorting puts unknowns last both ways', () => {
  for (const [price, sqft] of [[100_000, 1000], [50_000, 2000], [70_000, null]] as const) put(home({ price, sqft }));
  const list = [...props().values()];
  assert.deepEqual(sortBy(list, 'sqft', 'asc').map((p) => p.sqft), [1000, 2000, null]);
  assert.deepEqual(sortBy(list, 'sqft', 'desc').map((p) => p.sqft), [2000, 1000, null]);
});

test('a home is valued from finished neighbours, not from fixers, bids or itself', async () => {
  const me = put(home({ address: '1 Subject St', price: 90_000, description: 'Handyman special, needs work throughout. Sold as-is.' })).id;
  for (let i = 0; i < 8; i++) put(home({ address: `${i + 1} Nice Ave`, price: 200_000 + i * 1000, lat: 41.05 + i * 0.0005, description: 'Fully renovated with new kitchen, new bathrooms, new roof and new furnace.' }));
  for (let i = 0; i < 6; i++) put(home({ address: `${i + 1} Rough Rd`, price: 60_000, lat: 41.05 - i * 0.0005, description: 'Gut job. Bring your contractor, needs work.' }));
  for (let i = 0; i < 6; i++) put(home({ source: 'hubzu', address: `${i + 1} Bid Blvd`, price: 20_000, priceKind: 'opening_bid', saleType: 'auction' }));
  put(home({ address: '1 Far St', price: 900_000, lat: 41.4, description: 'Fully renovated with new kitchen.' }));
  await analyze();
  const m = prop(me)!.metrics!;
  assert.ok(m.arv! > 190_000 && m.arv! < 202_000, `ARV ${m.arv}`);
  assert.equal(m.compCount, 8);
  assert.equal(m.arvConfidence, 'high');
  assert.ok(m.rehab! >= 38 * 1400, 'a fixer gets a fixer budget');
  assert.ok(m.score > prop([...props().values()].find((p) => p.address === '3 Nice Ave')!.id)!.metrics!.score);
  track(me, { overrides: { arv: 150_000, rehab: 10_000 } });
  await analyze([me]);
  assert.equal(prop(me)!.metrics!.arv, 150_000); assert.equal(prop(me)!.metrics!.rehab, 10_000);
});

test('a favorite typed in by address joins up with the listing when a site has it', async () => {
  const r = await addFavorite('77 Sample Court, Akron, OH 44301', 80_000);
  assert.equal(r.found, false);
  assert.equal(prop(r.id)!.status, 'not_listed');
  const l = home({ address: '77 Sample Ct', price: 100_000 }), hit = put(l);
  assert.equal(hit.id, r.id);
  assert.deepEqual(hit.changes.map((x) => x.type), ['relisted']);
  assert.equal(prop(r.id)!.favoritePrice, 100_000, 'the first price seen is the one to compare with');
  const again = await addFavorite('https://www.zillow.com/homedetails/77-Sample-Ct-Akron-OH-44301/9_zpid/');
  assert.deepEqual([again.id, again.found], [r.id, true]);
  assert.deepEqual(buildAlerts(put({ ...l, price: 79_000 }).changes, [], () => []).map((x) => x.type), ['target']);
  await assert.rejects(addFavorite('no idea'), /street address/);
  cancelRun();
});

test('facts and a price can be entered by hand for a home no site lists', async () => {
  const { id } = await addFavorite('78 Sample Court, Akron, OH 44301');
  await setFacts(id, { beds: 4, sqft: 1800, price: 120_000 });
  assert.partialDeepStrictEqual(prop(id)!, { beds: 4, sqft: 1800, price: 120_000, status: 'active' });
  cancelRun();
});

test('a search only reports a home the first time it matches', () => {
  const l = home({ price: 210_000 }), { id } = put(l), s = saveSearch(null, { name: 'Under 200', criteria: c({ priceMax: 200_000 }) });
  assert.deepEqual(updateMatches(s.id), []);
  put({ ...l, price: 195_000 });
  assert.deepEqual(updateMatches(s.id), [id]);
  put({ ...l, price: 205_000 }); assert.deepEqual(updateMatches(s.id), []);
  put({ ...l, price: 190_000 }); assert.deepEqual(updateMatches(s.id), []);
});

test('overlapping searches share one visit, wide enough for both', () => {
  const zip = { kind: 'zip', zip: '44301', state: 'OH' } as const, mk = (x: Partial<Criteria>) => saveSearch(null, { name: 'x', criteria: c({ locations: [zip], ...x }) });
  const t = plan([mk({ priceMax: 100_000, types: ['house'] }), mk({ priceMax: 200_000, types: ['multi'] })], SOURCES).get('coldwell')!;
  assert.equal(t.length, 1);
  assert.equal(t[0].priceMax, 500_000);
  assert.deepEqual(t[0].types!.sort(), ['house', 'multi']);
  assert.equal(plan([mk({ priceMax: 100_000 }), mk({})], SOURCES).get('coldwell')![0].priceMax, undefined, 'one search with no ceiling removes it');
});

test('the schedule fires once per slot, catches up after sleep, and respects the switches', async () => {
  saveSearch(null, { name: 'x', criteria: c({ locations: [{ kind: 'zip', zip: '44301', state: 'OH' }] }) });
  const runs = () => all('SELECT trigger FROM runs ORDER BY id').map((r) => r.trigger);
  const idle = async () => { for (let i = 0; i < 200 && runState(); i++) await new Promise((r) => setTimeout(r, 10)); };
  const hhmm = (d: Date) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  const setTime = (minsAgo: number, x = {}) => saveSettings({ schedule: { enabled: true, catchUp: true, times: [hhmm(new Date(Date.now() - minsAgo * 60_000))], ...x } });
  setTime(1); tick(); await idle();
  assert.deepEqual(runs(), [], 'the first ever start waits for the next slot');
  const old = () => kv.set('schedule.handled', '2020-01-01T00:00:00.000Z');
  old(); tick(); tick(); await idle(); tick(); await idle();
  assert.deepEqual(runs(), ['schedule']);
  run('DELETE FROM runs'); old(); setTime(45); tick(); await idle();
  assert.deepEqual(runs(), ['catch-up']);
  run('DELETE FROM runs'); old(); setTime(45, { catchUp: false }); tick(); await idle();
  assert.deepEqual(runs(), []);
  old(); setTime(1, { enabled: false }); tick(); await idle();
  assert.deepEqual(runs(), []); assert.equal(nextRun(), null);
  setTime(-30); const next = +new Date(nextRun()!) - Date.now();
  assert.ok(next > 0 && next <= 31 * 60_000, 'the next run is the coming slot');
});

test('messages reach a webhook and a push topic, and a failure is reported', async () => {
  const got: { url: string; title?: string; body: string }[] = [];
  const s = http.createServer((q, r) => { let b = ''; q.on('data', (x) => (b += x)).on('end', () => { got.push({ url: q.url!, title: q.headers.title as string, body: b }); r.statusCode = q.url === '/bad' ? 500 : 200; r.end(); }); }).listen(0, '127.0.0.1');
  await new Promise((r) => s.once('listening', r));
  const base = `http://127.0.0.1:${(s.address() as any).port}`, items = [{ title: 'Down $5,000', body: '9 Oak St' }];
  saveSettings({ notify: { webhook: { enabled: true, url: base + '/hook' }, ntfy: { enabled: true, server: base, topic: 'my-topic' } } });
  assert.deepEqual((await deliver('2 updates', items)).map((x) => [x.channel, x.ok]), [['ntfy', true], ['webhook', true]]);
  assert.partialDeepStrictEqual(got[0], { url: '/my-topic', title: '2 updates' });
  assert.match(JSON.parse(got[1].body).text, /2 updates[\s\S]*Down \$5,000/);
  saveSettings({ notify: { webhook: { url: base + '/bad' } } });
  assert.partialDeepStrictEqual((await deliver('x', items, 'webhook'))[0], { ok: false, error: 'Webhook answered 500' });
  s.close();
});

test('saved secrets are masked, and saving the mask back keeps them', () => {
  acceptSettings({ rentcastKey: 'abc123', notify: { email: { pass: 'hunter2' } } });
  const shown = publicSettings();
  assert.ok(!JSON.stringify(shown).includes('abc123') && !JSON.stringify(shown).includes('hunter2'));
  acceptSettings(shown);
  assert.equal(settings().rentcastKey, 'abc123'); assert.equal(settings().notify.email.pass, 'hunter2');
  acceptSettings({ rentcastKey: '' });
  assert.equal(settings().rentcastKey, '');
  assert.equal(get('SELECT count(*) n FROM settings WHERE key = ?', 'app')!.n, 1);
});
