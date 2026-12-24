// Full MLS coverage through two national brokerages whose public listing pages allow automated readers.
import * as cheerio from 'cheerio';
import { fetchText, HttpError } from '../lib/http.ts';
import { findCounty, locationKey, locationLabel, slug, STATES, zipsFor } from '../lib/geo.ts';
import { num, pos, propType, splitUnit, statusFrom, text, unitsFrom, type RawListing } from '../lib/normalize.ts';
import type { PropType } from '../../shared/types.ts';
import type { Source, SweepEnd } from './types.ts';

function nextData(html: string): any {
  const m = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
  if (!m) throw new Error('Listing page layout has changed');
  return JSON.parse(m[1]).props?.pageProps;
}

// ------------------------------------------------------------------ Coldwell Banker
const CB = 'https://www.coldwellbanker.com';
const CB_TYPES: Record<PropType, string[]> = { house: ['SFR'], townhouse: ['TOWNHOUSE'], condo: ['CONDO', 'COOP'], multi: ['MFR'], manufactured: ['MFD'], land: ['LAND', 'FARM'], other: [] };

/** "2104 Dowd Avenue, Lakewood, OH 44107" */
function splitFull(full: string) {
  const m = full.match(/^(.*),\s*([^,]+),\s*([A-Z]{2})\s+(\d{5})/);
  return m ? { address: m[1], city: m[2].trim(), state: m[3], zip: m[4] } : null;
}

export function parseCbSearch(html: string): { total: number; listings: RawListing[]; raw: number } {
  const data = nextData(html)?.propertiesData;
  if (!data) return { total: 0, listings: [], raw: 0 };
  const props: any[] = data.properties ?? [];
  const listings = props.flatMap((p): RawListing[] => {
    const a = splitFull(p.propertyAddress ?? '');
    if (!a || p.hidePrice) return [];
    const type = propType(p.propertyTypeValue);
    return [{
      source: 'coldwell', sourceId: p.listingMasterId, url: CB + p.propertyDetailsRoutePath, ...a, ...unitOf(a.address),
      lat: pos(p.gis?.latitude), lng: num(p.gis?.longitude) || null, type, units: type === 'multi' ? 2 : 1,
      beds: num(p.beds), baths: num(p.baths), sqft: pos(p.squareFeet), price: pos(p.markerPrice ?? p.price),
      status: p.isComingSoon ? 'coming_soon' : statusFrom(p.standardStatus), saleType: p.isNewConstruction ? 'new_construction' : 'standard',
      dom: num(p.daysOnMarket), mlsId: p.mlsId, photos: (p.photos ?? []).map((x: any) => x.mediaUrl).filter(Boolean),
    }];
  });
  return { total: data.total ?? props.length, listings, raw: props.length };
}
const unitOf = (address: string) => { const { street, unit } = splitUnit(address); return { address: street, unit }; };

const join = (v: unknown): string | null => (Array.isArray(v) ? v.join(', ') : typeof v === 'string' && v.trim() ? v.trim() : null);

