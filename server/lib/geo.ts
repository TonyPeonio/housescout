// Offline place lookup plus on-demand boundaries from the Census Bureau.
import fs from 'node:fs';
import zlib from 'node:zlib';
import type { LocationSpec } from '../../shared/types.ts';
import { all, now, run } from './db.ts';
import { fetchJson } from './http.ts';

export interface Place { name: string; state: string; geoid: string; lat: number; lng: number; area: number }
export interface Zip { zip: string; lat: number; lng: number; area: number; state: string; city: string; county: string; rank: number }
export interface ClArea { host: string; name: string; state: string; lat: number; lng: number }

const raw = JSON.parse(zlib.gunzipSync(fs.readFileSync(new URL('../../assets/geo.json.gz', import.meta.url))).toString());
const toPlace = (r: any[]): Place => ({ name: r[0], state: r[1], geoid: r[2], lat: r[3], lng: r[4], area: r[5] });
export const places: Place[] = raw.places.map(toPlace);
// The Census's formal names for cities everyone calls something shorter.
for (const [formal, state, name] of [['Boise City', 'ID', 'Boise'], ['Urban Honolulu', 'HI', 'Honolulu'], ['Macon-Bibb County', 'GA', 'Macon'], ['Barnstable Town', 'MA', 'Barnstable']]) { const p = places.find((x) => x.name === formal && x.state === state); if (p) p.name = name; }
export const counties: Place[] = raw.counties.map(toPlace);
export const zips: Zip[] = raw.zips.map((r: any[]) => ({ zip: r[0], lat: r[1], lng: r[2], area: r[3], state: r[4], city: r[5], county: r[6], rank: r[7] }));
export const clAreas: ClArea[] = raw.craigslist.map((r: any[]) => ({ host: r[0], name: r[1], state: r[2], lat: r[3], lng: r[4] }));
export const zipByCode = new Map(zips.map((z) => [z.zip, z]));

