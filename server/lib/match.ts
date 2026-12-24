// One filter used everywhere: the Deals page, saved searches, alerts and CSV export.
import type { Criteria, Property } from '../../shared/types.ts';
import { inLocation } from './geo.ts';

const DAY = 86_400_000;
const CONF = { none: 0, low: 1, medium: 2, high: 3 };
export const LIVE_DEFAULT = ['active', 'coming_soon'];

const wordRe = new Map<string, RegExp>();
const has = (hay: string, needle: string) => {
  let re = wordRe.get(needle);
  if (!re) wordRe.set(needle, (re = new RegExp('(^|[^a-z0-9])' + needle.trim().toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\\\*/g, '[a-z0-9]*'), 'i')));
  return re.test(hay);
};
export const haystack = (p: Property) => `${p.address} ${p.unit ?? ''} ${p.city} ${p.state} ${p.zip} ${p.county ?? ''} ${p.parcel ?? ''} ${p.description ?? p.remarks?.words ?? ''} ${Object.values(p.features).join(' ')} ${p.tags.join(' ')}`.toLowerCase();

/** Location, price, beds and type only: enough to decide which listing pages are worth opening. */
export function matchesBasics(p: Property, c: Criteria): boolean {
  if (c.types?.length && !c.types.includes(p.type)) return false;
  if (p.price != null && ((c.priceMax && p.price > c.priceMax) || (c.priceMin && p.price < c.priceMin))) return false;
  if (p.beds != null && ((c.bedsMin && p.beds < c.bedsMin) || (c.bedsMax && p.beds > c.bedsMax))) return false;
  if (p.sqft != null && ((c.sqftMin && p.sqft < c.sqftMin) || (c.sqftMax && p.sqft > c.sqftMax))) return false;
  if (!(c.statuses?.length ? c.statuses : LIVE_DEFAULT).includes(p.status)) return false;
  return inArea(p, c);
}
export function inArea(p: Property, c: Criteria): boolean {
  if (c.locations.length && !c.locations.some((l) => inLocation(p, l))) return false;
  return !c.excludeLocations.some((l) => inLocation(p, l));
}

