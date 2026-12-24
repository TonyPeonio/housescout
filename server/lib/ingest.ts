// Merges raw listings into properties and records what changed since last time.
import type { SaleType, Status } from '../../shared/types.ts';
import { PRICE_ORDER, sourceById } from '../sources/index.ts';
import { all, get, now, run } from './db.ts';
import { addrKey, type RawListing } from './normalize.ts';

export interface Change { propertyId: number; type: 'new' | 'price' | 'status' | 'relisted' | 'gone'; old: string | null; next: string | null }

const rank = (s: string | null) => { const i = PRICE_ORDER.indexOf(s ?? ''); return i < 0 ? 99 : i; };
const event = (id: number, type: string, old: unknown, next: unknown, source: string | null, at = now()) =>
  run('INSERT INTO events(property_id, at, type, old, new, source) VALUES (?,?,?,?,?,?)', id, at, type, old == null ? null : String(old), next == null ? null : String(next), source);

function findProperty(l: RawListing, key: string): number | null {
  const known = get<{ property_id: number }>('SELECT property_id FROM listings WHERE source = ? AND source_id = ?', l.source, l.sourceId);
  if (known) return known.property_id;
  const byAddr = get<{ id: number }>('SELECT id FROM properties WHERE addr_key = ?', key);
  if (byAddr) return byAddr.id;
  // Two sites can spell an address differently but share the MLS number.
  if (l.mlsId) {
    const m = get<{ id: number }>('SELECT p.id FROM listings x JOIN properties p ON p.id = x.property_id WHERE x.mls_id = ? AND p.zip = ? AND x.source <> ?', l.mlsId, l.zip, l.source);
    if (m) return m.id;
  }
  return null;
}

const FIELDS: [keyof RawListing, string][] = [
  ['county', 'county'], ['lat', 'lat'], ['lng', 'lng'], ['beds', 'beds'], ['baths', 'baths'], ['sqft', 'sqft'], ['lotAcres', 'lot_acres'], ['yearBuilt', 'year_built'],
  ['stories', 'stories'], ['garage', 'garage'], ['basement', 'basement'], ['hoaMonthly', 'hoa_monthly'], ['taxesAnnual', 'taxes_annual'], ['parcel', 'parcel'],
  ['listDate', 'list_date'], ['auctionDate', 'auction_date'], ['occupancy', 'occupancy'],
];

