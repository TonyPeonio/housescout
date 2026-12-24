// Bank-owned, government-owned, foreclosure and auction inventory. These sites organise by state.
import * as cheerio from 'cheerio';
import { fetchJson, fetchText, HttpError } from '../lib/http.ts';
import { stateBounds, STATES, statesFor } from '../lib/geo.ts';
import { num, pos, propType, splitUnit, text, tidyCase, type RawListing } from '../lib/normalize.ts';
import { get } from '../lib/db.ts';
import type { LocationSpec, SaleType } from '../../shared/types.ts';
import type { Source, SweepEnd } from './types.ts';

const byState = (spec: LocationSpec) =>
  statesFor(spec).filter((s) => STATES[s]).map((state) => ({ scope: `state:${state}`, label: STATES[state], spec: { kind: 'state', state } as const }));
const stateOf = (spec: LocationSpec) => (spec.kind === 'state' ? spec.state : '');
const street = (a: string) => { const { street, unit } = splitUnit(tidyCase(a)); return { address: street, unit }; };
const iso = (v: unknown): string | null => { if (!v) return null; const d = new Date(v as any); return Number.isNaN(+d) ? null : d.toISOString(); };

// ------------------------------------------------------------------ Fannie Mae HomePath
export function parseHomePath(j: any): RawListing[] {
  return (j.properties ?? []).map((p: any): RawListing => {
    const lat = pos(p.geoPoint?.latitude), lng = num(p.geoPoint?.longitude) || null;
    const box = lat && lng ? [lat - 0.002, lng - 0.002, lat + 0.002, lng + 0.002].map((n) => n.toFixed(4)).join(',') : '';
    return {
      source: 'homepath', sourceId: p.propertyUuid, url: `https://homepath.fanniemae.com/property-finder?bounds=${box}`,
      ...street(p.addressLine1 ?? ''), city: tidyCase(p.city ?? ''), state: p.state, zip: p.zipCode, county: tidyCase((p.county ?? '').replace(/ county$/i, '')) || null,
      lat, lng, type: propType(p.propertyType), units: /duplex/i.test(p.propertyType ?? '') ? 2 : 1,
      beds: num(p.bedrooms), baths: num(p.bathrooms), sqft: pos(p.sqft), yearBuilt: pos(p.yearBuilt), price: pos(p.price), origPrice: pos(p.previousPrice),
      status: /available/i.test(p.equatorStatusLabel ?? 'available') ? 'active' : 'pending', saleType: 'bank_owned',
      listDate: iso(p.listingStartDate)?.slice(0, 10) ?? null, occupancy: p.tenantOccupied ? 'occupied' : p.occupancyStatusCode === 1 ? 'vacant' : null,
      mlsId: p.mlsId, photos: p.primHiResImageUrl ? [p.primHiResImageUrl] : [], agent: 'Fannie Mae',
      features: p.firstLookProgramIndicator === 1 && p.firstLookProgramExpiration > Date.now()
        ? { 'First Look': `Owner-occupants only until ${new Date(p.firstLookProgramExpiration).toLocaleDateString('en-US')}` } : {},
    };
  });
}
export const homepath: Source = {
  id: 'homepath', name: 'HomePath (Fannie Mae)', kind: 'bank', home: 'https://homepath.fanniemae.com',
  about: 'Homes Fannie Mae took back in foreclosure.',
  targets: byState,
  async *sweep(t, ctx): AsyncGenerator<RawListing[], SweepEnd> {
    const state = stateOf(t.spec), full = stateBounds(state);
    if (!full) return { complete: false };
    // The site returns at most 400 homes per box, so split crowded boxes into quarters.
    const boxes: (readonly number[])[] = [full], seen = new Set<string>();
    let calls = 0;
    while (boxes.length && calls++ < 24) {
      const b = boxes.pop()!;
      const j = await fetchJson(`https://homepath.fanniemae.com/cfl/property-inventory/search?bounds=${b.map((n) => n.toFixed(3)).join(',')}`, { signal: ctx.signal });
      ctx.page();
      if (j.totalProperties > (j.properties?.length ?? 0)) {
        const my = (b[0] + b[2]) / 2, mx = (b[1] + b[3]) / 2;
        boxes.push([b[0], b[1], my, mx], [b[0], mx, my, b[3]], [my, b[1], b[2], mx], [my, mx, b[2], b[3]]);
        continue;
      }
      const rows = parseHomePath(j).filter((r) => r.state === state && !seen.has(r.sourceId));
      rows.forEach((r) => seen.add(r.sourceId));
      yield rows;
    }
    return { complete: boxes.length === 0 };
  },
};

