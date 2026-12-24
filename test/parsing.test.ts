import './setup.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';

const { addrKey, parseAddressInput, propType, splitUnit, statusFrom, tidyCase, unitsFrom } = await import('../server/lib/normalize.ts');
const { parseRobots, robotsAllows, fetchText } = await import('../server/lib/http.ts');
const { readCondition } = await import('../server/lib/condition.ts');
const { parseCbSearch, parseWeichert } = await import('../server/sources/mls.ts');
const { parseHomePath, parseVrm, parseXome, parseHubzu, parseServiceLink, parseHomeStepsList } = await import('../server/sources/distressed.ts');
const { parseClList, parseClDetail } = await import('../server/sources/craigslist.ts');
const { inLocation, inRings, suggest, zipsFor } = await import('../server/lib/geo.ts');

test('the same house spelled two ways gets one key', () => {
  const k = (address: string, unit?: string) => addrKey({ address, unit, zip: '44107' });
  assert.equal(k('1594 Victoria Avenue'), k('1594 victoria ave.'));
  assert.equal(k('12 North Main Street'), k('12 N Main St'));
  assert.equal(k('9 Oak Ct Apt 4B'), k('9 Oak Court', '4b'));
  assert.notEqual(k('9 Oak Ct Apt 4B'), k('9 Oak Ct Apt 4C'));
  assert.notEqual(k('12 N Main St'), k('12 S Main St'));
});

test('unit numbers are split off without breaking numbered roads', () => {
  assert.deepEqual(splitUnit('12520 Edgewater Drive 309'), { street: '12520 Edgewater Drive', unit: '309' });
  assert.deepEqual(splitUnit('400 Park Ave # 7'), { street: '400 Park Ave', unit: '7' });
  for (const a of ['123 County Road 12', '100 Highway 50', '55 State Route 8', '1234 Avenue 12', '77 Oak St N', '1083 Laird St']) assert.equal(splitUnit(a).unit, null, a);
});

test('typed addresses and pasted links from other sites are understood', () => {
  const p = (s: string) => { const r = parseAddressInput(s); return r && [r.street, r.city, r.state, r.zip].join('|'); };
  assert.equal(p('123 Main St, Akron, OH 44301'), '123 Main St|Akron|OH|44301');
  assert.equal(p('123 Main St, Akron, oh'), '123 Main St|Akron|OH|');
  assert.equal(p('https://www.redfin.com/OH/Akron/123-Main-St-44301/home/1'), '123 Main St|Akron|OH|44301');
  assert.equal(p('https://www.realtor.com/realestateandhomes-detail/123-Main-St_Akron_OH_44301_M1-2'), '123 Main St|Akron|OH|44301');
  assert.match(p('https://www.zillow.com/homedetails/123-Main-St-Akron-OH-44301/1_zpid/')!, /^123 Main St Akron\|\|OH\|44301$/);
  assert.equal(parseAddressInput('https://www.example.com/about'), null);
  assert.equal(parseAddressInput('a nice house'), null);
});

test('types, units and statuses map onto ours', () => {
  assert.deepEqual(['Single Family', 'Row House', 'Condominium', 'Duplex', 'Mobile Home', 'Vacant Land'].map(propType), ['house', 'townhouse', 'condo', 'multi', 'manufactured', 'land']);
  assert.equal(unitsFrom('multi', 'Legal triplex'), 3); assert.equal(unitsFrom('multi', 'A 12 unit building'), 12); assert.equal(unitsFrom('multi', 'Nice'), 2); assert.equal(unitsFrom('house', '4 family'), 1);
  assert.deepEqual(['Active', 'Under Contract', 'Closed', 'Coming Soon', 'Withdrawn'].map(statusFrom), ['active', 'pending', 'sold', 'coming_soon', 'off_market']);
  assert.equal(tidyCase('12 MAIN ST NE'), '12 Main St NE');
});

test('robots.txt is honoured: our group, the longest rule, wildcards and delays', () => {
  const r = parseRobots('User-agent: *\nDisallow: /search\nAllow: /search/homes\nDisallow: /*.pdf$\nCrawl-delay: 3\n\nUser-agent: badbot\nDisallow: /');
  assert.equal(r.delayMs, 3000);
  assert.equal(robotsAllows(r.rules, '/search?q=1'), false);
  assert.equal(robotsAllows(r.rules, '/search/homes/oh'), true);
  assert.equal(robotsAllows(r.rules, '/a/b.pdf'), false);
  assert.equal(robotsAllows(r.rules, '/a/b.pdfx'), true);
  const named = parseRobots('User-agent: *\nAllow: /\n\nUser-agent: HouseScout\nDisallow: /');
  assert.equal(robotsAllows(named.rules, '/anything'), false);
});