export function matches(p: Property, c: Criteria): boolean {
  if (!matchesBasics(p, c)) return false;
  const strict = !!c.strictUnknown;
  // A missing fact passes unless strict filtering is on. A missing deal figure always fails, since the filter asks for proof.
  const range = (v: number | null | undefined, lo?: number, hi?: number) => {
    if (lo == null && hi == null) return true;
    if (v == null) return !strict;
    return (lo == null || v >= lo) && (hi == null || v <= hi);
  };
  const prove = (v: number | null | undefined, lo?: number, hi?: number) => (lo == null && hi == null) || (v != null && (lo == null || v >= lo) && (hi == null || v <= hi));

  if (!range(p.price, c.priceMin, c.priceMax) || !range(p.beds, c.bedsMin, c.bedsMax) || !range(p.baths, c.bathsMin, c.bathsMax) || !range(p.sqft, c.sqftMin, c.sqftMax)) return false;
  if (c.saleTypes?.length && !c.saleTypes.includes(p.saleType)) return false;
  if (c.sources?.length && !c.sources.some((s) => p.sources.includes(s))) return false;
  if (c.grades?.length && (p.grade ? !c.grades.includes(p.grade) : strict)) return false;
  if (c.unitsMin && p.units < c.unitsMin) return false;
  if (!range(p.price && p.sqft ? p.price / p.sqft : null, c.ppsfMin, c.ppsfMax)) return false;
  if (!range(p.lotAcres, c.lotMin, c.lotMax) || !range(p.yearBuilt, c.yearMin, c.yearMax) || !range(p.stories, c.storiesMin, c.storiesMax) || !range(p.garage, c.garageMin)) return false;
  if (c.basement === 'yes' && (p.basement ? /^(none|no|slab|crawl)/i.test(p.basement) : strict)) return false;
  if (c.basement === 'no' && p.basement && !/^(none|no|slab|crawl)/i.test(p.basement)) return false;
  if (c.hoa === 'none' && p.hoaMonthly) return false;
  if (!range(p.hoaMonthly ?? (strict ? null : 0), undefined, c.hoaMax) || !range(p.taxesAnnual, undefined, c.taxMax) || !range(p.dom, c.domMin, c.domMax)) return false;
  if (c.newWithinDays && Date.now() - +new Date(p.firstSeen) > c.newWithinDays * DAY) return false;
  if (c.priceCutMinPct && p.priceCutPct < c.priceCutMinPct) return false;
  if (c.priceCutsMin && p.priceCuts < c.priceCutsMin) return false;
  if (c.photosMin && p.photos.length < c.photosMin) return false;
  if (c.occupancy && (p.occupancy ? p.occupancy !== c.occupancy : strict)) return false;

  if (c.signalsAny?.length && !p.signals.some((s) => c.signalsAny!.includes(s.key))) return false;
  if (c.signalsNone?.length && p.signals.some((s) => c.signalsNone!.includes(s.key))) return false;
  if (c.text || c.keywordsAny?.length || c.keywordsAll?.length || c.keywordsNone?.length) {
    const hay = haystack(p);
    // With only a word list on file, a phrase counts when every word of it appears.
    const said = (k: string) => has(hay, k) || (!p.description && !!p.remarks && k.trim().includes(' ') && k.trim().split(/\s+/).every((w) => has(hay, w)));
    if (c.text && !c.text.toLowerCase().split(/\s+/).filter(Boolean).every((w) => hay.includes(w))) return false;
    if (c.keywordsAny?.length && !c.keywordsAny.some(said)) return false;
    if (c.keywordsAll?.length && !c.keywordsAll.every(said)) return false;
    if (c.keywordsNone?.length && c.keywordsNone.some((k) => has(hay, k))) return false;
  }

  const m = p.metrics;
  if (c.scoreMin && (m?.score ?? 0) < c.scoreMin) return false;
  if (!prove(m?.flipProfit, c.profitMin) || !prove(m?.flipRoi, c.flipRoiMin) || !prove(m?.pctOfArv, undefined, c.pctOfArvMax) || !prove(m?.rehab, undefined, c.rehabMax)) return false;
  if (!prove(m?.capRate, c.capRateMin) || !prove(m?.cashFlow, c.cashFlowMin) || !prove(m?.coc, c.cocMin) || !prove(m?.dscr, c.dscrMin) || !prove(m?.rentToPrice, c.rentToPriceMin) || !prove(m?.brrrrCashLeft, undefined, c.brrrrCashLeftMax)) return false;
  if (c.underMaoOnly && !(p.price != null && m?.mao != null && p.price <= m.mao)) return false;
  if (c.confidenceMin && CONF[m?.arvConfidence ?? 'none'] < CONF[c.confidenceMin]) return false;
  return true;
}

export const SORTS: Record<string, (p: Property) => number | string | null> = {
  score: (p) => p.metrics?.score ?? null, price: (p) => p.price, profit: (p) => p.metrics?.flipProfit ?? null, roi: (p) => p.metrics?.flipRoi ?? null, arv: (p) => p.metrics?.arv ?? null,
  pctOfArv: (p) => p.metrics?.pctOfArv ?? null, capRate: (p) => p.metrics?.capRate ?? null, cashFlow: (p) => p.metrics?.cashFlow ?? null, coc: (p) => p.metrics?.coc ?? null, rent: (p) => p.metrics?.rent ?? null,
  rehab: (p) => p.metrics?.rehab ?? null, ppsf: (p) => (p.price && p.sqft ? p.price / p.sqft : null), beds: (p) => p.beds, baths: (p) => p.baths, sqft: (p) => p.sqft, year: (p) => p.yearBuilt, lot: (p) => p.lotAcres,
  dom: (p) => p.dom, cut: (p) => p.priceCutPct || null, firstSeen: (p) => p.firstSeen, address: (p) => p.address.replace(/^\d+\S*\s/, ''), city: (p) => p.city, grade: (p) => p.conditionScore,
  mao: (p) => (p.metrics?.mao != null && p.price ? p.metrics.mao - p.price : null), auction: (p) => p.auctionDate,
};
export function sortBy(list: Property[], key: string, dir: 'asc' | 'desc'): Property[] {
  const f = SORTS[key] ?? SORTS.score, s = dir === 'asc' ? 1 : -1;
  // Unknown values always sink to the bottom, whichever way the column is sorted.
  return list.map((p) => ({ p, v: f(p) })).sort((a, b) => (a.v == null ? (b.v == null ? 0 : 1) : b.v == null ? -1 : a.v < b.v ? -s : a.v > b.v ? s : a.p.id - b.p.id)).map((x) => x.p);
}
