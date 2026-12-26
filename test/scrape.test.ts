// Scrapes from start to finish against made-up sites: what a fast one skips, what a full one reads, the progress bar, and the email.
import './setup.ts';
import assert from 'node:assert/strict';
import net from 'node:net';
import { before, test, type TestContext } from 'node:test';
import nodemailer from 'nodemailer';
import type { RawListing } from '../server/lib/normalize.ts';
import type { Source, SweepEnd } from '../server/sources/types.ts';
import type { RunState } from '../server/lib/runner.ts';

const { SOURCES, sourceById } = await import('../server/sources/index.ts');
const { all, get, run } = await import('../server/lib/db.ts');
const { runState, startRun } = await import('../server/lib/runner.ts');
const { saveSearch } = await import('../server/lib/searches.ts');
const { DEFAULTS, saveSettings } = await import('../server/lib/settings.ts');
const { loadStore, props } = await import('../server/lib/store.ts');
const { track } = await import('../server/lib/track.ts');
const { kv } = await import('../server/lib/settings.ts');
const { digest, lastSummary, sendSummary, testSummary } = await import('../server/lib/summary.ts');
const { progress } = await import('../server/lib/progress.ts');

// Newest first, three to a page, the way the real broker site lists them.
const home = (n: number, x: Partial<RawListing> = {}): RawListing => ({ source: 'coldwell', sourceId: `h${n}`, url: `https://example.test/${n}`, address: `${100 + n} Fast St`, city: 'Akron', state: 'OH', zip: '44301', lat: 41.05, lng: -81.52, type: 'house', beds: 3, baths: 1, sqft: 1300, yearBuilt: 1950, price: 90_000 + n * 1000, status: 'active', ...x });
let market: RawListing[] = [], read: string[] = [], bars: number[] = [];
const fake = (id: string, sweep: () => AsyncGenerator<RawListing[], SweepEnd>) => Object.assign(sourceById.get(id)!, { sweep: async function* (this: Source, _t: unknown, ctx: any) { const it = sweep(); for (;;) { const r = await it.next(); if (r.done) return r.value; read.push(id); ctx.page(Math.ceil(market.length / 3)); const s = runState(); if (s) bars.push(s.pct); yield r.value; } } });

before(() => {
  kv.set('mortgage.at', new Date().toISOString()); // not due, so no run waits for it
  saveSettings({ sources: Object.fromEntries(SOURCES.filter((s) => s.id !== 'coldwell' && s.id !== 'weichert').map((s) => [s.id, false])) });
  fake('coldwell', async function* () { for (let i = 0; i < market.length; i += 3) yield market.slice(i, i + 3); return { complete: true }; });
  fake('weichert', async function* () { yield [home(500, { source: 'weichert', sourceId: 'w1', address: '9 Slow Rd' })]; return { complete: true }; });
  Object.assign(sourceById.get('coldwell')!, { detail: async (url: string) => { read.push(`open ${url.split('/').pop()}`); return market.find((l) => l.url === url) ?? null; } });
  market = Array.from({ length: 24 }, (_, i) => home(24 - i));
  loadStore();
  saveSearch(null, { name: 'Akron <flips>', strategy: 'flip', criteria: { locations: [{ kind: 'zip', zip: '44301', state: 'OH' }], excludeLocations: [] } });
});

test('a full scrape reads every page of every site, and its bar only moves forward', async () => {
  await startRun({ trigger: 'manual', full: true });
  assert.equal(read.filter((r) => r === 'coldwell').length, 8);
  assert.equal(read.filter((r) => r === 'weichert').length, 1);
  assert.equal(props().size, 25);
  assert.deepEqual(bars, [...bars].sort((a, b) => a - b));
  assert.ok(bars.every((b) => b >= 0 && b < 100));
});