export function parseCbDetail(html: string, url: string): RawListing | null {
  const pp = nextData(html);
  const raw = pp?.rawPropertyDetails, p = raw?.property, d = pp?.propertyDetails;
  if (!p) return null;
  const s = p.structure ?? {}, loc = p.location ?? {}, l = p.listing ?? {}, addr = loc.address ?? {}, tax = p.tax ?? l.tax ?? {}, ch = p.characteristics ?? {};
  const description = text(l.remarks?.publicRemarks);
  const type = propType(p.propertyType === 'MFR' ? 'multi' : p.propertyType ?? d?.summary?.propertyType);
  const cond = l.contract?.specialListingConditions ?? {};
  const features: Record<string, string> = {};
  const put = (k: string, v: unknown) => { const t = join(v); if (t) features[k] = t; };
  put('Heating', s.heating); put('Cooling', s.cooling); put('Roof', s.roof); put('Construction', s.constructionMaterials); put('Style', s.architecturalStyle);
  put('Foundation', s.foundationDetails); put('Flooring', s.flooring); put('Exterior', s.exteriorFeatures); put('Interior', s.interiorFeatures); put('Appliances', p.equipment?.appliances);
  put('Water', p.utilities?.waterSource); put('Sewer', p.utilities?.sewer); put('Parking', s.otherParkingSpaces); put('Subdivision', loc.area?.subdivisionName); put('School district', loc.school?.highSchoolDistrict);
  if (tax.taxYear && tax.taxAnnualAmount) features['Tax year'] = String(tax.taxYear);
  const closed = pos(l.price?.closePrice ?? l.price?.soldPrice);
  const status = statusFrom(l.standardStatus ?? d?.summary?.standardStatus);
  const hoa = p.hoa ?? {};
  const photos = (d?.media?.images ?? []).map((x: any) => x.mediaUrl).filter(Boolean).slice(0, 40);
  return {
    source: 'coldwell', sourceId: pp.id ?? url.split('lid-')[1], url, detail: true,
    ...unitOf(addr.unparsedAddress ?? d?.summary?.addressLine1 ?? ''), city: addr.city ?? '', state: addr.stateOrProvince ?? '', zip: String(addr.postalCode ?? '').slice(0, 5), county: addr.countyOrParish ?? null,
    lat: pos(loc.gis?.latitude), lng: num(loc.gis?.longitude) || null,
    type, units: unitsFrom(type, description + ' ' + (features.Style ?? '')),
    beds: num(s.bedroomsTotal), baths: bathsOf(s), sqft: pos(s.livingArea ?? s.buildingArea), lotAcres: pos(ch.lotSizeAcres) ?? (pos(ch.lotSizeSquareFeet) ? pos(ch.lotSizeSquareFeet)! / 43560 : null),
    yearBuilt: pos(s.yearBuilt), stories: pos(s.storiesTotal), garage: pos(s.garageSpaces) ?? (s.hasGarage ? 1 : null), basement: join(s.basement) ?? (s.hasBasement ? 'Yes' : null),
    hoaMonthly: pos(hoa.averageMonthlyPayment) ?? (/month/i.test(hoa.associationFeeFrequency ?? '') ? pos(hoa.associationFee) : null),
    taxesAnnual: pos(tax.taxAnnualAmount), parcel: tax.parcelNumber ?? null,
    price: closed ?? pos(l.price?.listPrice), origPrice: pos(l.price?.originalListPrice), status,
    saleType: cond.isForeclosure || l.contract?.isHudOwned ? 'bank_owned' : cond.isShortSale ? 'short_sale' : s.propertyCondition?.isNewConstruction ? 'new_construction' : 'standard',
    listDate: (l.dates?.listingContractDate ?? l.dates?.originalEntryTimestamp ?? '').slice(0, 10) || null, dom: num(l.dates?.cumulativeDaysOnMarket),
    description, photos, features, mlsId: l.mlsListingId ?? null,
    agent: [d?.summary?.listingAttribution?.listedBy?.[0]?.agentName, d?.summary?.listingAttribution?.agentOffices?.[0]?.officeName, d?.summary?.listingAttribution?.agentOrOfficePhoneEmail].filter(Boolean).join(' · ') || null,
  };
}
function bathsOf(s: any): number | null {
  const full = num(s.bathroomsFull), half = num(s.bathroomsHalf) ?? 0;
  return full != null ? full + half * 0.5 : num(s.bathroomsTotalDecimal ?? s.bathroomsTotalInteger);
}

export const coldwell: Source = {
  id: 'coldwell', name: 'MLS via Coldwell Banker', kind: 'mls', home: CB, newestFirst: true,
  about: 'Every broker-listed home in the local MLS, with remarks, taxes, parcel number, lot, systems and photos.',
  targets(spec) {
    if (spec.kind === 'state') return [];
    if (spec.kind === 'city' || spec.kind === 'county' || spec.kind === 'zip') return [{ scope: locationKey(spec), label: locationLabel(spec), spec }];
    return zipsFor(spec).map((z) => ({ scope: `zip:${z.zip}`, label: z.zip, spec: { kind: 'zip', zip: z.zip, state: z.state } as const }));
  },
  async *sweep(t, ctx): AsyncGenerator<RawListing[], SweepEnd> {
    const s = t.spec;
    const path = s.kind === 'zip' ? `/zip/${s.state.toLowerCase()}/${s.zip}`
      : s.kind === 'city' ? `/city/${s.state.toLowerCase()}/${slug(s.name)}`
      : s.kind === 'county' ? `/county/${s.state.toLowerCase()}/${slug(findCounty(s.name, s.state)?.name ?? s.name)}` : null;
    if (!path) return { complete: false };
    const q = new URLSearchParams();
    if (t.priceMin) q.set('minPrice', String(t.priceMin));
    if (t.priceMax) q.set('maxPrice', String(t.priceMax));
    if (t.types?.length) q.set('propertyType', t.types.flatMap((x) => CB_TYPES[x]).join(','));
    const seen = new Set<string>();
    for (let page = 1; page <= ctx.maxPages; page++) {
      if (page > 1) q.set('page', String(page));
      let html: string;
      try { html = await fetchText(`${CB}${path}${q.size ? '?' + q : ''}`, { signal: ctx.signal }); }
      catch (e) {
        if (page === 1 && e instanceof HttpError && (e.status === 404 || e.status === 500)) return { complete: false, note: `No page for ${t.label}` };
        throw e;
      }
      const { total, listings, raw } = parseCbSearch(html);
      ctx.page(Math.ceil(total / 32));
      const fresh = listings.filter((l) => !seen.has(l.sourceId));
      fresh.forEach((l) => seen.add(l.sourceId));
      yield fresh;
      if (raw < 32 || page * 32 >= total) return { complete: true };
      if (!fresh.length && raw > 0) return { complete: false, note: 'Pages began to repeat' };
    }
    return { complete: false, note: `Stopped at ${ctx.maxPages} pages` };
  },
  async detail(url, signal) {
    try { return parseCbDetail(await fetchText(url, { signal }), url); }
    catch (e) { if (e instanceof HttpError && (e.status === 404 || e.status === 410)) return null; throw e; }
  },
};

