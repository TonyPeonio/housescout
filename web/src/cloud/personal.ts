// Everything the owner adds (searches, favorites, notes, offers, their own numbers) lives in this browser and is laid over the
// published listings each time the site opens. Homes are remembered by address, not by row number.
import starter from '../../../cloud/plan.json' with { type: 'json' };
import { fingerprint, type Meta, type Plan } from '../../../shared/plan.ts';
import type { LocationSpec, SavedSearch } from '../../../shared/types.ts';
import { buildAlerts, storeAlerts } from '../../../server/lib/alerts.ts';
import { analyze } from '../../../server/lib/analyze.ts';
import { all, get, now, run, tx } from '../../../server/lib/db.ts';
import { boundary, locationKey, zipsFor } from '../../../server/lib/geo.ts';
import type { Change } from '../../../server/lib/ingest.ts';
import { loadMarket } from '../../../server/lib/market.ts';
import { listSearches, matching, updateMatches } from '../../../server/lib/searches.ts';
import { saveSettings, settings } from '../../../server/lib/settings.ts';
import { loadStore, props } from '../../../server/lib/store.ts';
import { findHome, setFacts } from '../../../server/lib/track.ts';
import { emit } from './bus.ts';

type Row = Record<string, any>;
interface Home { seed: Row; track: Row; facts?: Row; notes?: Row[]; comps?: Row[] }
export interface Saved { v: 1; settings: Row | null; searches: Row[]; homes: Record<string, Home>; seen: Record<string, string>; alerts: Row[]; synced: string | null; /** Saved since summary emails became something to turn off instead of on. */ mail?: 1 }

const KEY = 'housescout.saved';
const SEED = ['address', 'unit', 'city', 'state', 'zip', 'county', 'lat', 'lng', 'type', 'units', 'beds', 'baths', 'sqft', 'lot_acres', 'year_built'];
const TRACK = ['favorite', 'favorited_at', 'favorite_price', 'target_price', 'stage', 'stage_at', 'rating', 'hidden', 'tags', 'seen_at', 'overrides', 'rehab_plan'];
const NOTE = ['at', 'kind', 'body', 'amount'], COMP = ['address', 'city', 'state', 'zip', 'lat', 'lng', 'price', 'sqft', 'beds', 'baths', 'year_built', 'type', 'sold_date', 'source', 'note'];
const pick = (r: Row, cols: string[]) => Object.fromEntries(cols.filter((c) => r[c] != null).map((c) => [c, r[c]]));
const insert = (table: string, r: Row) => run(`INSERT OR REPLACE INTO ${table}(${Object.keys(r).join(', ')}) VALUES (${Object.keys(r).map(() => '?').join(',')})`, ...Object.values(r));

let meta: Meta | null = null, synced: string | null = null;
/** Corrections typed into "Correct the facts", by address. */
let facts: Record<string, Row> = {};
export const published = () => meta;
export const setMeta = (m: Meta | null) => { meta = m; };

export const read = (): Saved | null => { try { const s = JSON.parse(localStorage.getItem(KEY) ?? 'null'); return s?.v === 1 ? s : null; } catch { return null; } };

export function snapshot(): Saved {
  const homes: Saved['homes'] = {}, seen: Saved['seen'] = {}, key = new Map<number, string>();
  for (const t of ['notes', 'comps']) run(`INSERT OR IGNORE INTO tracking(property_id) SELECT property_id FROM ${t} WHERE property_id IS NOT NULL`);
  for (const r of all(`SELECT p.addr_key, p.id AS pid, ${SEED.map((c) => 'p.' + c).join(', ')}, ${TRACK.map((c) => 't.' + c).join(', ')} FROM tracking t JOIN properties p ON p.id = t.property_id`)) {
    key.set(r.pid, r.addr_key);
    homes[r.addr_key] = { seed: pick(r, SEED), track: pick(r, TRACK), ...(facts[r.addr_key] && { facts: facts[r.addr_key] }) };
  }
  for (const n of all('SELECT * FROM notes ORDER BY id')) (homes[key.get(n.property_id)!].notes ??= []).push(pick(n, NOTE));
  for (const c of all('SELECT * FROM comps WHERE property_id IS NOT NULL ORDER BY id')) (homes[key.get(c.property_id)!].comps ??= []).push(pick(c, COMP));
  // Most homes were only looked at. Those need a date and nothing else.
  for (const [k, h] of Object.entries(homes)) {
    const t = h.track;
    if (t.favorite || t.favorited_at || t.stage || t.rating != null || t.hidden || t.target_price != null || t.rehab_plan || h.facts || h.notes || h.comps || (t.tags && t.tags !== '[]') || (t.overrides && t.overrides !== '{}')) continue;
    if (t.seen_at) seen[k] = t.seen_at.slice(0, 10);
    delete homes[k];
  }
  const app = get('SELECT value FROM settings WHERE key = ?', 'app');
  return { v: 1, mail: 1, settings: app ? JSON.parse(app.value) : null, searches: all('SELECT * FROM searches ORDER BY id'), homes, seen, synced,
    alerts: all('SELECT a.at, a.type, a.search_id, a.title, a.body, a.read, p.addr_key AS home FROM alerts a LEFT JOIN properties p ON p.id = a.property_id ORDER BY a.id DESC LIMIT 300').reverse() };
}
export function save() {
  try { localStorage.setItem(KEY, JSON.stringify(snapshot())); }
  catch { throw new Error('This browser has no room left to save changes. Download a backup in Settings, then clear some site data.'); }
}