test('a fast scrape takes the new homes, stops at known ones, checks favorites and calls nothing gone', async () => {
  const fav = [...props().values()].find((p) => p.address === '101 Fast St')!;
  track(fav.id, { favorite: true });
  market = [home(26), home(25), ...market.map((l) => (l.sourceId === 'h1' ? { ...l, price: 70_000 } : l))];
  read = [];
  await startRun({ trigger: 'manual' });
  assert.equal(read.filter((r) => r === 'coldwell').length, 3, 'one page with news and two without');
  assert.ok(!read.includes('weichert'), 'the slow site waits for the schedule');
  assert.ok(read.includes('open 1'), 'the favorite further down the list is checked on its own page');
  assert.equal(props().get(fav.id)!.price, 70_000);
  assert.ok([...props().values()].some((p) => p.address === '126 Fast St'));
  assert.equal(all("SELECT 1 FROM events WHERE type = 'status'").length, 0);
  const r = get('SELECT status, steps, gone FROM runs ORDER BY id DESC LIMIT 1')!;
  assert.deepEqual([r.status, r.gone], ['done', 0]);
  assert.ok(!r.steps.includes('"part"') && !r.steps.includes('"at"'));
});

test('time left over goes to the areas that were cut short', async (t) => {
  const cb = sourceById.get('coldwell')!, was = cb.sweep, spent: Record<string, number> = {};
  t.after(() => { cb.sweep = was; run("DELETE FROM searches WHERE name = 'Two more'"); });
  // Three areas share 90 seconds. Two end at once, so the third may go past its own 30.
  let clock = Date.now();
  t.mock.method(Date, 'now', () => clock);
  cb.sweep = async function* (x, ctx) { for (let i = 0; i < 40; i++) { clock += 5000; spent[x.label] = (spent[x.label] ?? 0) + 5; ctx.page(40); yield [home(9000 + clock % 1e6, { zip: x.spec.kind === 'zip' ? x.spec.zip : '' })]; if (!x.scope.includes('44301')) return { complete: true }; } return { complete: true }; };
  saveSearch(null, { name: 'Two more', criteria: { locations: [{ kind: 'zip', zip: '44302', state: 'OH' }, { kind: 'zip', zip: '44303', state: 'OH' }], excludeLocations: [] } });
  await startRun({ trigger: 'manual' });
  const long = Math.max(...Object.values(spent));
  assert.deepEqual(Object.values(spent).filter((s) => s === 5).length, 2, JSON.stringify(spent));
  assert.ok(long > 60 && long <= 90, JSON.stringify(spent));
  const step = JSON.parse(get('SELECT steps FROM runs ORDER BY id DESC LIMIT 1')!.steps)[0];
  assert.deepEqual([step.status, step.done, step.total], ['partial', 3, 3]);
  run("DELETE FROM properties WHERE id IN (SELECT property_id FROM listings WHERE source_id LIKE 'h9%' AND length(source_id) > 4)");
  loadStore();
});

test('the bar follows pages read, and never needs more than the time limit', () => {
  const now = Date.now(), step = (x = {}) => ({ source: 'coldwell', name: '', status: 'running', area: '', done: 0, total: 1, found: 0, added: 0, changed: 0, pages: 0, notes: [], ms: 0, at: now - 30_000, part: 0.5, ...x });
  const state = (x = {}) => ({ id: 1, startedAt: new Date(now - 30_000).toISOString(), phase: 'Reading listings', steps: [step()], details: { done: 0, total: 0, most: 0 }, budget: 90_000, pct: 0, ...x }) as unknown as RunState;
  const half = progress(state(), new Set(), now);
  assert.ok(half.pct > 40 && half.pct < 50, String(half.pct));
  assert.ok(half.left >= 30 && half.left <= 45, String(half.left));
  assert.ok(progress(state({ steps: [step({ part: 0.01 })] }), new Set(), now).left <= 68 + 8);
  assert.equal(progress(state({ steps: [step({ status: 'waiting', at: undefined })], pct: 62 }), new Set(), now).pct, 62);
});

