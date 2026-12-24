// For-sale-by-owner posts. Often pre-MLS or never-MLS, so worth the noise.
import * as cheerio from 'cheerio';
import { fetchText, HttpError } from '../lib/http.ts';
import { centerOf, clAreas, miles, nearestZip } from '../lib/geo.ts';
import { num, pos, propType, text, type RawListing } from '../lib/normalize.ts';
import { get } from '../lib/db.ts';
import type { Source, SweepEnd } from './types.ts';

const CL = 'https://www.craigslist.org';

export function parseClList(html: string): { url: string; id: string; title: string; price: number | null; place: string }[] {
  const $ = cheerio.load(html);
  return $('li.cl-static-search-result').toArray().flatMap((el) => {
    const url = $(el).find('a').attr('href');
    if (!url) return [];
    return [{ url, id: url.split('/').pop()!, title: $(el).find('.title').text().trim(), price: pos($(el).find('.price').text()), place: $(el).find('.location').text().trim() }];
  });
}

export function parseClDetail(html: string, url: string): RawListing | null {
  const $ = cheerio.load(html);
  const lat = num($('#map').attr('data-latitude')), lng = num($('#map').attr('data-longitude'));
  const title = $('#titletextonly').text().trim() || $('title').text().split(' - real estate')[0].trim();
  const body = $('#postingbody').clone();
  body.find('.print-information').remove();
  const description = text(body.html());
  const attrs = $('.attrgroup').text().replace(/\s+/g, ' ');
  if (!lat || !lng || !title) return null;
  const z = nearestZip(lat, lng);
  if (!z) return null;
  const typed = ($('.street-address').text() || $('.mapaddress').first().text()).trim();
  const inText = `${title}. ${description}`.match(/\b\d{2,5}\s+(?:[NSEW]\.?\s+)?[A-Z][A-Za-z0-9.' ]{2,28}?\s(?:Ave(?:nue)?|St(?:reet)?|Rd|Road|Dr(?:ive)?|Ln|Lane|Ct|Court|Blvd|Way|Pl(?:ace)?|Ter(?:race)?|Cir(?:cle)?|Pkwy)\b/)?.[0];
  const address = /^\d+\s+\S+/.test(typed) ? typed.split(' near ')[0] : inText ?? '';
  const head = `${title} ${attrs}`;
  const beds = num(attrs.match(/(\d+)\s*BR/i)?.[1] ?? head.match(/(\d+)\s*(?:br|bed)/i)?.[1]);
  // Posters tick "house" for condos all the time; the text gives them away.
  const condo = /\b(condo(minium)?|co-?op)\b/i.test(title) || /\b(listed as a|this|spacious|bedroom|bed|corner) condo(minium)?\b|\bunit is on the \d+(st|nd|rd|th) floor\b/i.test(description);
  const type = /\bland\b|\bacres?\b|\blot\b/i.test(title) && !beds ? 'land' : condo ? 'condo' : propType(attrs.match(/\b(house|duplex|condo|townhouse|manufactured|land|apartment)\b/i)?.[1] ?? title);
  const acres = `${title} ${description}`.match(/(\d+(?:\.\d+)?)\s*acres?/i);
  return {
    source: 'craigslist', sourceId: url.split('/').pop()!, url, detail: true, address: address || title.slice(0, 90), city: z.city, state: z.state, zip: z.zip, county: z.county || null, lat, lng,
    type: type === 'other' ? 'house' : type, units: type === 'multi' ? 2 : 1, beds, baths: num(attrs.match(/([\d.]+)\s*Ba/i)?.[1]), sqft: pos((attrs + ' ' + $('.postingtitletext').text()).match(/(\d{3,5})\s*ft/)?.[1]), lotAcres: acres ? pos(acres[1]) : null,
    price: pos($('.price').first().text()), status: 'active', saleType: 'fsbo', listDate: ($('time.date').first().attr('datetime') ?? '').slice(0, 10) || null,
    description, photos: [...new Set($('a.thumb').toArray().map((a) => $(a).attr('href')).concat($('.gallery img').toArray().map((i) => $(i).attr('src'))).filter((s): s is string => !!s))].slice(0, 24), agent: 'By owner',
    features: address ? {} : { Address: 'Not given in the post; map position is approximate' },
  };
}

const JUNK = /\b(wanted|we buy|i buy|cash for (your )?(house|home)|timeshare|foreclosure list|for rent|rental|lease only|room|storage|mentor|webinar|course|sell your)\b/i;

export const craigslist: Source = {
  id: 'craigslist', name: 'Craigslist by owner', kind: 'owner', home: CL,
  about: 'For-sale-by-owner posts, which often never reach the MLS.',
  targets(spec) {
    const c = centerOf(spec);
    if (!c) return [];
    const near = clAreas.map((a) => ({ a, d: miles(a.lat, a.lng, c.lat, c.lng) })).filter((x) => (spec.kind === 'state' ? x.a.state === spec.state : x.d < 45 + c.reach * 0.5)).sort((x, y) => x.d - y.d);
    return near.slice(0, spec.kind === 'state' ? 12 : 2).map(({ a }) => ({ scope: `cl:${a.host}`, label: a.name, spec }));
  },
  async *sweep(t, ctx): AsyncGenerator<RawListing[], SweepEnd> {
    const q = new URLSearchParams({ cat: 'rea', purveyor: 'owner' });
    if (t.priceMin) q.set('min_price', String(t.priceMin));
    if (t.priceMax) q.set('max_price', String(t.priceMax));
    const posts = parseClList(await fetchText(`${CL}/search/area/${t.scope.slice(3)}?${q}`, { signal: ctx.signal }));
    const good = posts.filter((p) => (p.price ?? 0) >= 3000 && !JUNK.test(p.title));
    const onFile = new Map(good.map((p) => [p.id, get<any>('SELECT l.price, p.address, p.city, p.state, p.zip, p.lat, p.lng, p.type FROM listings l JOIN properties p ON p.id = l.property_id WHERE l.source = ? AND l.source_id = ?', 'craigslist', p.id)]));
    // Posts already on file first: they cost nothing, and a scrape in a hurry may stop before the end.
    const same = (p: (typeof good)[number]) => onFile.get(p.id)?.price === p.price;
    good.sort((a, b) => Number(same(b)) - Number(same(a)));
    const of = 1 + Math.min(80, good.filter((p) => !same(p)).length);
    ctx.page(of);
    let read = 0;
    for (const p of good) {
      // Known posts are confirmed from the results page alone; only new or repriced ones are opened.
      const known = onFile.get(p.id);
      if (known && known.price === p.price) { yield [{ source: 'craigslist', sourceId: p.id, url: p.url, address: known.address, city: known.city, state: known.state, zip: known.zip, lat: known.lat, lng: known.lng, type: known.type, price: p.price, status: 'active', saleType: 'fsbo' }]; continue; }
      if (read++ >= 80) return { complete: false, note: 'More new posts than one run reads; the rest come next run' };
      const d = await this.detail!(p.url, ctx.signal);
      ctx.page(of);
      if (d) yield [{ ...d, price: d.price ?? p.price }];
    }
    return { complete: true };
  },
  async detail(url, signal) {
    try { return parseClDetail(await fetchText(url, { signal, gapMs: 1500 }), url); }
    catch (e) { if (e instanceof HttpError && (e.status === 404 || e.status === 410)) return null; throw e; }
  },
};