/** Puts saved data over the listings, works out what is new since the last visit, and rescores with the owner's own numbers. */
export async function apply(s: Saved | null) {
  facts = {};
  tx(() => {
    for (const t of ['matches', 'alerts', 'notes', 'comps', 'tracking', 'searches']) run(`DELETE FROM ${t}`);
    if (!s) starter.searches.forEach((x, i) => insert('searches', { id: i + 1, name: x.name, strategy: x.strategy, active: 1, color: x.color, criteria: JSON.stringify(x.criteria), notify: JSON.stringify(x.notify), created_at: now(), last_run_at: meta?.at ?? null }));
    else {
      for (const r of s.searches) insert('searches', r);
      for (const [k, at] of Object.entries(s.seen)) run('INSERT OR IGNORE INTO tracking(property_id, seen_at) SELECT id, ? FROM properties WHERE addr_key = ?', at, k);
      const ids = new Map<string, number>();
      for (const [k, h] of Object.entries(s.homes)) {
        const known = get('SELECT id FROM properties WHERE addr_key = ?', k)?.id ?? findHome({ unit: null, zip: '', city: '', ...h.seed } as any);
        const id = known ?? Number(run(`INSERT INTO properties(addr_key, status, price_kind, first_seen, last_seen, ${Object.keys(h.seed).join(', ')}) VALUES (?, 'not_listed', 'none', ?, ?${', ?'.repeat(Object.keys(h.seed).length)})`, k, h.track.favorited_at ?? now(), h.track.favorited_at ?? now(), ...Object.values(h.seed)).lastInsertRowid);
        const at = get('SELECT addr_key FROM properties WHERE id = ?', id)!.addr_key;
        ids.set(k, id);
        insert('tracking', { property_id: id, ...h.track });
        // Added before any site was seen selling it: its history starts at the first price published.
        run('UPDATE tracking SET favorite_price = (SELECT price FROM properties WHERE id = property_id) WHERE property_id = ? AND favorite = 1 AND favorite_price IS NULL', id);
        if (h.facts) facts[at] = h.facts;
        for (const n of h.notes ?? []) insert('notes', { property_id: id, ...n });
        for (const c of h.comps ?? []) insert('comps', { property_id: id, ...c });
      }
      for (const { home, ...a } of s.alerts) insert('alerts', { ...a, property_id: home ? ids.get(home) ?? get('SELECT id FROM properties WHERE addr_key = ?', home)?.id ?? null : null });
    }
  });
  if (s?.settings) saveSettings(s.settings);
  if (!s?.mail) saveSettings({ notify: { email: { enabled: true } } });
  loadStore();
  loadMarket();
  for (const [k, f] of Object.entries(facts)) {
    const id = get('SELECT id FROM properties WHERE addr_key = ?', k)!.id, { at, ...v } = f;
    await setFacts(id, v);
    run("UPDATE events SET at = ? WHERE property_id = ? AND source = 'manual'", at, id);
  }

  const a = settings();
  if (meta && fingerprint([a.assumptions, a.rehabRates]) !== meta.numbers) await analyze();
  else await analyze([...props().values()].filter((p) => p.rehabPlan || Object.keys(p.overrides).length || p.status === 'not_listed').map((p) => p.id));

  const since = s?.synced;
  if (since && meta && meta.at > since) news(since);
  synced = meta?.at ?? synced;
  markCovered();
  for (const x of listSearches()) updateMatches(x.id);
  save();
  void outlines(listSearches().flatMap((x) => [...x.criteria.locations, ...x.criteria.excludeLocations]));
}