// ------------------------------------------------------------------ Weichert
const WEI = 'https://www.weichert.com';

export function parseWeichert(html: string): RawListing[] {
  const $ = cheerio.load(html);
  return $('[data-listing]').toArray().flatMap((el): RawListing[] => {
    let p: any;
    try { p = JSON.parse($(el).attr('data-listing')!); } catch { return []; }
    if (!p.addr || !p.isAddressProvided || /rent/i.test(p.saletype ?? '')) return [];
    const type = propType(p.type);
    const full = num(p.baths?.match(/(\d+) full/)?.[1]), half = num(p.baths?.match(/(\d+) half/)?.[1]) ?? 0;
    return [{
      source: 'weichert', sourceId: String(p.p), url: WEI + p.url, ...unitOf(p.addr), city: p.city, state: p.state, zip: String(p.zip).slice(0, 5),
      lat: pos(p.lat), lng: num(p.lng) || null, type, units: type === 'multi' ? 2 : 1,
      beds: num(p.beds), baths: full != null ? full + half * 0.5 : num(p.bathsshort), sqft: pos(p.sqft), lotAcres: pos(p.lot), yearBuilt: pos(p.year), taxesAnnual: pos(p.taxes),
      price: pos(p.price), status: /pending|contract/i.test($(el).text().slice(0, 4000)) ? 'pending' : 'active', mlsId: p.mls,
      photos: (p.images ?? []).slice(0, 40).map((u: string) => (u.startsWith('//') ? 'https:' + u : u)),
    }];
  });
}

export const weichert: Source = {
  id: 'weichert', name: 'MLS via Weichert', kind: 'mls', home: WEI, slow: true,
  about: 'A second MLS feed. Fills in towns the first one misses and adds tax bills, lot sizes and year built.',
  targets(spec) {
    if (spec.kind === 'state') return [];
    return zipsFor(spec).filter((z) => z.state in STATES).map((z) => ({ scope: `zip:${z.zip}`, label: z.zip, spec: { kind: 'zip', zip: z.zip, state: z.state } as const }));
  },
  async *sweep(t, ctx): AsyncGenerator<RawListing[], SweepEnd> {
    if (t.spec.kind !== 'zip') return { complete: false };
    const seen = new Set<string>();
    for (let page = 1; page <= ctx.maxPages; page++) {
      let html: string;
      try { html = await fetchText(`${WEI}/${t.spec.state}/${t.spec.zip}/${page > 1 ? `?pg=${page}` : ''}`, { signal: ctx.signal, timeoutMs: 90000 }); }
      catch (e) { if (e instanceof HttpError && e.status === 404) return { complete: false, note: `No page for ${t.label}` }; throw e; }
      ctx.page();
      const rows = parseWeichert(html).filter((r) => t.spec.kind === 'zip' && r.zip === t.spec.zip);
      const fresh = rows.filter((l) => !seen.has(l.sourceId));
      fresh.forEach((l) => seen.add(l.sourceId));
      yield fresh;
      if (fresh.length === 0 || !html.includes(`pg=${page + 1}`)) return { complete: true };
    }
    return { complete: false, note: `Stopped at ${ctx.maxPages} pages` };
  },
};
