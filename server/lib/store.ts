// Every property lives in memory as one tidy object, mirrored from SQLite, so filtering thousands of homes is instant.
import type { Property } from '../../shared/types.ts';
import { all, get } from './db.ts';

const DAY = 86_400_000;
const J = <T>(s: string | null | undefined, d: T): T => { if (!s) return d; try { return JSON.parse(s) as T; } catch { return d; } };
const map = new Map<number, Property>();
let version = 1;

const SQL = `SELECT p.*, t.favorite, t.favorited_at, t.favorite_price, t.target_price, t.stage, t.stage_at, t.rating, t.hidden, t.tags, t.seen_at, t.overrides, t.rehab_plan,
  (SELECT group_concat(DISTINCT l.source) FROM listings l WHERE l.property_id = p.id AND (l.active = 1 OR p.status IN ('off_market','sold'))) AS srcs
  FROM properties p LEFT JOIN tracking t ON t.property_id = p.id`;

function toProperty(r: any): Property {
  const cut = r.orig_price && r.price && r.orig_price > r.price ? ((r.orig_price - r.price) / r.orig_price) * 100 : 0;
  return {
    id: r.id, address: r.address, unit: r.unit, city: r.city, state: r.state, zip: r.zip, county: r.county, lat: r.lat, lng: r.lng,
    type: r.type, units: r.units, beds: r.beds, baths: r.baths, sqft: r.sqft, lotAcres: r.lot_acres, yearBuilt: r.year_built, stories: r.stories, garage: r.garage, basement: r.basement,
    hoaMonthly: r.hoa_monthly, taxesAnnual: r.taxes_annual, parcel: r.parcel, saleType: r.sale_type, status: r.status, price: r.price, priceKind: r.price_kind, origPrice: r.orig_price,
    listDate: r.list_date, dom: domOf(r), auctionDate: r.auction_date, occupancy: r.occupancy, description: r.description, remarks: J(r.remarks, null), photos: J(r.photos, []), features: J(r.features, {}),
    firstSeen: r.first_seen, lastSeen: r.last_seen, detailAt: r.detail_at, priceCuts: r.price_cuts, priceCutPct: cut, lastPriceChangeAt: r.last_price_change_at, lastPriceDelta: r.last_price_delta,
    grade: r.grade, conditionScore: r.condition_score, signals: J(r.signals, []), statedRent: r.stated_rent, metrics: J(r.metrics, null), sources: r.srcs ? r.srcs.split(',') : [],
    favorite: !!r.favorite, favoritedAt: r.favorited_at, favoritePrice: r.favorite_price, targetPrice: r.target_price, stage: r.stage, stageAt: r.stage_at, rating: r.rating, hidden: !!r.hidden,
    tags: J(r.tags, []), seenAt: r.seen_at, overrides: J(r.overrides, {}), rehabPlan: J(r.rehab_plan, null), flood: J(r.flood, null),
  };
}
function domOf(r: any): number | null {
  if (r.list_date) return Math.max(0, Math.floor((Date.now() - +new Date(r.list_date + 'T00:00:00')) / DAY));
  if (r.dom_base != null) return r.dom_base + Math.max(0, Math.floor((Date.now() - +new Date(r.dom_base_at)) / DAY));
  return null;
}

export function loadStore() { map.clear(); for (const r of all(SQL)) map.set(r.id, toProperty(r)); version++; }
export function refresh(ids: Iterable<number>) {
  for (const id of ids) { const r = get(`${SQL} WHERE p.id = ?`, id); if (r) map.set(id, toProperty(r)); else map.delete(id); }
  version++;
}
export const props = () => map;
export const prop = (id: number) => map.get(id);
export const storeVersion = () => version;