const LIVE = new Set(['active', 'pending', 'coming_soon']);
/** The same alerts the scraper would raise, worked out here because only this browser knows what is being watched. */
function news(since: string) {
  const changes: Change[] = all("SELECT property_id, type, old, new FROM events WHERE at > ? AND type IN ('price', 'status') ORDER BY id", since)
    .map((e) => ({ propertyId: e.property_id, old: e.old, next: e.new, type: e.type === 'price' ? 'price' : !LIVE.has(e.new) ? 'gone' : LIVE.has(e.old) ? 'status' : 'relisted' }));
  const active = listSearches().filter((x) => x.active), hits = new Map(active.map((x) => [x.id, matching(x.criteria, true)]));
  const fresh = active.filter((x) => x.lastRunAt || covered(x)).map((search) => ({ search, first: !search.lastRunAt, ids: hits.get(search.id)!.filter((p) => !search.lastRunAt || p.firstSeen > since).map((p) => p.id) }));
  storeAlerts(buildAlerts(changes, fresh, (id) => active.filter((x) => hits.get(x.id)!.some((p) => p.id === id))));
}

/** ZIP codes the last scrape read in full. Whole-state areas only bring foreclosures and auctions, so they don't count here. */
function readZips(): Set<string> {
  const out = new Set<string>();
  for (const k of meta?.areas ?? []) {
    const [kind, a, b] = k.split(':');
    const spec: LocationSpec | null = kind === 'zip' ? { kind, zip: a, state: '' } : kind === 'city' || kind === 'county' ? { kind, state: a, name: b } : null;
    if (spec) for (const z of zipsFor(spec)) out.add(z.zip);
  }
  return out;
}
export function covered(s: Pick<SavedSearch, 'criteria'>, zips = readZips()): boolean {
  const l = s.criteria.locations;
  return l.length > 0 && l.every((x) => meta?.areas.includes(locationKey(x)) || (x.kind !== 'state' && zipsFor(x).length > 0 && zipsFor(x).every((z) => zips.has(z.zip))));
}
export function markCovered() {
  const zips = readZips();
  for (const s of listSearches()) run('UPDATE searches SET last_run_at = ? WHERE id = ?', covered(s, zips) ? meta!.at : s.lastRunAt && s.lastRunAt < (meta?.at ?? '') ? s.lastRunAt : null, s.id);
}

/** City and county outlines sharpen matching. Published ones come with the listings; others are fetched once needed. */
export async function outlines(specs: LocationSpec[]) {
  const need = specs.filter((l) => (l.kind === 'city' || l.kind === 'county') && !get('SELECT 1 x FROM shapes WHERE key = ?', locationKey(l)));
  if (!need.length) return;
  await Promise.all(need.map((l) => boundary(l).catch(() => null)));
  for (const s of listSearches()) updateMatches(s.id);
  emit('data', { reason: 'outlines' });
}

export function rememberFacts(id: number, f: Row) {
  const k = get('SELECT addr_key FROM properties WHERE id = ?', id)?.addr_key;
  if (k) facts[k] = { ...facts[k], ...f, at: now() };
}

/** What the scraper needs to know, and no more. */
export function plan(): Plan {
  const s = settings(), { enabled, to, when } = s.notify.email;
  return {
    v: 1,
    searches: listSearches().map(({ name, strategy, active, color, criteria, notify }) => ({ name, strategy, active, color, criteria, notify })),
    watch: [...props().values()].filter((p) => p.favorite || p.stage).map((p) => ({ key: '', address: p.address, unit: p.unit, city: p.city, state: p.state, zip: p.zip, favorite: p.favorite, stage: p.stage, targetPrice: p.targetPrice })),
    settings: { sources: s.sources, favoriteDropPct: s.favoriteDropPct, assumptions: s.assumptions, rehabRates: s.rehabRates, scrape: s.scrape, notify: { ntfy: s.notify.ntfy, webhook: s.notify.webhook, email: { enabled, to, when }, onlyWhenNew: s.notify.onlyWhenNew } },
  };
}
export { KEY };