// ------------------------------------------------------------------ Freddie Mac HomeSteps
const HS = 'https://www.homesteps.com';
export function parseHomeStepsList(html: string, state: string): { url: string; id: string; price: number | null; status: string; lat: number | null; lng: number | null }[] {
  const $ = cheerio.load(html);
  return $('.geolocation-location').toArray().flatMap((el) => {
    const href = $(el).find('a[href*="/listingdetails/"]').attr('href');
    if (!href || !new RegExp(`-${state}-\\d{5}`, 'i').test(href)) return [];
    return [{ url: HS + href, id: href.split('/').pop()!, price: pos($(el).find('.property-price').text()), status: $(el).find('.property-status-value').text().trim(), lat: num($(el).attr('data-lat')), lng: num($(el).attr('data-lng')) }];
  });
}
export function parseHomeStepsDetail(html: string, url: string): RawListing | null {
  const $ = cheerio.load(html);
  $('script,style,svg,select,option').remove();
  const id = url.split('/').pop()!;
  const m = id.match(/^(.*)-([a-z]{2})-(\d{5})$/i);
  if (!m) return null;
  const body = $('body').text().replace(/[ \t\u00a0]+/g, ' ');
  const after = (label: string) => body.match(new RegExp(`${label}:\\s*([^\\n]+)`, 'i'))?.[1]?.trim() ?? null;
  const addr = body.match(/\n\s*(\d[^\n]*?),\s*\n?\s*([^\n,]+),\s*\n?\s*([A-Z]{2})\s*\n?\s*(\d{5})/);
  const type = propType(after('Property Type'));
  return {
    source: 'homesteps', sourceId: id, url, detail: true, ...street(addr?.[1] ?? m[1].replace(/-/g, ' ')), city: tidyCase(addr?.[2] ?? ''), state: m[2].toUpperCase(), zip: m[3],
    county: tidyCase(after('County') ?? '') || null, type, beds: num(after('Bedrooms')), baths: num(after('Bathrooms')), sqft: pos(after('Square Feet') ?? after('Living Area')), yearBuilt: pos(after('Year Built')),
    price: pos(after('Price')), saleType: 'bank_owned', status: 'active', agent: 'Freddie Mac',
    photos: [...new Set($('img').toArray().map((i) => $(i).attr('src') ?? $(i).attr('data-src') ?? '').filter((s) => /propert|listing|photo/i.test(s) && !/logo|icon/i.test(s)))].map((s) => new URL(s, HS).href).slice(0, 25),
  };
}
export const homesteps: Source = {
  id: 'homesteps', name: 'HomeSteps (Freddie Mac)', kind: 'bank', home: HS,
  about: 'Homes Freddie Mac took back in foreclosure.',
  targets: byState,
  async *sweep(t, ctx): AsyncGenerator<RawListing[], SweepEnd> {
    const state = stateOf(t.spec);
    const rows = parseHomeStepsList(await fetchText(`${HS}/listing/search?search=${encodeURIComponent(STATES[state])}`, { signal: ctx.signal }), state);
    const old = new Date(Date.now() - 21 * 86_400_000).toISOString(), known: RawListing[] = [], unread: typeof rows = [];
    // The results page confirms homes already on file. Only new, repriced or long unread ones are opened.
    for (const r of rows) {
      const k = get<any>('SELECT l.price, p.detail_at, p.address, p.unit, p.city, p.state, p.zip, p.type FROM listings l JOIN properties p ON p.id = l.property_id WHERE l.source = ? AND l.source_id = ?', 'homesteps', r.id);
      if (k && k.price === r.price && k.detail_at > old) known.push({ source: 'homesteps', sourceId: r.id, url: r.url, address: k.address, unit: k.unit, city: k.city, state: k.state, zip: k.zip, lat: r.lat, lng: r.lng, type: k.type, price: r.price, saleType: 'bank_owned', status: /pending|contract/i.test(r.status) ? 'pending' : 'active' });
      else unread.push(r);
    }
    ctx.page(1 + unread.length);
    yield known;
    for (const r of unread) {
      const d = await this.detail!(r.url, ctx.signal);
      ctx.page(1 + unread.length);
      if (d) yield [{ ...d, lat: r.lat, lng: r.lng, price: r.price ?? d.price, status: /pending|contract/i.test(r.status) ? 'pending' : 'active' }];
    }
    return { complete: true };
  },
  async detail(url, signal) {
    try { return parseHomeStepsDetail(await fetchText(url, { signal }), url); }
    catch (e) { if (e instanceof HttpError && e.status === 404) return null; throw e; }
  },
};