test('the summary covers watched homes, new homes and price drops, with listing text made harmless', () => {
  run("UPDATE properties SET first_seen = '2026-01-01T00:00:00.000Z' WHERE address NOT IN ('125 Fast St', '126 Fast St')");
  run("UPDATE properties SET address = '126 <b>Fast</b> St' WHERE address = '126 Fast St'");
  const other = get("SELECT id FROM properties WHERE address = '110 Fast St'")!.id;
  run("INSERT INTO events(property_id, at, type, old, new) VALUES (?, ?, 'price', '100000', '90000')", other, new Date().toISOString());
  // An opening bid that drifts a little is not a price drop.
  const bid = get("SELECT id FROM properties WHERE address = '111 Fast St'")!.id;
  run("UPDATE properties SET price_kind = 'opening_bid' WHERE id = ?", bid);
  run("INSERT INTO events(property_id, at, type, old, new) VALUES (?, ?, 'price', '100000', '97000')", bid, new Date().toISOString());
  loadStore();
  const d = digest('2026-06-01T00:00:00.000Z');
  assert.equal(d.subject, 'HouseScout: 1 home you watch changed, 2 new homes, 1 price drop');
  assert.match(d.html, /Homes you watch[\s\S]*Down \$21,000[\s\S]*101 Fast St/);
  assert.match(d.html, /Akron &lt;flips&gt;: 2 new homes/);
  assert.match(d.html, /126 &lt;b&gt;Fast&lt;\/b&gt; St/);
  assert.match(d.html, /1 price drop[\s\S]*Down \$10,000 \(10\.0%\)[\s\S]*110 Fast St/);
  assert.match(d.text, /\$70,000 \(Down \$21,000/);
  assert.equal(digest(new Date(Date.now() + 1000).toISOString()).empty, true);
});

/** A mail server that takes one login and keeps what it is sent. */
async function mailServer(password: string) {
  const got: string[] = [];
  const s = net.createServer((c) => {
    let data = false, body = '';
    const say = (t: string) => c.write(t + '\r\n');
    say('220 test');
    c.on('error', () => {});
    c.on('data', (b) => {
      if (data) { body += b; if (body.endsWith('\r\n.\r\n')) { got.push(body); data = false; say('250 ok'); } return; }
      for (const l of b.toString().split('\r\n').filter(Boolean)) {
        if (/^EHLO/i.test(l)) say('250-test\r\n250 AUTH PLAIN');
        else if (/^AUTH PLAIN/i.test(l)) say(Buffer.from(l.split(' ')[2], 'base64').toString().endsWith(`\0${password}`) ? '235 ok' : '535 no such user pat@example.test');
        else if (/^RCPT/i.test(l)) { got.push(l); say('250 ok'); } else if (/^DATA/i.test(l)) { data = true; say('354 go'); } else if (/^QUIT/i.test(l)) { say('221 bye'); c.end(); } else say('250 ok');
      }
    });
  });
  await new Promise<void>((r) => { s.listen(0, '127.0.0.1', r); });
  return { got, port: (s.address() as net.AddressInfo).port, close: () => s.close() };
}

test('the first summary goes out even with nothing to tell', async (t) => {
  const box = await mailServer('right');
  t.after(() => { box.close(); for (const k of ['EMAIL_ADDRESS', 'EMAIL_PASSWORD', 'EMAIL_HOST']) delete process.env[k]; saveSettings({ notify: { email: { enabled: false } } }); run("DELETE FROM settings WHERE key = 'summary.at'"); });
  Object.assign(process.env, { EMAIL_ADDRESS: 'pat@example.test', EMAIL_PASSWORD: 'right', EMAIL_HOST: `127.0.0.1:${box.port}` });
  saveSettings({ notify: { email: { enabled: true } } });
  const later = new Date(Date.now() + 48 * 3_600_000).toISOString();
  assert.equal(await sendSummary('manual', later), 'sent');
  assert.match(box.got[1], /[Nn]othing new/);
  assert.equal(await sendSummary('manual', later), 'nothing new');
});

test('the summary is sent when it is due, once, and a refused password is reported without the address', async (t) => {
  const box = await mailServer('right');
  t.after(() => { box.close(); for (const k of ['EMAIL_ADDRESS', 'EMAIL_PASSWORD', 'EMAIL_HOST', 'EMAIL_TO']) delete process.env[k]; });
  const scrape = async (id: number, trigger: 'manual' | 'schedule' = 'manual') => { market = [home(id), ...market]; await startRun({ trigger }); return lastSummary(); };
  assert.equal(await scrape(40), 'off');
  saveSettings({ notify: { email: { enabled: true, to: '', when: 'scheduled' } } });
  assert.equal(await scrape(41), 'not due');
  assert.equal(await scrape(42, 'schedule'), 'no mailbox');

  Object.assign(process.env, { EMAIL_ADDRESS: 'pat@example.test', EMAIL_TO: 'kim@example.test', EMAIL_PASSWORD: 'wrong', EMAIL_HOST: `127.0.0.1:${box.port}` });
  const said: string[] = [], log = console.error;
  console.error = (...a) => { const m = a.join(' '); if (m.startsWith('[email]')) said.push(m); };
  try { assert.equal(await scrape(43, 'schedule'), 'refused'); } finally { console.error = log; }
  assert.ok(said.length === 1 && !said[0].includes('pat@'), said.join());

  process.env.EMAIL_PASSWORD = 'right';
  assert.equal(await scrape(44, 'schedule'), 'sent');
  assert.match(box.got[0], /kim@example\.test/);
  assert.match(box.got[1], /Subject: HouseScout: /);
  assert.match(box.got[1], /7 new homes/);
  assert.match(box.got[1], /140 Fast St/);
  // Nothing since then, so nothing more to say.
  await startRun({ trigger: 'schedule' });
  assert.equal(lastSummary(), 'nothing new');
  saveSettings({ notify: { email: { when: 'daily' } } });
  assert.equal(await scrape(45, 'schedule'), 'not due');
  assert.equal(box.got.length, 2);
});

/** Notes which server each email would go to, without connecting to any. */
function dialed(t: TestContext) {
  const to: object[] = [];
  t.mock.method(nodemailer, 'createTransport', ({ host, port, secure, auth }: any) => ({ sendMail: async (m: any) => { to.push({ host, port, secure, auth, from: m.from.address, to: m.to }); } }));
  t.after(() => { for (const k of ['EMAIL_ADDRESS', 'EMAIL_PASSWORD', 'EMAIL_HOST']) delete process.env[k]; saveSettings({ notify: DEFAULTS.notify }); });
  return to;
}

test('a password from the secrets never goes to a server named in Settings', async (t) => {
  const to = dialed(t), sent = async () => { await testSummary(); return to.at(-1); };
  saveSettings({ notify: { email: { host: 'evil.example.test', port: 25, user: 'eve@example.test', from: 'eve@example.test', to: 'kim@example.test' } } });
  Object.assign(process.env, { EMAIL_ADDRESS: 'pat@gmail.com', EMAIL_PASSWORD: 'app-password' });
  const auth = { user: 'pat@gmail.com', pass: 'app-password' }, rest = { secure: true, auth, from: 'pat@gmail.com', to: 'kim@example.test' };
  assert.deepEqual(await sent(), { host: 'smtp.gmail.com', port: 465, ...rest });
  process.env.EMAIL_HOST = 'smtp.example.test';
  assert.deepEqual(await sent(), { host: 'smtp.example.test', port: 465, ...rest });
  process.env.EMAIL_HOST = 'smtp.example.test:587';
  assert.deepEqual(await sent(), { host: 'smtp.example.test', port: 587, ...rest, secure: false });

  // Without a server of its own, a mailbox at an unknown provider sends nothing and says what is missing.
  delete process.env.EMAIL_HOST;
  process.env.EMAIL_ADDRESS = 'pat@example.test';
  await assert.rejects(testSummary(), /EMAIL_HOST/);
  delete process.env.EMAIL_ADDRESS;
  await assert.rejects(testSummary(), /EMAIL_ADDRESS/);
  assert.equal(to.length, 3);
});

test('on a computer the mailbox is the one in Settings', async (t) => {
  const to = dialed(t), sent = async (email: object) => { saveSettings({ notify: { email } }); await testSummary(); return to.at(-1); };
  const auth = { user: 'pat@example.test', pass: 'app-password' };
  assert.deepEqual(await sent({ host: 'smtp.example.test', user: auth.user, pass: auth.pass }), { host: 'smtp.example.test', port: 587, secure: false, auth, from: 'pat@example.test', to: 'pat@example.test' });
  assert.deepEqual(await sent({ port: 465, from: 'homes@example.test', to: 'kim@example.test' }), { host: 'smtp.example.test', port: 465, secure: true, auth, from: 'homes@example.test', to: 'kim@example.test' });
  assert.deepEqual(await sent({ host: 'relay.example.test:2525', user: '', pass: '' }), { host: 'relay.example.test', port: 2525, secure: false, auth: undefined, from: 'homes@example.test', to: 'kim@example.test' });
  assert.deepEqual(await sent({ host: '', user: 'pat@gmail.com', pass: 'app-password', from: '' }), { host: 'smtp.gmail.com', port: 465, secure: true, auth: { user: 'pat@gmail.com', pass: 'app-password' }, from: 'pat@gmail.com', to: 'kim@example.test' });
  saveSettings({ notify: { email: { user: '', pass: '' } } });
  await assert.rejects(testSummary(), /Enter the address and app password/);
});
