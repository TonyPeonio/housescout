// The scraper as it runs on GitHub: restore the last published listings, scrape, publish again.
//   node server/cloud.ts <folder with the last housescout.db.gz and meta.json> <folder to write the new ones to>
// The repository, its logs and the site are public, so nothing here prints or publishes an address, a search or a favorite.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { DatabaseSync } from 'node:sqlite';
import { fingerprint, type Meta, type Plan, type Watched } from '../shared/plan.ts';
import type { LocationSpec } from '../shared/types.ts';

const say = (s: string) => console.log(s);
/** Ceilings a plan cannot raise, so one bad number cannot keep a machine busy or lean on a listing site. */
const MOST = { maxPages: 150, maxDetails: 250, maxMinutes: 25, compHeadroom: 3, staleDays: 30 };

export function readPlan(text: string | undefined, fallback: string): Plan {
  if (!text?.trim()) return JSON.parse(fs.readFileSync(fallback, 'utf8'));
  let p: Plan;
  // The parser's own message would quote the plan into a public log.
  try { p = JSON.parse(text); } catch { throw new Error('The saved plan is not readable. Open the site and press "Send my searches again" in Settings.'); }
  if (p.v !== 1 || !Array.isArray(p.searches) || !Array.isArray(p.watch)) throw new Error('The saved plan is from a different version of the site.');
  return p;
}

/** Loads searches and watched homes into the working database, with everything already on file counted as seen. */
export async function applyPlan(plan: Plan, last: Meta | null) {
  const { run } = await import('./lib/db.ts');
  const { geocode, locationKey } = await import('./lib/geo.ts');
  const { saveSettings, DEFAULTS } = await import('./lib/settings.ts');
  const { saveSearch, updateMatches } = await import('./lib/searches.ts');
  const { findHome, track } = await import('./lib/track.ts');
  const { loadStore, refresh } = await import('./lib/store.ts');
  const { addrKey } = await import('./lib/normalize.ts');
  const { now } = await import('./lib/db.ts');

  for (const t of ['matches', 'alerts', 'searches', 'tracking', 'notes']) run(`DELETE FROM ${t}`);
  const s = plan.settings ?? {}, scrape: Record<string, number> = {};
  for (const [k, most] of Object.entries(MOST)) { const v = Number(s.scrape?.[k] ?? (DEFAULTS.scrape as any)[k]); scrape[k] = Math.max(1, Math.min(most, v || 1)); }
  saveSettings({ ...DEFAULTS, ...(s.assumptions && { assumptions: s.assumptions }), ...(s.rehabRates && { rehabRates: s.rehabRates }), sources: s.sources ?? {}, favoriteDropPct: s.favoriteDropPct ?? 0, scrape, notify: { ...DEFAULTS.notify, ...s.notify } });
  loadStore();

  const covered = new Set(last?.areas ?? []);
  for (const x of plan.searches) {
    const id = saveSearch(null, x).id;
    // A search whose places were already scraped has had its first look, so only homes new to it are news.
    if (last && x.criteria.locations.length && x.criteria.locations.every((l) => covered.has(locationKey(l)))) run('UPDATE searches SET last_run_at = ? WHERE id = ?', last.at, id);
    updateMatches(id);
  }
  for (const w of plan.watch.slice(0, 300)) {
    let id = findHome(w);
    if (id == null) {
      const g = await geocode(`${w.address}, ${w.city}, ${w.state} ${w.zip}`).catch(() => null);
      const at: Watched = g ? { ...w, address: g.address, city: g.city, state: g.state, zip: g.zip } : w;
      id = findHome(at);
      if (id == null) {
        const when = now();
        id = Number(run('INSERT OR IGNORE INTO properties(addr_key, address, unit, city, state, zip, lat, lng, status, first_seen, last_seen, price_kind) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)', addrKey(at), at.address, at.unit, at.city, at.state, at.zip, g?.lat, g?.lng, 'not_listed', when, when, 'none').lastInsertRowid);
      }
    }
    refresh([id]);
    track(id, { favorite: w.favorite, stage: w.stage as any, targetPrice: w.targetPrice });
  }
}