export const STATES: Record<string, string> = {
  AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California', CO: 'Colorado', CT: 'Connecticut', DE: 'Delaware', DC: 'District of Columbia',
  FL: 'Florida', GA: 'Georgia', HI: 'Hawaii', ID: 'Idaho', IL: 'Illinois', IN: 'Indiana', IA: 'Iowa', KS: 'Kansas', KY: 'Kentucky', LA: 'Louisiana', ME: 'Maine',
  MD: 'Maryland', MA: 'Massachusetts', MI: 'Michigan', MN: 'Minnesota', MS: 'Mississippi', MO: 'Missouri', MT: 'Montana', NE: 'Nebraska', NV: 'Nevada',
  NH: 'New Hampshire', NJ: 'New Jersey', NM: 'New Mexico', NY: 'New York', NC: 'North Carolina', ND: 'North Dakota', OH: 'Ohio', OK: 'Oklahoma', OR: 'Oregon',
  PA: 'Pennsylvania', RI: 'Rhode Island', SC: 'South Carolina', SD: 'South Dakota', TN: 'Tennessee', TX: 'Texas', UT: 'Utah', VT: 'Vermont', VA: 'Virginia',
  WA: 'Washington', WV: 'West Virginia', WI: 'Wisconsin', WY: 'Wyoming', PR: 'Puerto Rico',
};
const stateCode = (s: string) => {
  const u = s.trim().toUpperCase();
  if (STATES[u]) return u;
  return Object.entries(STATES).find(([, n]) => n.toUpperCase() === u)?.[0];
};
export const fold = (s: string) => s.toLowerCase().replace(/\bst\.?\s/g, 'saint ').replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim();
export const slug = (s: string) => s.toLowerCase().replace(/['’.]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const stripCounty = (s: string) => s.replace(/ (county|parish|borough|census area|municipality|planning region)$/i, '');

export function miles(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const R = 3958.8, rad = Math.PI / 180;
  const h = Math.sin(((bLat - aLat) * rad) / 2) ** 2 + Math.cos(aLat * rad) * Math.cos(bLat * rad) * Math.sin(((bLng - aLng) * rad) / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

export const locationKey = (s: LocationSpec): string => {
  switch (s.kind) {
    case 'zip': return `zip:${s.zip}`;
    case 'state': return `state:${s.state}`;
    case 'city': return `city:${s.state}:${fold(s.name)}`;
    case 'county': return `county:${s.state}:${fold(stripCounty(s.name))}`;
    case 'radius': return `radius:${s.lat.toFixed(3)},${s.lng.toFixed(3)}:${s.miles}`;
    case 'polygon': return `poly:${s.points.map((p) => p.map((n) => n.toFixed(3)).join(',')).join(';')}`;
  }
};
export const locationLabel = (s: LocationSpec): string => {
  switch (s.kind) {
    case 'zip': return s.zip;
    case 'state': return STATES[s.state] ?? s.state;
    case 'city': return `${s.name}, ${s.state}`;
    case 'county': return `${s.name}, ${s.state}`;
    case 'radius': return s.label || `${s.miles} mi circle`;
    case 'polygon': return s.label || 'Drawn area';
  }
};

export const findPlace = (name: string, state: string) =>
  places.filter((p) => p.state === state && fold(p.name) === fold(name)).sort((a, b) => b.area - a.area)[0];
export const findCounty = (name: string, state: string) =>
  counties.find((c) => c.state === state && fold(stripCounty(c.name)) === fold(stripCounty(name)));

export interface Suggestion { label: string; sub: string; spec: LocationSpec; lat: number; lng: number }

export function suggest(q: string, limit = 10): Suggestion[] {
  const t = q.trim();
  if (t.length < 2) return [];
  if (/^\d{3,5}$/.test(t)) {
    return zips.filter((z) => z.zip.startsWith(t)).sort((a, b) => (a.rank || 1e9) - (b.rank || 1e9)).slice(0, limit)
      .map((z) => ({ label: z.zip, sub: [z.city, z.state].filter(Boolean).join(', '), spec: { kind: 'zip', zip: z.zip, state: z.state }, lat: z.lat, lng: z.lng }));
  }
  const [head, tail] = t.split(',').map((s) => s.trim());
  let name = fold(head), st = tail ? stateCode(tail) : undefined;
  if (!tail) { const m = head.match(/^(.+)\s([a-z]{2})$/i); if (m && stateCode(m[2])) { name = fold(m[1]); st = stateCode(m[2]); } }
  const partial = tail && !st ? tail.toUpperCase() : '';
  const ok = (p: Place) => (!st || p.state === st) && (!partial || p.state.startsWith(partial) || (STATES[p.state] ?? '').toUpperCase().startsWith(partial));
  const out: (Suggestion & { rank: number })[] = [];
  for (const [code, full] of Object.entries(STATES)) {
    if (!tail && fold(full).startsWith(fold(head))) {
      const zs = zips.filter((z) => z.state === code);
      if (zs.length) out.push({ label: full, sub: 'Whole state (foreclosures, auctions, by-owner)', spec: { kind: 'state', state: code }, lat: avg(zs.map((z) => z.lat)), lng: avg(zs.map((z) => z.lng)), rank: fold(full) === fold(head) ? -1 : 5 });
    }
  }
  for (const p of places) {
    const f = fold(p.name);
    if (!f.startsWith(name) || !ok(p)) continue;
    out.push({ label: `${p.name}, ${p.state}`, sub: 'City or town', spec: { kind: 'city', name: p.name, state: p.state }, lat: p.lat, lng: p.lng, rank: (f === name || f === `${name} city` ? 0 : 6) + sizeRank(p) / 10000 });
  }
  for (const c of counties) {
    if (!fold(c.name).startsWith(name) || !ok(c)) continue;
    out.push({ label: `${c.name}, ${c.state}`, sub: 'County', spec: { kind: 'county', name: c.name, state: c.state }, lat: c.lat, lng: c.lng, rank: /count|parish/i.test(head) ? 0 : 4 });
  }
  return out.sort((a, b) => a.rank - b.rank || a.label.localeCompare(b.label)).slice(0, limit).map(({ rank: _r, ...s }) => s);
}
const avg = (a: number[]) => a.reduce((s, x) => s + x, 0) / a.length;
let ranks: Map<string, number> | null = null;
/** Lower is bigger. Zillow ranks ZIP codes by size; a town takes its best one. */
function sizeRank(p: Place): number {
  if (!ranks) {
    ranks = new Map();
    for (const z of zips) if (z.rank) { const k = z.state + fold(z.city); ranks.set(k, Math.min(ranks.get(k) ?? 1e9, z.rank)); }
  }
  return ranks.get(p.state + fold(p.name)) ?? 40000;
}

// ------------------------------------------------------------------ boundaries
type Ring = [number, number][]; // lng, lat
const shapes = new Map<string, Ring[]>(all<{ key: string; geojson: string }>('SELECT key, geojson FROM shapes').map((r) => [r.key, JSON.parse(r.geojson)]));
const TIGER = 'https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb';

export async function boundary(s: LocationSpec): Promise<Ring[] | null> {
  if (s.kind === 'polygon') return [s.points.map(([lat, lng]) => [lng, lat])];
  if (s.kind === 'radius') {
    return [Array.from({ length: 65 }, (_, i) => {
      const a = (i / 64) * 2 * Math.PI;
      return [s.lng + ((s.miles / 69.17) * Math.sin(a)) / Math.cos((s.lat * Math.PI) / 180), s.lat + (s.miles / 69.05) * Math.cos(a)];
    })];
  }
  const key = locationKey(s);
  const hit = shapes.get(key);
  if (hit) return hit;
  const tries: string[] = [];
  const params = '&outFields=GEOID&returnGeometry=true&outSR=4326&geometryPrecision=5&maxAllowableOffset=0.0006&f=json';
  if (s.kind === 'zip') tries.push(`${TIGER}/PUMA_TAD_TAZ_UGA_ZCTA/MapServer/1/query?where=GEOID%3D%27${s.zip}%27${params}`);
  if (s.kind === 'county') { const c = findCounty(s.name, s.state); if (c) tries.push(`${TIGER}/State_County/MapServer/1/query?where=GEOID%3D%27${c.geoid}%27${params}`); }
  if (s.kind === 'state') { const any = counties.find((c) => c.state === s.state); if (any) tries.push(`${TIGER}/State_County/MapServer/0/query?where=GEOID%3D%27${any.geoid.slice(0, 2)}%27${params.replace('0.0006', '0.01')}`); }
  if (s.kind === 'city') {
    const p = findPlace(s.name, s.state);
    if (p) for (const layer of [4, 5, 3]) tries.push(`${TIGER}/Places_CouSub_ConCity_SubMCD/MapServer/${layer}/query?where=GEOID%3D%27${p.geoid}%27${params}`);
  }
  for (const url of tries) {
    try {
      const j = await fetchJson(url, { api: true, gapMs: 150, timeoutMs: 20000 });
      const rings: Ring[] = j.features?.[0]?.geometry?.rings;
      if (rings?.length) {
        shapes.set(key, rings);
        run('INSERT OR REPLACE INTO shapes(key, geojson, at) VALUES (?,?,?)', key, JSON.stringify(rings), now());
        return rings;
      }
    } catch { /* matching falls back to city, county and ZIP names */ }
  }
  return null;
}

export function inRings(lat: number, lng: number, rings: Ring[]): boolean {
  let inside = false;
  for (const r of rings) {
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      const [xi, yi] = r[i], [xj, yj] = r[j];
      if (yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
    }
  }
  return inside;
}

export interface Locatable { lat: number | null; lng: number | null; zip: string; city: string; state: string; county: string | null }

export function inLocation(p: Locatable, s: LocationSpec): boolean {
  switch (s.kind) {
    case 'state': return p.state === s.state;
    case 'zip': return p.zip === s.zip;
    case 'radius': return p.lat != null && p.lng != null && miles(p.lat, p.lng, s.lat, s.lng) <= s.miles;
    case 'polygon': return p.lat != null && p.lng != null && inRings(p.lat, p.lng, [s.points.map(([lat, lng]) => [lng, lat] as [number, number])]);
    case 'city': case 'county': {
      if (p.state !== s.state) return false;
      const rings = shapes.get(locationKey(s));
      if (rings && p.lat != null && p.lng != null) return inRings(p.lat, p.lng, rings);
      if (s.kind === 'city') return fold(p.city) === fold(s.name);
      const county = p.county || zipByCode.get(p.zip)?.county;
      return !!county && fold(stripCounty(county)) === fold(stripCounty(s.name));
    }
  }
}

/** ZIP codes that overlap a location, nearest or most central first. */
export function zipsFor(s: LocationSpec): Zip[] {
  const reach = (z: Zip) => Math.sqrt(Math.max(z.area, 0.3) / Math.PI);
  if (s.kind === 'zip') { const z = zipByCode.get(s.zip); return z ? [z] : [{ zip: s.zip, state: s.state, lat: 0, lng: 0, area: 1, city: '', county: '', rank: 0 }]; }
  if (s.kind === 'state') return zips.filter((z) => z.state === s.state);
  if (s.kind === 'radius') return zips.filter((z) => miles(z.lat, z.lng, s.lat, s.lng) <= s.miles + reach(z) * 0.9).sort((a, b) => miles(a.lat, a.lng, s.lat, s.lng) - miles(b.lat, b.lng, s.lat, s.lng));
  if (s.kind === 'polygon') return zipsTouching([s.points.map(([lat, lng]) => [lng, lat])]);
  const rings = shapes.get(locationKey(s));
  if (rings) { const t = zipsTouching(rings); if (t.length) return t; }
  if (s.kind === 'county') return zips.filter((z) => z.state === s.state && fold(z.county) === fold(stripCounty(s.name)));
  const named = zips.filter((z) => z.state === s.state && fold(z.city) === fold(s.name));
  if (named.length) return named;
  const p = findPlace(s.name, s.state);
  return p ? zips.filter((z) => miles(z.lat, z.lng, p.lat, p.lng) <= Math.sqrt(p.area / Math.PI) + reach(z) * 0.7) : [];
}
function zipsTouching(rings: Ring[]): Zip[] {
  let a = 90, b = -90, c = 180, d = -180;
  for (const r of rings) for (const [x, y] of r) { a = Math.min(a, y); b = Math.max(b, y); c = Math.min(c, x); d = Math.max(d, x); }
  return zips.filter((z) => {
    const r = Math.sqrt(Math.max(z.area, 0.3) / Math.PI), pad = r / 50;
    if (z.lat < a - pad || z.lat > b + pad || z.lng < c - pad || z.lng > d + pad) return false;
    if (inRings(z.lat, z.lng, rings)) return true;
    return rings.some((ring) => ring.some(([x, y]) => miles(z.lat, z.lng, y, x) < r * 0.75));
  });
}

export const statesFor = (s: LocationSpec): string[] =>
  'state' in s ? [s.state] : [...new Set(zipsFor(s).map((z) => z.state).filter(Boolean))];

export function centerOf(s: LocationSpec): { lat: number; lng: number; reach: number } | null {
  if (s.kind === 'radius') return { lat: s.lat, lng: s.lng, reach: s.miles };
  const zs = zipsFor(s);
  if (!zs.length || !zs[0].lat) return null;
  const lat = avg(zs.map((z) => z.lat)), lng = avg(zs.map((z) => z.lng));
  return { lat, lng, reach: Math.max(...zs.map((z) => miles(z.lat, z.lng, lat, lng))) };
}

export function nearestZip(lat: number, lng: number): Zip | null {
  let best: Zip | null = null, bd = 60;
  for (const z of zips) {
    if (Math.abs(z.lat - lat) > 0.8 || Math.abs(z.lng - lng) > 1) continue;
    const d = miles(lat, lng, z.lat, z.lng);
    if (d < bd) { bd = d; best = z; }
  }
  return best;
}

export function stateBounds(state: string): [number, number, number, number] | null {
  const zs = zips.filter((z) => z.state === state);
  if (!zs.length) return null;
  return [Math.min(...zs.map((z) => z.lat)) - 0.2, Math.min(...zs.map((z) => z.lng)) - 0.2, Math.max(...zs.map((z) => z.lat)) + 0.2, Math.max(...zs.map((z) => z.lng)) + 0.2];
}

export interface Geocoded { address: string; city: string; state: string; zip: string; lat: number; lng: number }

/** Free Census Bureau geocoder. Returns null when it does not recognise the address. */
export async function geocode(oneLine: string): Promise<Geocoded | null> {
  const j = await fetchJson(`https://geocoding.geo.census.gov/geocoder/locations/onelineaddress?address=${encodeURIComponent(oneLine)}&benchmark=Public_AR_Current&format=json`, { api: true, gapMs: 200, timeoutMs: 9000, retries: 0 });
  const m = j.result?.addressMatches?.[0];
  if (!m) return null;
  const [street] = String(m.matchedAddress).split(',');
  const a = m.addressComponents;
  return { address: street.trim(), city: a.city, state: a.state, zip: a.zip, lat: m.coordinates.y, lng: m.coordinates.x };
}