test('a page robots.txt forbids is never requested', async () => {
  const http = await import('node:http'), hits: string[] = [];
  const s = http.createServer((q, r) => { hits.push(q.url!); assert.match(q.headers['user-agent']!, /^HouseScout/); if (q.url === '/robots.txt') r.end('User-agent: *\nDisallow: /private'); else if (q.url === '/no') { r.statusCode = 403; r.end(); } else r.end('ok'); }).listen(0, '127.0.0.1');
  await new Promise((r) => s.once('listening', r));
  const base = `http://127.0.0.1:${(s.address() as any).port}`;
  assert.equal(await fetchText(base + '/open', { gapMs: 1 }), 'ok');
  await assert.rejects(fetchText(base + '/private/x', { gapMs: 1 }));
  await assert.rejects(fetchText(base + '/no', { gapMs: 1 }));
  assert.deepEqual(hits, ['/robots.txt', '/open', '/no'], 'a refusal is final, with no retry');
  s.close();
});

test('condition is read from the words, not fooled by negatives or marketing', () => {
  const g = (description: string, x = {}) => readCondition({ description, yearBuilt: 1955, saleType: 'standard', type: 'house', ...x });
  const keys = (d: string) => g(d).signals.map((s) => s.key);
  assert.equal(g('Complete gut job, down to the studs. Fire damage throughout.').grade, 'gut');
  assert.ok(['heavy', 'dated'].includes(g('Handyman special, needs work. Sold as-is, investors welcome.').grade!));
  assert.ok(['updated', 'turnkey'].includes(g('Fully renovated in 2025 with new kitchen, new roof, new furnace. Investors, take note.').grade!));
  assert.ok(!keys('No water damage and no mold.').includes('mold'));
  assert.ok(keys('Mold in the basement.').includes('mold'));
  assert.equal(g('Currently rented for $1,250/month to a long-term tenant.').statedRent, 1250);
  assert.equal(readCondition({ description: null, yearBuilt: 1955, saleType: 'standard', type: 'house' }).grade, null, 'no evidence means no guess');
});

const next = (props: object) => `<html><script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props: { pageProps: props } })}</script></html>`;
test('Coldwell Banker and Weichert result pages', () => {
  const cb = parseCbSearch(next({ propertiesData: { total: 2, properties: [
    { listingMasterId: 'A1', propertyDetailsRoutePath: '/oh/akron/1', propertyAddress: '10 Sample Street 4, Akron, OH 44301', gis: { latitude: 41.05, longitude: -81.5 }, propertyTypeValue: 'Condo', beds: 2, baths: 1, squareFeet: '900', markerPrice: 80000, standardStatus: 'Active', mlsId: 'M1', photos: [{ mediaUrl: 'https://x/1.jpg' }] },
    { listingMasterId: 'A2', propertyAddress: 'Hidden, Akron, OH 44301', hidePrice: true }] } }));
  assert.equal(cb.total, 2); assert.equal(cb.listings.length, 1);
  assert.partialDeepStrictEqual(cb.listings[0], { source: 'coldwell', address: '10 Sample Street', unit: '4', city: 'Akron', zip: '44301', type: 'condo', price: 80000, sqft: 900, status: 'active' });
  assert.throws(() => parseCbSearch('<html>redesigned</html>'), /layout has changed/);
  const item = { p: 77, url: '/77/', addr: '11 Sample Ave', isAddressProvided: true, city: 'Akron', state: 'OH', zip: '44301-1234', type: 'Multi-Family', beds: 4, baths: '1 full, 1 half', sqft: '1,900', price: '$120,000', year: 1920, taxes: 0, mls: 'M2', images: ['//img/1.jpg'] };
  const w = parseWeichert(`<div data-listing='${JSON.stringify(item)}'>Under Contract</div><div data-listing='${JSON.stringify({ ...item, saletype: 'Rental' })}'></div><div data-listing='broken'></div>`);
  assert.equal(w.length, 1);
  assert.partialDeepStrictEqual(w[0], { baths: 1.5, units: 2, price: 120000, zip: '44301', taxesAnnual: null, status: 'pending', photos: ['https://img/1.jpg'] });
});