/** Writes the public copy: listings and market data, without searches, favorites, settings or anyone's prose. */
export async function publish(out: string, at: string, status: string, specs: LocationSpec[]): Promise<Meta> {
  const { all, db, DATA_DIR } = await import('./lib/db.ts');
  const { condense } = await import('./lib/condition.ts');
  const { locationKey } = await import('./lib/geo.ts');
  const { settings } = await import('./lib/settings.ts');
  const file = path.join(DATA_DIR, 'public.db');
  fs.rmSync(file, { force: true });
  db.prepare('VACUUM INTO ?').run(file);

  const pub = new DatabaseSync(file);
  pub.exec('PRAGMA foreign_keys = ON; BEGIN');
  for (const t of ['matches', 'alerts', 'searches', 'tracking', 'notes', 'comps']) pub.exec(`DELETE FROM ${t}`);
  pub.exec("DELETE FROM settings WHERE key IN ('app', 'schedule.handled')");
  // An address nobody is selling is here only because it was typed in as a favorite.
  pub.exec("DELETE FROM properties WHERE status = 'not_listed' OR NOT EXISTS (SELECT 1 FROM listings l WHERE l.property_id = properties.id)");
  pub.prepare("DELETE FROM properties WHERE status IN ('off_market', 'sold') AND last_seen < ?").run(new Date(Date.now() - 400 * 86_400_000).toISOString());
  const read = pub.prepare('UPDATE properties SET remarks = ?, signals = ? WHERE id = ?'), pics = pub.prepare('UPDATE properties SET photos = ? WHERE id = ?'), series = pub.prepare('UPDATE zip_market SET series = ? WHERE zip = ?');
  for (const r of all('SELECT id, description, signals FROM properties WHERE description IS NOT NULL')) {
    const c = condense(r.description), said = new Map(c.signals.map((x) => [x.key, x.hit]));
    // The working copy quotes more of the remarks beside each signal than should be public.
    read.run(JSON.stringify(c), JSON.stringify(JSON.parse(r.signals).map((x: any) => ({ ...x, hit: said.get(x.key) ?? '' }))), r.id);
  }
  for (const r of all('SELECT id, photos FROM properties WHERE json_array_length(photos) > 12')) pics.run(JSON.stringify(JSON.parse(r.photos).slice(0, 12)), r.id);
  pub.exec('UPDATE properties SET description = NULL');
  pub.exec("UPDATE runs SET label = 'All searches and favorites', matched = 0");
  pub.exec('DELETE FROM runs WHERE id NOT IN (SELECT id FROM runs ORDER BY id DESC LIMIT 60)');
  pub.exec('DELETE FROM zip_market WHERE state IS NULL OR state NOT IN (SELECT DISTINCT state FROM properties)');
  // Five years of monthly values draw the same line as five years of quarterly ones.
  for (const r of pub.prepare('SELECT zip, series FROM zip_market WHERE series IS NOT NULL').all() as any[]) { const v = JSON.parse(r.series); if (v.length > 30) series.run(JSON.stringify(v.filter((_: number, i: number) => (v.length - 1 - i) % 3 === 0)), r.zip); }
  pub.exec('COMMIT; PRAGMA journal_mode = DELETE; VACUUM');
  const homes = Number((pub.prepare('SELECT count(*) n FROM properties').get() as any).n);
  pub.close();

  const raw = fs.readFileSync(file);
  raw[18] = raw[19] = 1; // plain rollback journal: browsers cannot open a write-ahead one from memory
  const gz = zlib.gzipSync(raw, { level: 9 });
  const s = settings();
  const meta: Meta = { at, status, homes, bytes: gz.length, areas: [...new Set(specs.map(locationKey))], numbers: fingerprint([s.assumptions, s.rehabRates]) };
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, 'housescout.db.gz'), gz);
  fs.writeFileSync(path.join(out, 'meta.json'), JSON.stringify(meta));
  fs.rmSync(file, { force: true });
  return meta;
}

async function main(from: string, to: string) {
  const plan = readPlan(process.env.HOUSESCOUT_PLAN, path.resolve(import.meta.dirname, '../cloud/plan.json'));
  const dir = path.resolve(process.env.HOUSESCOUT_DATA ?? 'data'), state = path.join(from, 'housescout.db.gz');
  fs.mkdirSync(dir, { recursive: true });
  let last: Meta | null = null;
  if (fs.existsSync(state)) {
    fs.writeFileSync(path.join(dir, 'housescout.db'), zlib.gunzipSync(fs.readFileSync(state)));
    last = JSON.parse(fs.readFileSync(path.join(from, 'meta.json'), 'utf8'));
  }
  say(last ? `Starting from ${last.homes} homes published ${last.at}` : 'Starting fresh');

  const { all, get } = await import('./lib/db.ts');
  const { cleanUpRuns, runState, startRun } = await import('./lib/runner.ts');
  const { loadMarket, updateMarket, updateMortgage } = await import('./lib/market.ts');
  const { statesFor } = await import('./lib/geo.ts');
  cleanUpRuns();
  loadMarket();
  await applyPlan(plan, last);

  const specs = plan.searches.filter((s) => s.active).flatMap((s) => s.criteria.locations);
  const have = new Set(all('SELECT DISTINCT state FROM zip_market').map((r) => r.state)), want = [...specs.flatMap(statesFor), ...plan.watch.map((w) => w.state)];
  await Promise.all([updateMortgage(), updateMarket(want.some((s) => s && !have.has(s)))]);

  const beat = setInterval(() => { const r = runState(); if (r) say(`${r.phase}: ${r.steps.map((x) => `${x.source} ${x.done}/${x.total} ${x.status} ${x.found}`).join(', ')}${r.details.total ? `, pages opened ${r.details.done}/${r.details.total}` : ''}`); }, 2 * 60_000);
  await startRun({ trigger: process.env.HOUSESCOUT_TRIGGER === 'schedule' ? 'schedule' : 'manual' });
  clearInterval(beat);
  await updateMarket();

  const r = get('SELECT * FROM runs ORDER BY id DESC LIMIT 1')!;
  for (const s of JSON.parse(r.steps)) say(`${s.name.padEnd(28)} ${s.status.padEnd(8)} ${String(s.found).padStart(6)} listings ${String(s.pages).padStart(4)} pages ${Math.round(s.ms / 1000)}s${/refused|asks bots/.test(s.notes.join()) ? '  (site refused)' : ''}`);
  if (!r.found) throw new Error('No site returned any listings, so the last published ones stay up.');
  const meta = await publish(to, r.finished_at, r.status, specs);
  say(`Published ${meta.homes} homes, ${(meta.bytes / 1e6).toFixed(1)} MB. ${r.found} listings read, ${r.added} new homes, ${r.changed} changed, ${r.gone} gone.`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  const [from, to] = process.argv.slice(2);
  if (!from || !to) { console.error('Usage: node server/cloud.ts <last> <next>'); process.exit(1); }
  main(from, to).catch((e: Error) => { console.error(e.message); process.exitCode = 1; });
}