export function ingest(l: RawListing, scope: string | null): { id: number; changes: Change[] } {
  const at = now(), changes: Change[] = [];
  // A condo listed without its unit number could be any unit in the building, so it never merges by address alone.
  const base = addrKey(l, `${l.source}:${l.sourceId}`), key = l.type === 'condo' && base.includes('||') ? `${base}|${l.source}:${l.sourceId}` : base;
  let id = findProperty(l, key), fresh = false;
  if (id == null) {
    fresh = true;
    id = Number(run(`INSERT INTO properties(addr_key, address, unit, city, state, zip, type, units, sale_type, status, price, price_kind, price_source, orig_price, first_seen, last_seen)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, key, l.address, l.unit, l.city, l.state, l.zip, l.type ?? 'house', l.units ?? 1, l.saleType ?? 'standard', l.status ?? 'active', l.price, l.priceKind ?? 'list', l.source, l.origPrice ?? l.price, at, at).lastInsertRowid);
  }
  const p = get('SELECT * FROM properties WHERE id = ?', id)!;
  const prev = get('SELECT * FROM listings WHERE source = ? AND source_id = ?', l.source, l.sourceId);
  const status: Status = l.status ?? 'active', active = status !== 'off_market' && status !== 'sold';
  run(`INSERT INTO listings(property_id, source, source_id, url, price, price_kind, status, sale_type, agent, mls_id, first_seen, last_seen, scope, active)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(source, source_id) DO UPDATE SET url = excluded.url, price = excluded.price, price_kind = excluded.price_kind, status = excluded.status, sale_type = excluded.sale_type,
      agent = COALESCE(excluded.agent, agent), mls_id = COALESCE(excluded.mls_id, mls_id), last_seen = excluded.last_seen, scope = COALESCE(excluded.scope, scope), missed = 0, active = excluded.active`,
    id, l.source, l.sourceId, l.url, l.price, l.priceKind ?? 'list', status, l.saleType ?? 'standard', l.agent, l.mlsId, at, at, scope, active);

  // Fill gaps from any source; let a listing's own page, or a better-ranked source, overwrite.
  const trusted = rank(l.source) <= rank(p.price_source);
  const sets: string[] = ['last_seen = ?'], vals: any[] = [at];
  const set = (col: string, v: unknown) => { sets.push(`${col} = ?`); vals.push(v); };
  for (const [k, col] of FIELDS) {
    const v = l[k] as any;
    if (v == null || v === '') continue;
    // Some feeds count a half bath as a whole one, so 1.5 beats 2 whichever site said it.
    if (k === 'baths' && p.baths != null && Math.ceil(p.baths) === Math.ceil(v)) { if (v < p.baths) set(col, v); continue; }
    if (p[col] == null || (trusted && p[col] !== v)) set(col, v);
  }
  if (l.type && l.type !== 'other' && (p.type === 'other' || trusted) && l.type !== p.type) set('type', l.type);
  if (l.units && l.units !== p.units && ((l.detail && trusted) || l.units > p.units)) set('units', l.units);
  if (l.city && !p.city) set('city', l.city);
  if (l.dom != null && !l.listDate && !p.list_date) { set('dom_base', l.dom); set('dom_base_at', at); }
  if (l.description && l.description.length > 20 && ((l.detail && trusted) || !p.description)) set('description', l.description);
  if (l.photos?.length && l.photos.length >= (JSON.parse(p.photos) as string[]).length) set('photos', JSON.stringify(l.photos));
  if (l.features && Object.keys(l.features).length) set('features', JSON.stringify({ ...JSON.parse(p.features), ...l.features }));
  if (l.detail) set('detail_at', at);
  run(`UPDATE properties SET ${sets.join(', ')} WHERE id = ?`, ...vals, id);

  if (fresh) {
    if (active) changes.push({ propertyId: id, type: 'new', old: null, next: l.price == null ? null : String(l.price) });
    event(id, 'listed', null, l.price, l.source, l.listDate ? new Date(l.listDate + 'T12:00:00').toISOString() : at);
    if (l.origPrice && l.price && l.origPrice > l.price) run('UPDATE properties SET price_cuts = 1 WHERE id = ?', id);
  } else {
    if (l.origPrice && l.price && l.origPrice > l.price && l.origPrice > (p.orig_price ?? 0)) run('UPDATE properties SET orig_price = ?, price_cuts = MAX(price_cuts, 1) WHERE id = ?', l.origPrice, id);
    changes.push(...settle(id, l.source, prev?.price ?? null, prev?.price_kind ?? null));
  }
  return { id, changes };
}

/** Recomputes the headline price and status from whichever listings are still live, and logs any change. */
export function settle(id: number, source: string | null = null, prevListingPrice: number | null = null, prevKind: string | null = null): Change[] {
  const p = get('SELECT * FROM properties WHERE id = ?', id);
  if (!p) return [];
  const changes: Change[] = [];
  const rows = all('SELECT * FROM listings WHERE property_id = ?', id).sort((a, b) => rank(a.source) - rank(b.source));
  // Newer news wins: once the main feed drops a home, a slower feed that has not been re-read since does not keep it alive.
  const live = rows.filter((x) => x.active && !rows.some((y) => !y.active && rank(y.source) < rank(x.source) && y.last_seen > x.last_seen && sourceById.get(y.source)?.kind === sourceById.get(x.source)?.kind));
  const wasLive = p.status === 'active' || p.status === 'pending' || p.status === 'coming_soon';
  if (!live.length) {
    const sold = get('SELECT * FROM listings WHERE property_id = ? AND status = ? ORDER BY last_seen DESC', id, 'sold');
    const next: Status = sold ? 'sold' : p.status === 'not_listed' ? 'not_listed' : 'off_market';
    if (p.status !== next) {
      run('UPDATE properties SET status = ?, price = COALESCE(?, price) WHERE id = ?', next, sold?.price, id);
      event(id, 'status', p.status, next, source);
      if (wasLive) changes.push({ propertyId: id, type: 'gone', old: p.status, next });
    }
    return changes;
  }
  const lead = live.find((x) => x.price != null) ?? live[0];
  const special = live.map((x) => x.sale_type as SaleType).find((s) => s !== 'standard') ?? 'standard';
  const status: Status = live.some((x) => x.status === 'active') && !live.some((x) => x.status === 'pending' && rank(x.source) <= 1) ? 'active' : lead.status;
  if (p.status !== status) {
    event(id, 'status', p.status, status, lead.source);
    if (!wasLive) changes.push({ propertyId: id, type: 'relisted', old: p.status, next: status });
    else changes.push({ propertyId: id, type: 'status', old: p.status, next: status });
  }
  // Only a change from the same site counts as a price move. Two sites quoting different numbers does not.
  const sameSource = p.price_source === lead.source && p.price_kind === lead.price_kind;
  const before = sameSource ? p.price : lead.source === source && prevKind === lead.price_kind ? prevListingPrice : null;
  if (lead.price != null && before != null && before !== lead.price && lead.source === source) {
    const delta = lead.price - before;
    event(id, 'price', before, lead.price, lead.source);
    run('UPDATE properties SET last_price_change_at = ?, last_price_delta = ?, price_cuts = price_cuts + ? WHERE id = ?', now(), delta, delta < 0 && lead.price_kind === 'list' ? 1 : 0, id);
    changes.push({ propertyId: id, type: 'price', old: String(before), next: String(lead.price) });
  }
  run('UPDATE properties SET price = ?, price_kind = ?, price_source = ?, status = ?, sale_type = ?, orig_price = COALESCE(orig_price, ?) WHERE id = ?',
    lead.price, lead.price_kind, lead.source, status, special, lead.price, id);
  // A favorite typed in before any site was found selling it starts its history at the first price seen.
  run('UPDATE tracking SET favorite_price = ? WHERE property_id = ? AND favorite = 1 AND favorite_price IS NULL', lead.price, id);
  return changes;
}

/** After a complete sweep, anything that source used to show for that area and no longer does is on its way out. */
export function retire(source: string, scope: string, startedAt: string, skip: (row: any) => boolean = () => false): Change[] {
  const limit = 2; // two misses in a row guards against a hiccup
  const out: Change[] = [];
  for (const l of all('SELECT * FROM listings WHERE source = ? AND scope = ? AND active = 1 AND last_seen < ?', source, scope, startedAt)) {
    if (skip(l)) continue;
    const missed = l.missed + 1;
    run('UPDATE listings SET missed = ?, active = ? WHERE id = ?', missed, missed < limit, l.id);
    if (missed >= limit) out.push(...settle(l.property_id, source));
  }
  return out;
}

/** Listings no sweep has confirmed for a while, for instance because the area was removed from every search. */
export function retireStale(days: number): Change[] {
  const cut = new Date(Date.now() - days * 86_400_000).toISOString();
  const out: Change[] = [];
  for (const l of all("SELECT id, property_id, source FROM listings WHERE active = 1 AND source <> 'manual' AND last_seen < ?", cut)) {
    run('UPDATE listings SET active = 0 WHERE id = ?', l.id);
    out.push(...settle(l.property_id, l.source));
  }
  return out;
}
