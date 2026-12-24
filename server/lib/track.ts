// Favorites, pipeline, manual facts, and optional RentCast lookups.
import type { Property } from '../../shared/types.ts';
import { addrKey, parseAddressInput, splitUnit, tidyCase } from './normalize.ts';
import { analyze } from './analyze.ts';
import { emit } from './bus.ts';
import { all, get, now, run } from './db.ts';
import { fold, geocode, zipByCode, zips } from './geo.ts';
import { fetchJson } from './http.ts';
import { ingest, settle } from './ingest.ts';
import { startRun } from './runner.ts';
import { settings } from './settings.ts';
import { prop, refresh } from './store.ts';

export function track(id: number, patch: Partial<Pick<Property, 'favorite' | 'stage' | 'rating' | 'hidden' | 'tags' | 'targetPrice' | 'overrides' | 'rehabPlan'>> & { seen?: boolean }) {
  run('INSERT OR IGNORE INTO tracking(property_id) VALUES (?)', id);
  const p = prop(id), at = now();
  if (patch.favorite !== undefined) run('UPDATE tracking SET favorite = ?, favorited_at = ?, favorite_price = ? WHERE property_id = ?', patch.favorite, patch.favorite ? p?.favoritedAt ?? at : null, patch.favorite ? p?.favoritePrice ?? p?.price : null, id);
  if (patch.stage !== undefined && patch.stage !== p?.stage) run('UPDATE tracking SET stage = ?, stage_at = ? WHERE property_id = ?', patch.stage, patch.stage ? at : null, id);
  if (patch.rating !== undefined) run('UPDATE tracking SET rating = ? WHERE property_id = ?', patch.rating, id);
  if (patch.hidden !== undefined) run('UPDATE tracking SET hidden = ? WHERE property_id = ?', patch.hidden, id);
  if (patch.tags !== undefined) run('UPDATE tracking SET tags = ? WHERE property_id = ?', JSON.stringify(patch.tags), id);
  if (patch.targetPrice !== undefined) run('UPDATE tracking SET target_price = ? WHERE property_id = ?', patch.targetPrice, id);
  if (patch.overrides !== undefined) run('UPDATE tracking SET overrides = ? WHERE property_id = ?', JSON.stringify(patch.overrides), id);
  if (patch.rehabPlan !== undefined) run('UPDATE tracking SET rehab_plan = ? WHERE property_id = ?', patch.rehabPlan ? JSON.stringify(patch.rehabPlan) : null, id);
  if (patch.seen) run('UPDATE tracking SET seen_at = COALESCE(seen_at, ?) WHERE property_id = ?', at, id);
  refresh([id]);
}

export class UserError extends Error {}

/** Finds a home on file even when one side knows the ZIP and the other only the city. */
export function findHome(h: { address: string; unit: string | null; city: string; state: string; zip: string }): number | null {
  const key = addrKey(h), exact = get<{ id: number }>('SELECT id FROM properties WHERE addr_key = ?', key);
  if (exact) return exact.id;
  const start = key.slice(0, key.lastIndexOf('|') + 1);
  if (!/^\d/.test(start)) return null;
  const near = all('SELECT id, zip, city FROM properties WHERE state = ? AND substr(addr_key, 1, ?) = ?', h.state, start.length, start).filter((p) => (h.zip && p.zip === h.zip) || (h.city && fold(p.city) === fold(h.city)));
  return near.length === 1 ? near[0].id : null;
}