// ------------------------------------------------------------------ VRM (Veterans Affairs)
const VRM = 'https://www.vrmproperties.com';
export function parseVrm(html: string): { rows: RawListing[]; total: number } {
  const $ = cheerio.load(html);
  const rows = $('.prop-card-container').toArray().flatMap((el): RawListing[] => {
    const c = $(el), href = c.find('a[href*="/Property-For-Sale/"]').attr('href');
    const lines = (c.find('.card-text.properCase').html() ?? '').split(/<br\s*\/?>/i).map(text);
    const m = lines[1]?.match(/^(.*),\s*([A-Z]{2})\s*(\d{5})/i);
    if (!href || !m) return [];
    const spec = (icon: string) => num(c.find(`.specs .${icon}`).parent().text());
    const status = c.find('.property-status').text();
    return [{
      source: 'vrm', sourceId: href.split('/')[2], url: VRM + href, ...street(lines[0]), city: tidyCase(m[1]), state: m[2].toUpperCase(), zip: m[3],
      beds: spec('fa-bed'), baths: spec('fa-bath'), sqft: pos(spec('fa-ruler-triangle')), price: pos(c.find('.card-subtitle').text()), saleType: 'bank_owned',
      status: /pending|contract/i.test(status) ? 'pending' : /coming/i.test(status) ? 'coming_soon' : 'active', type: 'house', agent: 'VRM for the VA',
      photos: [c.find('img').attr('src') ?? ''].filter((s) => /^https/.test(s)),
    }];
  });
  return { rows, total: num($('body').text().match(/Showing properties\s*\d+\s*-\s*\d+\s*of\s*([\d,]+)/i)?.[1]) ?? rows.length };
}
export const vrm: Source = {
  id: 'vrm', name: 'VRM Properties (VA)', kind: 'bank', home: VRM,
  about: 'Foreclosures owned by the Department of Veterans Affairs. Many offer VA vendee financing, investors included.',
  targets: byState,
  async *sweep(t, ctx): AsyncGenerator<RawListing[], SweepEnd> {
    for (let page = 1; page <= Math.min(ctx.maxPages, 60); page++) {
      const { rows, total } = parseVrm(await fetchText(`${VRM}/Properties-For-Sale?currentpage=${page}&state=${stateOf(t.spec)}`, { signal: ctx.signal }));
      ctx.page(Math.ceil(total / 16));
      yield rows.filter((r) => r.state === stateOf(t.spec));
      if (!rows.length || page * 16 >= total) return { complete: true };
    }
    return { complete: false };
  },
};

