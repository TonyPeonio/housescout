// Turns nine sites' worth of formats into one shape, and one address key so the same house is never listed twice.
import type { PriceKind, PropType, SaleType, Status } from '../../shared/types.ts';

export interface RawListing {
  source: string; sourceId: string; url: string;
  address: string; unit?: string | null; city: string; state: string; zip: string; county?: string | null;
  lat?: number | null; lng?: number | null;
  type?: PropType; units?: number; beds?: number | null; baths?: number | null; sqft?: number | null; lotAcres?: number | null;
  yearBuilt?: number | null; stories?: number | null; garage?: number | null; basement?: string | null;
  hoaMonthly?: number | null; taxesAnnual?: number | null; parcel?: string | null;
  price: number | null; priceKind?: PriceKind; origPrice?: number | null; status?: Status; saleType?: SaleType;
  listDate?: string | null; dom?: number | null; auctionDate?: string | null; occupancy?: 'vacant' | 'occupied' | null;
  description?: string | null; photos?: string[]; features?: Record<string, string>;
  mlsId?: string | null; agent?: string | null;
  /** True when this came from the listing's own page rather than a results page. */
  detail?: boolean;
}

export const num = (v: unknown): number | null => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v !== 'string') return null;
  const m = v.replace(/,/g, '').match(/-?\d+(\.\d+)?/);
  return m ? Number(m[0]) : null;
};
/** Zero means "not provided" on every one of these sites. */
export const pos = (v: unknown): number | null => { const n = num(v); return n && n > 0 ? n : null; };
export const text = (s: string | null | undefined) => (s ?? '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();

const SUFFIX: Record<string, string> = {
  AVENUE: 'AVE', AV: 'AVE', STREET: 'ST', ROAD: 'RD', DRIVE: 'DR', LANE: 'LN', COURT: 'CT', CIRCLE: 'CIR', BOULEVARD: 'BLVD', PLACE: 'PL', TERRACE: 'TER', TERR: 'TER',
  PARKWAY: 'PKWY', PKY: 'PKWY', HIGHWAY: 'HWY', SQUARE: 'SQ', TRAIL: 'TRL', ALLEY: 'ALY', CROSSING: 'XING', EXTENSION: 'EXT', HEIGHTS: 'HTS', POINT: 'PT', RIDGE: 'RDG',
  TURNPIKE: 'TPKE', COVE: 'CV', RUN: 'RUN', LOOP: 'LOOP', WAY: 'WAY', PIKE: 'PIKE', GROVE: 'GRV', HOLLOW: 'HOLW', LANDING: 'LNDG', MANOR: 'MNR', MEADOWS: 'MDWS', VIEW: 'VW',
  NORTH: 'N', SOUTH: 'S', EAST: 'E', WEST: 'W', NORTHEAST: 'NE', NORTHWEST: 'NW', SOUTHEAST: 'SE', SOUTHWEST: 'SW', SAINT: 'ST', MOUNT: 'MT', FORT: 'FT',
  FIRST: '1ST', SECOND: '2ND', THIRD: '3RD', FOURTH: '4TH', FIFTH: '5TH', SIXTH: '6TH', SEVENTH: '7TH', EIGHTH: '8TH', NINTH: '9TH', TENTH: '10TH', COUNTY: 'CO',
};

export function splitUnit(address: string): { street: string; unit: string | null } {
  let s = address.replace(/\s+/g, ' ').replace(/[.,]+$/, '').trim();
  const m = s.match(/^(.*?\S)[\s,]+(?:unit|apt|apartment|ste|suite|condo|no\.?|#)\s*#?\s*([a-z0-9-]+)$/i) ?? s.match(/^(.*?\S)\s*#\s*([a-z0-9-]+)$/i);
  if (m && /\d/.test(m[1])) return { street: m[1].replace(/,$/, '').trim(), unit: m[2].toUpperCase() };
  // "12520 Edgewater Drive 309": a number after the street type is a unit, unless the type is a numbered road.
  const n = s.match(/^(\d\S*\s+(?:.*\S\s+)?)(ave|avenue|st|street|rd|road|dr|drive|ln|lane|ct|court|cir|circle|blvd|boulevard|pl|place|ter|terrace|pkwy|parkway|way|sq|square|trl|trail)\.?\s+(\d{1,5}[a-z]?|[a-z]-?\d{1,4})$/i);
  if (n && !/\b(county|state|township|twp|private|ranch|farm|us)\s*$/i.test(n[1]) && n[1].trim().includes(' ')) return { street: (n[1] + n[2]).trim(), unit: n[3].toUpperCase() };
  return { street: s, unit: null };
}

export function streetKey(street: string): string {
  return street.toUpperCase().replace(/[.,'’]/g, '').replace(/[^A-Z0-9/-]+/g, ' ').trim().split(' ').map((w) => SUFFIX[w] ?? w).join(' ');
}

export function addrKey(l: { address: string; unit?: string | null; zip: string; city?: string; state?: string }, fallback?: string): string {
  const { street, unit } = splitUnit(l.address);
  const u = (l.unit ?? unit ?? '').toString().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!/^\d/.test(street) || !(l.zip || l.city)) return fallback ?? `${streetKey(street)}|${l.city ?? ''}|${l.zip}`.toUpperCase();
  return `${streetKey(street)}|${u}|${l.zip || (l.city + ' ' + l.state).toUpperCase()}`;
}

export function tidyCase(s: string): string {
  if (!s || (s !== s.toUpperCase() && s !== s.toLowerCase())) return s.replace(/\s+/g, ' ').trim();
  return s.toLowerCase().replace(/\s+/g, ' ').trim().replace(/(^|[\s\-/])([a-z])/g, (_, a, b) => a + b.toUpperCase())
    .replace(/\b(Ne|Nw|Se|Sw|Us|Sr|Cr|Po)\b/g, (x) => x.toUpperCase()).replace(/\bMc([a-z])/g, (_, c) => 'Mc' + c.toUpperCase());
}

export function propType(s: string | null | undefined): PropType {
  const t = (s ?? '').toLowerCase();
  if (/multi|duplex|triplex|quad|fourplex|apartment|\bmfr\b|2-4|income/.test(t)) return 'multi';
  if (/town|row ?h/.test(t)) return 'townhouse';
  if (/condo|co-?op/.test(t)) return 'condo';
  if (/manufact|mobile|\bmfd\b/.test(t)) return 'manufactured';
  if (/land|lot|vacant|farm|acreage/.test(t)) return 'land';
  if (/single|house|\bsfr\b|detached|residen|ranch|colonial/.test(t)) return 'house';
  return t ? 'other' : 'house';
}

export function unitsFrom(type: PropType, textBlob: string): number {
  if (type !== 'multi') return 1;
  const t = textBlob.toLowerCase();
  if (/four-?plex|quad-?plex|\bquad\b|4[- ]?(unit|family|plex)|four (unit|family)/.test(t)) return 4;
  if (/tri-?plex|3[- ]?(unit|family|plex)|three[- ](unit|family)/.test(t)) return 3;
  const m = t.match(/\b(\d{1,2})[- ]?(units?|family)\b/);
  if (m && +m[1] > 1 && +m[1] <= 60) return +m[1];
  return 2;
}

export function statusFrom(s: string | null | undefined): Status {
  const t = (s ?? '').toLowerCase().replace(/[_\s-]/g, '');
  if (/sold|closed/.test(t)) return 'sold';
  if (/pending|undercontract|contingent|activewith/.test(t)) return 'pending';
  if (/comingsoon|premarket|preauction/.test(t)) return 'coming_soon';
  if (/cancel|expired|withdrawn|offmarket/.test(t)) return 'off_market';
  return 'active';
}

export interface ParsedAddress { oneLine: string; street: string; city: string; state: string; zip: string; sourceUrl: string | null }

/**
 * Accepts a typed address or a pasted listing link. Links from Zillow, Redfin, Realtor.com, Trulia and the like carry the address
 * in the URL itself, so nothing is requested from those sites.
 */
export function parseAddressInput(input: string): ParsedAddress | null {
  const s = input.trim();
  const url = s.match(/^https?:\/\/\S+$/i) ? s : null;
  let line = s;
  if (url) {
    let parts: string[];
    try { parts = decodeURIComponent(new URL(url).pathname).split('/').filter(Boolean); } catch { return null; }
    const redfin = url.match(/redfin\.com\/([A-Z]{2})\/([^/]+)\/([^/]+?)-(\d{5})(?:\/unit-([^/]+))?/i);
    const realtor = parts.find((p) => /_[A-Z]{2}_\d{5}/i.test(p));
    if (redfin) line = `${redfin[3].replace(/-/g, ' ')}${redfin[5] ? ' Unit ' + redfin[5] : ''}, ${redfin[2].replace(/-/g, ' ')}, ${redfin[1]} ${redfin[4]}`;
    else if (realtor) { const [st, city, state, zip] = realtor.split('_'); line = `${st.replace(/-/g, ' ')}, ${city.replace(/-/g, ' ')}, ${state} ${zip}`; }
    else if (parts.length >= 3 && /^[a-z]{2}$/i.test(parts[0]) && /^\d/.test(parts[2])) line = `${parts[2].replace(/-/g, ' ')}, ${parts[1].replace(/-/g, ' ')}, ${parts[0]}`;
    else {
      const p = parts.find((x) => /^\d+[a-z]?-.+-[a-z]{2}-\d{5}/i.test(x)) ?? parts.find((x) => /^\d+[a-z]?-.+-[a-z]{2}(-|$)/i.test(x));
      if (!p) return null;
      line = p.replace(/_.*$/, '').replace(/(-[a-z]{2}-\d{5}).*$/i, '$1').replace(/-/g, ' ');
    }
  }
  line = line.replace(/\s+/g, ' ').replace(/,?\s*(usa|united states)$/i, '').trim();
  const m = line.match(/^(.+?)[,\s]+([A-Za-z]{2})\.?[,\s]*(\d{5})?(?:-\d{4})?$/);
  if (!m || !/^\d/.test(line)) return /^\d+\s+\S+/.test(line) ? { oneLine: line, street: line, city: '', state: '', zip: '', sourceUrl: url } : null;
  const parts = m[1].split(',').map((x) => x.trim()).filter(Boolean);
  const city = parts.length > 1 ? parts.pop()! : '';
  return { oneLine: line, street: parts.join(' '), city, state: m[2].toUpperCase(), zip: m[3] ?? '', sourceUrl: url };
}