/** Adds a home by typed address or pasted link. Finds it on file, or creates it and checks its ZIP in the background. */
export async function addFavorite(input: string, targetPrice?: number | null): Promise<{ id: number; found: boolean; lookingUp: boolean }> {
  const parsed = parseAddressInput(input);
  if (!parsed) throw new UserError(/^https?:/i.test(input.trim()) ? 'That link has no street address in it. Type the address instead.' : 'Enter a street address with city and state, for example 123 Main St, Akron, OH');
  const g = await geocode(parsed.oneLine.replace(/\s(?:unit|apt|#)\s*[a-z0-9-]+/i, '')).catch(() => null);
  const typed = splitUnit(parsed.street);
  let street = g?.address ?? typed.street, city = g?.city ?? parsed.city;
  const zip = g?.zip || parsed.zip, state = g?.state || parsed.state || zipByCode.get(zip)?.state || '';
  if (!g && !city) {
    // Links such as "2213-Wyandotte-Ave-Lakewood-OH-44107" run the street and city together.
    const names = [...new Set(zips.filter((z) => z.state === state && (!zip || z.zip.slice(0, 3) === zip.slice(0, 3))).map((z) => z.city).filter(Boolean))].sort((a, b) => b.length - a.length);
    const hit = names.find((n) => fold(street).endsWith(' ' + fold(n)));
    if (hit) { city = hit; street = street.slice(0, street.length - hit.length).trim(); }
  }
  if (!state || (!zip && !city)) throw new UserError('Add the city and state so the right house can be found');
  const key = addrKey({ address: street, unit: typed.unit, zip, city, state });
  let id = get<{ id: number }>('SELECT id FROM properties WHERE addr_key = ?', key)?.id ?? null;
  const known = id != null && prop(id)?.status !== 'not_listed' && prop(id)?.status !== 'off_market';
  if (id == null) {
    const at = now(), z = zipByCode.get(zip);
    id = Number(run('INSERT INTO properties(addr_key, address, unit, city, state, zip, county, lat, lng, status, first_seen, last_seen, price_kind) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)', key, tidyCase(street), typed.unit, tidyCase(city), state, zip, z?.county, g?.lat ?? z?.lat, g?.lng ?? z?.lng, 'not_listed', at, at, 'none').lastInsertRowid);
    refresh([id]);
  }
  track(id, { favorite: true, ...(targetPrice ? { targetPrice } : {}) });
  if (!known) {
    await analyze([id]);
    if (zip) void startRun({ trigger: 'favorite', spec: { kind: 'zip', zip, state }, label: `Looking up ${tidyCase(street)}` });
  }
  emit('data', { reason: 'favorite' });
  return { id, found: known, lookingUp: !known && !!zip };
}

const FACTS: Record<string, string> = { type: 'type', units: 'units', beds: 'beds', baths: 'baths', sqft: 'sqft', lotAcres: 'lot_acres', yearBuilt: 'year_built', stories: 'stories', garage: 'garage', taxesAnnual: 'taxes_annual', hoaMonthly: 'hoa_monthly', description: 'description' };
export async function setFacts(id: number, facts: Record<string, any>) {
  for (const [k, col] of Object.entries(FACTS)) if (k in facts) run(`UPDATE properties SET ${col} = ? WHERE id = ?`, facts[k] === '' ? null : facts[k], id);
  if (facts.price > 0) {
    const p = get('SELECT * FROM properties WHERE id = ?', id)!;
    ingest({ source: 'manual', sourceId: String(id), url: '', address: p.address, unit: p.unit, city: p.city, state: p.state, zip: p.zip, price: Number(facts.price), status: 'active' }, null);
    settle(id, 'manual');
  }
  refresh([id]);
  await analyze([id]);
}

// ------------------------------------------------------------------ RentCast (optional, needs your own key)
const RC = 'https://api.rentcast.io/v1';
const rcType: Record<string, string> = { house: 'Single Family', condo: 'Condo', townhouse: 'Townhouse', multi: 'Multi-Family', manufactured: 'Manufactured', land: 'Land' };

export async function rentcast(id: number, what: 'sold' | 'rent'): Promise<{ added?: number; rent?: number }> {
  const key = settings().rentcastKey, p = prop(id);
  if (!key) throw new UserError('Add a RentCast key in Settings first');
  if (!p?.lat || !p.lng) throw new UserError('This property has no map position yet');
  const q = new URLSearchParams();
  const call = (path: string) => fetchJson(`${RC}${path}?${q}`, { api: true, headers: { 'X-Api-Key': key } }).catch((e: Error) => { throw new UserError(/401|403/.test(e.message) ? 'RentCast rejected the key or the monthly limit is used up' : `RentCast: ${e.message}`); });
  if (what === 'rent') {
    q.set('address', `${p.address}, ${p.city}, ${p.state} ${p.zip}`);
    if (rcType[p.type]) q.set('propertyType', rcType[p.type]);
    if (p.beds) q.set('bedrooms', String(p.beds));
    if (p.baths) q.set('bathrooms', String(p.baths));
    if (p.sqft) q.set('squareFootage', String(p.sqft));
    const rent = Math.round((await call('/avm/rent/long-term')).rent);
    if (!rent) throw new UserError('RentCast has no rent estimate for this address');
    track(id, { overrides: { ...p.overrides, rent } });
    await analyze([id]);
    return { rent };
  }
  q.set('latitude', String(p.lat)); q.set('longitude', String(p.lng)); q.set('radius', String(settings().assumptions.compRadiusMiles)); q.set('saleDateRange', '*:270'); q.set('limit', '200');
  if (rcType[p.type]) q.set('propertyType', rcType[p.type]);
  let added = 0;
  for (const s of (await call('/properties')) as any[]) {
    if (!s.lastSalePrice || !s.lastSaleDate || s.lastSalePrice < 15000) continue;
    added += Number(run('INSERT OR IGNORE INTO comps(property_id, address, city, state, zip, lat, lng, price, sqft, beds, baths, year_built, type, sold_date, source) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
      null, s.addressLine1 ?? s.formattedAddress, s.city, s.state, s.zipCode, s.latitude, s.longitude, s.lastSalePrice, s.squareFootage, s.bedrooms, s.bathrooms, s.yearBuilt, Object.entries(rcType).find(([, v]) => v === s.propertyType)?.[0] ?? null, s.lastSaleDate.slice(0, 10), 'rentcast').changes);
  }
  await analyze();
  return { added };
}

/** FEMA flood zone for one point, looked up once and kept. */
export async function floodZone(p: Property) {
  if (p.flood || p.lat == null || p.lng == null) return p.flood;
  const j = await fetchJson(`https://hazards.fema.gov/arcgis/rest/services/public/NFHL/MapServer/28/query?geometry=${p.lng},${p.lat}&geometryType=esriGeometryPoint&inSR=4326&spatialRel=esriSpatialRelIntersects&outFields=FLD_ZONE,ZONE_SUBTY,SFHA_TF&returnGeometry=false&f=json`, { api: true, gapMs: 200, timeoutMs: 20000 });
  if (j.error) throw new Error('FEMA map service is busy');
  const a = j.features?.[0]?.attributes;
  const flood = a ? { zone: a.FLD_ZONE, subtype: a.ZONE_SUBTY ?? '', high: a.SFHA_TF === 'T' } : { zone: 'Unmapped', subtype: '', high: false };
  run('UPDATE properties SET flood = ? WHERE id = ?', JSON.stringify(flood), p.id);
  refresh([p.id]);
  return flood;
}

export const notesFor = (id: number) => all('SELECT id, at, kind, body, amount FROM notes WHERE property_id = ? ORDER BY at DESC', id);