// ------------------------------------------------------------------ Xome auctions
const XOME = 'https://www.xome.com';
/** Reads the JSON object starting at `at`, honouring strings and nesting. */
function objectAt(s: string, at: number): any {
  let depth = 0, quoted = false;
  for (let j = at; j < s.length; j++) {
    const c = s[j];
    if (quoted) { if (c === '\\') j++; else if (c === '"') quoted = false; }
    else if (c === '"') quoted = true;
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) return JSON.parse(s.slice(at, j + 1));
  }
  return null;
}
export function parseXome(html: string): { rows: RawListing[]; pages: number } {
  const flight = [...html.matchAll(/self\.__next_f\.push\(\[1,("[\s\S]*?")\]\)<\/script>/g)].map((m) => JSON.parse(m[1])).join('');
  const rows: RawListing[] = [], seen = new Set<number>();
  for (const m of flight.matchAll(/\{"listingID":\d+/g)) {
    let p: any;
    try { p = objectAt(flight, m.index); } catch { continue; }
    if (!p?.streetAddress || seen.has(p.listingID)) continue;
    seen.add(p.listingID);
    const a = p.auctionInfo ?? {};
    const kind = String(p.auctionSaleTransactionTypeDisplayString ?? '');
    const saleType: SaleType = /foreclosure/i.test(kind) ? 'foreclosure' : /non-bank/i.test(kind) ? 'auction' : /reo|bank/i.test(kind) ? 'bank_owned' : /short/i.test(kind) ? 'short_sale' : 'auction';
    const bid = pos(a.bidAmount) ?? pos(a.startingBid);
    const type = propType(p.propertyType);
    rows.push({
      source: 'xome', sourceId: String(p.listingID), url: XOME + p.detailLinkHref, ...street(p.streetAddress), city: tidyCase(p.city), state: p.stateOrProvinceCode, zip: String(p.postalCode).slice(0, 5),
      lat: pos(p.latitude), lng: num(p.longitude) || null, type, beds: pos(p.numberBedrooms), baths: pos(p.numberBaths), sqft: pos(p.totalAreaHigh), yearBuilt: pos(p.yearBuilt),
      price: bid ?? pos(p.listPrice), priceKind: bid ? (/current|high/i.test(a.bidType ?? '') ? 'current_bid' : 'opening_bid') : pos(p.listPrice) ? 'list' : 'none', saleType,
      status: 'active', auctionDate: iso(a.auctionStartDate), photos: p.isListingImageAvailable && p.imageFilePath ? [p.imageFilePath] : [], agent: 'Xome auction',
      features: Object.fromEntries([['Auction', a.eventName], ['Auction ends', a.formattedAuctionEndDate], ['Buy it now', pos(a.binPrice) ? '$' + pos(a.binPrice)!.toLocaleString('en-US') : ''], ['Buyer premium', a.hasBuyersPremium ? 'Yes, see terms' : ''], ['Sale type', kind]].filter(([, v]) => v)),
    });
  }
  return { rows, pages: num(flight.match(/"totalPages":(\d+)/)?.[1]) ?? 1 };
}
export const xome: Source = {
  id: 'xome', name: 'Xome auctions', kind: 'auction', home: XOME,
  about: 'Foreclosure, bank-owned and second-chance auctions, with opening bids and event dates.',
  targets: byState,
  async *sweep(t, ctx): AsyncGenerator<RawListing[], SweepEnd> {
    const st = stateOf(t.spec).toLowerCase();
    let any = false;
    for (let page = 1; page <= Math.min(ctx.maxPages, 40); page++) {
      let html: string;
      try { html = await fetchText(`${XOME}/auctions/${st}${page > 1 ? `?page=${page}` : ''}`, { signal: ctx.signal }); }
      catch (e) { if (page === 1 && e instanceof HttpError && e.status === 404) return { complete: true, note: 'No auctions in this state' }; throw e; }
      const { rows, pages } = parseXome(html);
      ctx.page(pages);
      yield rows.filter((r) => r.state === stateOf(t.spec));
      any ||= rows.length > 0; // the last page is sometimes empty
      if (page >= pages) return { complete: any };
    }
    return { complete: false };
  },
};

// ------------------------------------------------------------------ Hubzu auctions
const HZ = 'https://www.hubzu.com';
export function parseHubzu(j: any): { rows: RawListing[]; total: number; per: number } {
  const d = j.data ?? {};
  const rows = (d.srpTupples ?? []).flatMap((p: any): RawListing[] => {
    const a = p.propAddress ?? {};
    if (/closed|sold|cancel/i.test(p.listingStatus ?? '') || !a.streetNumber || p.propertyType === 'COM') return [];
    const auction = p.listingType === 'AUCN', bid = pos(p.currentBid), start = pos(p.startingBid), list = pos(p.listingPrice);
    const lot = pos(p.lotSize);
    return [{
      source: 'hubzu', sourceId: String(p.propertyId), url: HZ + p.listingUrl, ...street(`${a.streetNumber} ${a.streetName ?? ''}`), city: tidyCase(a.city), state: a.state, zip: String(a.zip).slice(0, 5), county: tidyCase(a.county ?? '') || null,
      lat: pos(p.lat), lng: num(p.lng) || null, type: propType(p.propertySubType), beds: pos(p.bedCount), baths: pos(p.bathCount), sqft: pos(p.size), lotAcres: lot ? (lot > 50 ? lot / 43560 : lot) : null,
      price: auction ? (bid ?? start ?? list) : list, priceKind: auction ? (bid ? 'current_bid' : start ? 'opening_bid' : list ? 'list' : 'none') : 'list',
      saleType: /REO|bank/i.test(p.category ?? '') ? 'bank_owned' : /FC|foreclos/i.test(p.category ?? '') ? 'foreclosure' : /short/i.test(p.category ?? '') ? 'short_sale' : 'auction',
      status: /coming/i.test(p.listingStatus ?? '') || p.preMarketFlag === 'Y' ? 'coming_soon' : 'active', auctionDate: auction ? iso(p.listingEndDate) : null,
      occupancy: p.occupancyStatus === 'Y' ? 'occupied' : p.occupancyStatus === 'N' ? 'vacant' : null, photos: p.imageUrl ? ['https:' + p.imageUrl.replace(/^https?:/, '')] : [], agent: p.agentCompanyName || 'Hubzu',
      features: Object.fromEntries([['Auction window', p.auctionDuration], ['List price', list && auction ? '$' + list.toLocaleString('en-US') : ''], ['Reserve met', p.reserveMet === 'Y' ? 'Yes' : '']].filter(([, v]) => v)),
    }];
  });
  return { rows, total: d.totalResultCount ?? 0, per: d.recordPerPage || 22 };
}
export const hubzu: Source = {
  id: 'hubzu', name: 'Hubzu auctions', kind: 'auction', home: HZ,
  about: 'Bank-owned homes, foreclosures and short sales sold by online auction.',
  targets: byState,
  async *sweep(t, ctx): AsyncGenerator<RawListing[], SweepEnd> {
    for (let page = 1; page <= Math.min(ctx.maxPages, 60); page++) {
      const { rows, total, per } = parseHubzu(await fetchJson(`${HZ}/api/portal/auctions?&state=${stateOf(t.spec)}&sort=MostPopular&pageNumber=${page}`, { signal: ctx.signal }));
      ctx.page(Math.ceil(total / per));
      yield rows.filter((r) => r.state === stateOf(t.spec));
      if (page * per >= total) return { complete: true };
    }
    return { complete: false };
  },
};

// ------------------------------------------------------------------ ServiceLink auctions (includes HUD second-chance homes)
const SL = 'https://www.servicelinkauction.com';
export function parseServiceLink(j: any): RawListing[] {
  return (j.data ?? []).flatMap((x: any): RawListing[] => {
    const p = x.propertyInfo ?? {}, r = x.auctionRunInfo ?? {}, st = x.listingStatus ?? {};
    if (!p.address || st.isAuctionClosed) return [];
    const program = String(x.listingProgramWebsite ?? '');
    const live = pos(r.startingBid), legal = pos(x.tpsOpenBid ?? x.openingBid), lot = pos(p.lotSize);
    const trustee = /foreclosure sale/i.test(program);
    const bid = trustee ? legal : live;
    return [{
      source: 'servicelink', sourceId: String(x.listingId), url: x.canonicalUrl ?? p.websiteUrl ?? SL, ...street(p.address), city: tidyCase(p.city ?? ''), state: p.state, zip: String(p.postalCode ?? '').slice(0, 5), county: tidyCase(p.county ?? '') || null,
      lat: pos(p.latitude), lng: num(p.longitude) || null, type: propType(p.propertyType), beds: pos(p.bedrooms), baths: pos(p.fullBathrooms), sqft: pos(p.interiorSqFt), lotAcres: lot ? (/acre/i.test(p.lotSizeAcreageDescription ?? '') || lot < 50 ? lot : lot / 43560) : null, yearBuilt: pos(p.yearBuilt),
      price: bid, priceKind: bid ? 'opening_bid' : 'none', saleType: /bank/i.test(program) ? 'bank_owned' : /short/i.test(program) ? 'short_sale' : 'foreclosure',
      status: /pre-auction/i.test(x.stage ?? '') ? 'coming_soon' : /bid review/i.test(x.stage ?? '') ? 'pending' : 'active',
      auctionDate: iso(r.startDate) ?? (trustee && x.foreclosureSaleDate && new Date(x.foreclosureSaleDate) > new Date() ? iso(x.foreclosureSaleDate) : null), occupancy: /vacant/i.test(p.occupancyStatus ?? '') ? 'vacant' : /occupied/i.test(p.occupancyStatus ?? '') ? 'occupied' : null,
      photos: (x.images ?? []).map((i: any) => i.mediaUrl).filter(Boolean).slice(0, 30), agent: 'ServiceLink Auction',
      features: Object.fromEntries([['Program', program], ['Auction', r.auctionName], ['Status', st.statusText], ['Terms', x.isCashOnly ? 'Cash only' : x.isFinancible ? 'Financing allowed' : ''], ['Interior access', x.interiorAccessAvailable ? 'Available' : ''], ['Deposit', pos(r.earnestMoneyDepositPercentage) ? `${r.earnestMoneyDepositPercentage}% (min $${(pos(r.earnestMoneyDepositMin) ?? 0).toLocaleString('en-US')})` : ''], ['Foreclosure bid', trustee ? '' : legal ? '$' + legal.toLocaleString('en-US') : '']].filter(([, v]) => v)),
    }];
  });
}
export const servicelink: Source = {
  id: 'servicelink', name: 'ServiceLink auctions', kind: 'auction', home: SL,
  about: 'Newly foreclosed (HUD second-chance), bank-owned and courthouse foreclosure sales.',
  targets: byState,
  async *sweep(t, ctx): AsyncGenerator<RawListing[], SweepEnd> {
    let token = '';
    const seen = new Set<string>();
    for (let page = 0; page < Math.min(ctx.maxPages, 40); page++) {
      const j = await fetchJson(`${SL}/api/listingsvc/v1/listings?state=${stateOf(t.spec)}&limit=100${token ? `&continuationToken=${encodeURIComponent(token)}` : ''}`, { signal: ctx.signal, timeoutMs: 60000 });
      ctx.page();
      const rows = parseServiceLink(j).filter((r) => r.state === stateOf(t.spec) && !seen.has(r.sourceId));
      rows.forEach((r) => seen.add(r.sourceId));
      yield rows;
      token = j.continuationToken ?? '';
      if (!token || !(j.data?.length)) return { complete: true };
    }
    return { complete: false };
  },
};