test('bank-owned and auction feeds, including what each price means', () => {
  assert.partialDeepStrictEqual(parseHomePath({ properties: [{ propertyUuid: 'u', addressLine1: '1 ELM ST', city: 'AKRON', state: 'OH', zipCode: '44301', propertyType: 'Single Family', bedrooms: 3, bathrooms: 1.5, price: 90000, previousPrice: 99000 }] })[0], { address: '1 Elm St', city: 'Akron', saleType: 'bank_owned', price: 90000, origPrice: 99000 });
  const steps = parseHomeStepsList('<div class="geolocation-location" data-lat="41" data-lng="-81"><a href="/listingdetails/1-elm-st-akron-oh-44301">x</a><span class="property-price">$70,500</span></div><div class="geolocation-location"><a href="/listingdetails/2-elm-st-erie-pa-16501">x</a></div>', 'OH');
  assert.deepEqual(steps.map((x) => x.price), [70500]);
  const vrm = parseVrm('<div class="prop-card-container"><a href="/Property-For-Sale/991/x">a</a><div class="card-text properCase">3 ELM ST<br>AKRON, OH 44301</div><div class="card-subtitle">$65,000</div></div>');
  assert.partialDeepStrictEqual(vrm.rows[0], { sourceId: '991', address: '3 Elm St', zip: '44301', price: 65000 });
  const x = JSON.stringify(`a:{"listingID":5,"streetAddress":"4 ELM ST","city":"AKRON","stateOrProvinceCode":"OH","postalCode":"44301","propertyType":"Single Family","detailLinkHref":"/l/5","auctionSaleTransactionTypeDisplayString":"Foreclosure","auctionInfo":{"startingBid":40000,"bidType":"Starting"}} "totalPages":3`);
  const xo = parseXome(`<script>self.__next_f.push([1,${x}])</script>`);
  assert.equal(xo.pages, 3);
  assert.partialDeepStrictEqual(xo.rows[0], { price: 40000, priceKind: 'opening_bid', saleType: 'foreclosure' });
  const hz = (o: object) => parseHubzu({ data: { srpTupples: [{ propertyId: 1, listingUrl: '/p', propAddress: { streetNumber: '5', streetName: 'ELM ST', city: 'AKRON', state: 'OH', zip: '44301' }, listingType: 'AUCN', category: 'REO', startingBid: 20000, listingPrice: 60000, ...o }] } }).rows;
  assert.partialDeepStrictEqual(hz({})[0], { price: 20000, priceKind: 'opening_bid', saleType: 'bank_owned' });
  assert.partialDeepStrictEqual(hz({ currentBid: 31000 })[0], { price: 31000, priceKind: 'current_bid' });
  assert.equal(hz({ listingStatus: 'Sold' }).length, 0);
  const sl = parseServiceLink({ data: [{ listingId: 9, listingProgramWebsite: 'Foreclosure Sale', tpsOpenBid: 55000, propertyInfo: { address: '6 ELM ST', city: 'AKRON', state: 'OH', postalCode: '44301', lotSize: 8712 }, stage: 'Pre-Auction' }] })[0];
  assert.partialDeepStrictEqual(sl, { price: 55000, priceKind: 'opening_bid', saleType: 'foreclosure', status: 'coming_soon', lotAcres: 0.2 });
});

test('Craigslist posts, including condos posted as houses', () => {
  const list = parseClList('<ol><li class="cl-static-search-result"><a href="https://x.craigslist.org/reo/d/a/123.html"><div class="title">Duplex</div><div class="price">$99,000</div><div class="location">Akron</div></a></li></ol>');
  assert.partialDeepStrictEqual(list[0], { id: '123.html', price: 99000 });
  const post = (title: string, body: string) => parseClDetail(`<span id="titletextonly">${title}</span><span class="price">$55,000</span><div id="map" data-latitude="41.08" data-longitude="-81.52"></div><div class="attrgroup"><span>3BR / 1Ba</span> <span>house</span></div><section id="postingbody">${body}</section>`, 'https://x.craigslist.org/reo/d/a/9.html')!;
  const a = post('Fixer upper', 'Great home at 77 Sample Street needs a roof.');
  assert.partialDeepStrictEqual(a, { address: '77 Sample Street', state: 'OH', type: 'house', beds: 3, baths: 1, price: 55000, saleType: 'fsbo' });
  assert.equal(post('Lake view', 'This spacious condo has it all.').type, 'condo');
  assert.equal(parseClDetail('<title>x</title>', 'https://x/1.html'), null);
});

test('places: suggestions, circles, drawn areas and ZIP coverage', () => {
  assert.ok(suggest('lakewood oh').some((s) => s.spec.kind === 'city' && s.label.includes('Lakewood')));
  assert.equal((suggest('44107')[0].spec as any).zip, '44107');
  for (const [typed, label] of [['Boise', 'Boise, ID'], ['Honolulu', 'Honolulu, HI'], ['Cleveland', 'Cleveland, OH'], ['Salt Lake', 'Salt Lake City, UT'], ['port st lucie', 'Port St. Lucie, FL']]) assert.equal(suggest(typed)[0].label, label);
  assert.ok(zipsFor({ kind: 'city', name: 'Boise', state: 'ID' }).length >= 9);
  assert.ok(zipsFor({ kind: 'city', name: 'Port St. Lucie', state: 'FL' }).length >= 5);
  const at = { lat: 41.48, lng: -81.8, zip: '44107', city: 'Lakewood', state: 'OH', county: 'Cuyahoga' };
  assert.ok(inLocation(at, { kind: 'zip', zip: '44107', state: 'OH' } as any));
  assert.ok(inLocation(at, { kind: 'state', state: 'OH' } as any) && !inLocation(at, { kind: 'state', state: 'PA' } as any));
  const square: [number, number][] = [[-82, 41], [-81, 41], [-81, 42], [-82, 42], [-82, 41]];
  assert.ok(inRings(41.5, -81.5, [square]) && !inRings(40.5, -81.5, [square]));
  assert.ok(zipsFor({ kind: 'city', name: 'Lakewood', state: 'OH' } as any).some((z) => z.zip === '44107'));
});
