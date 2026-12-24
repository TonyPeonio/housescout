// Puts a value, a rent, a rehab budget and a score on every property.
import { basisPrice, brrrr, flip, hoaOf, rental, type DealInput } from '../../shared/finance.ts';
import { planTotal, sizeGuess } from '../../shared/rehab.ts';
import type { Assumptions, Comp, Grade, Metrics, Property, PropType, ScorePart } from '../../shared/types.ts';
import { readCondition } from './condition.ts';
import { all, run, tx } from './db.ts';
import { miles } from './geo.ts';
import { mortgageRate, yieldForState, zipMarket } from './market.ts';
import { settings } from './settings.ts';
import { props, refresh } from './store.ts';

const LIVE = new Set(['active', 'pending', 'coming_soon']);
const DAY = 86_400_000;
const median = (a: number[]) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));
const ramp = (v: number, from: number, to: number) => clamp((v - from) / (to - from), 0, 1);

function weighted(items: { v: number; w: number }[], q: number): number {
  const s = [...items].sort((a, b) => a.v - b.v), total = s.reduce((t, x) => t + x.w, 0);
  let acc = 0;
  for (const x of s) { acc += x.w; if (acc >= total * q) return x.v; }
  return s.at(-1)!.v;
}

/** Homes that change hands on normal terms at a real asking price. Auction bids and foreclosures would drag values down. */
const arms = (p: Property) => p.priceKind === 'list' && !!p.price && p.price > 15000 && (p.saleType === 'standard' || p.saleType === 'new_construction');

export interface Index { grid: Map<string, Property[]>; ppsf: Map<string, number>; sold: any[] }
const cell = (lat: number, lng: number) => `${Math.floor(lat / 0.03)},${Math.floor(lng / 0.04)}`;

export function buildIndex(): Index {
  const grid = new Map<string, Property[]>(), by = new Map<string, number[]>();
  for (const p of props().values()) {
    // A home that went pending and then left the market most likely closed near its last price.
    const usable = LIVE.has(p.status) || p.status === 'sold' || (p.status === 'off_market' && Date.now() - +new Date(p.lastSeen) < 200 * DAY);
    if (!usable || !arms(p) || !p.sqft || p.sqft < 300) continue;
    if (p.lat != null && p.lng != null) { const k = cell(p.lat, p.lng); (grid.get(k) ?? grid.set(k, []).get(k)!).push(p); }
    const k = `${p.zip}:${group(p.type)}`;
    (by.get(k) ?? by.set(k, []).get(k)!).push(p.price! / p.sqft);
  }
  return { grid, ppsf: new Map([...by].filter(([, v]) => v.length >= 4).map(([k, v]) => [k, median(v)!])), sold: all('SELECT * FROM comps') };
}
const group = (t: PropType) => (t === 'townhouse' ? 'condo' : t);

export function findComps(p: Property, ix: Index, a: Assumptions): Comp[] {
  const out: Comp[] = [], excluded = new Set(p.overrides.excludedComps ?? []);
  const similar = (o: { sqft: number | null; yearBuilt: number | null }) => {
    if (p.sqft && (!o.sqft || Math.abs(o.sqft - p.sqft) / p.sqft > a.compSqftPct / 100)) return false;
    return !(p.yearBuilt && o.yearBuilt && Math.abs(p.yearBuilt - o.yearBuilt) > a.compYearSpan);
  };
  const push = (c: Omit<Comp, 'weight' | 'excluded' | 'ppsf'>, radius: number) => {
    const d = c.distance ?? radius * 0.8;
    const size = p.sqft && c.sqft ? 1 - Math.abs(c.sqft - p.sqft) / p.sqft : 0.6;
    const beds = p.beds && c.beds ? (Math.abs(p.beds - c.beds) >= 2 ? 0.6 : 1) : 0.9;
    const kind = c.kind === 'sold' ? 1.6 : c.kind === 'pending' ? 1.15 : 0.8;
    const age = c.date ? Math.exp(-Math.max(0, Date.now() - +new Date(c.date)) / (270 * DAY)) : 1;
    out.push({ ...c, ppsf: c.sqft ? c.price / c.sqft : null, weight: Math.exp(-((d / radius) ** 2)) * size * beds * kind * (c.kind === 'sold' ? age : 1), excluded: excluded.has(c.key) });
  };
  if (p.lat == null || p.lng == null) return out;
  const radius = a.compRadiusMiles, rLat = Math.ceil(radius / 69 / 0.03), rLng = Math.ceil(radius / 50 / 0.04);
  const cy = Math.floor(p.lat / 0.03), cx = Math.floor(p.lng / 0.04);
  for (let y = cy - rLat; y <= cy + rLat; y++) for (let x = cx - rLng; x <= cx + rLng; x++) for (const o of ix.grid.get(`${y},${x}`) ?? []) {
    if (o.id === p.id || group(o.type) !== group(p.type) || (p.type === 'multi' && o.units !== p.units) || !similar(o)) continue;
    const distance = miles(p.lat, p.lng, o.lat!, o.lng!);
    if (distance > radius) continue;
    push({ key: `p${o.id}`, id: o.id, address: o.address + (o.unit ? ` #${o.unit}` : ''), price: o.price!, sqft: o.sqft, beds: o.beds, baths: o.baths, yearBuilt: o.yearBuilt, distance, lat: o.lat, lng: o.lng, kind: o.status === 'sold' ? 'sold' : o.status === 'active' || o.status === 'coming_soon' ? 'asking' : 'pending', date: o.status === 'sold' ? o.lastSeen : null, grade: o.grade, url: null, photo: o.photos[0] ?? null, source: o.sources[0] ?? '' }, radius);
  }
  for (const s of ix.sold) {
    const mine = s.property_id === p.id && s.source === 'manual';
    if (!mine) {
      if (s.lat == null || miles(p.lat, p.lng, s.lat, s.lng) > radius || !similar({ sqft: s.sqft, yearBuilt: s.year_built })) continue;
      if (s.type && group(s.type) !== group(p.type)) continue;
    }
    if (s.address.toLowerCase() === p.address.toLowerCase()) continue;
    push({ key: `s${s.id}`, id: null, address: s.address, price: s.price, sqft: s.sqft, beds: s.beds, baths: s.baths, yearBuilt: s.year_built, distance: s.lat != null ? miles(p.lat, p.lng, s.lat, s.lng) : null, lat: s.lat, lng: s.lng, kind: 'sold', date: s.sold_date, grade: null, url: null, photo: null, source: s.source }, radius);
  }
  return out.sort((x, y) => y.weight - x.weight);
}

interface Value { arv: number | null; low: number | null; high: number | null; method: string; confidence: Metrics['arvConfidence']; count: number }

export function valueOf(p: Property, comps: Comp[], ix: Index, a: Assumptions): Value {
  const zm = zipMarket(p.zip);
  const use = comps.filter((c) => !c.excluded).slice(0, 40);
  // Larger homes sell for less per foot, so scale by size with an exponent instead of straight price per foot.
  const items = use.map((c) => ({ c, w: c.weight, v: c.price * (p.sqft && c.sqft ? Math.pow(p.sqft / c.sqft, 0.65) : 1) * (c.kind === 'sold' ? 1 : a.askToSalePct / 100) }));
  const done = items.filter((i) => i.c.grade === 'updated' || i.c.grade === 'turnkey');
  const sold = items.filter((i) => i.c.kind === 'sold');
  const finish = (set: typeof items, q: number, method: string): Value => {
    const arv = weighted(set, q), low = weighted(set, Math.max(0.1, q - 0.27)), high = weighted(set, Math.min(0.92, q + 0.25));
    const spread = (high - low) / arv;
    const strong = (sold.length >= 4 || done.length >= 6) && spread < 0.35;
    const fair = set.length >= 5 && spread < 0.5;
    return { arv: Math.round(arv / 100) * 100, low, high, method, confidence: !p.sqft ? 'low' : strong ? 'high' : fair ? 'medium' : 'low', count: set.length };
  };
  if (done.length >= 4) return finish(done, 0.5, `Middle of ${done.length} renovated comps nearby`);
  if (items.length >= 4) return finish(items, 0.7, `Upper range of ${items.length} nearby comps${done.length ? `, ${done.length} of them renovated` : ''}`);
  // Thin market: fall back to ZIP-wide figures, sized to the house.
  const scale = p.sqft ? Math.pow(p.sqft / 1500, 0.65) : 1;
  const ppsf = ix.ppsf.get(`${p.zip}:${group(p.type)}`);
  if (p.sqft && ppsf) { const v = ppsf * p.sqft * 1.12 * (a.askToSalePct / 100); return { arv: Math.round(v / 100) * 100, low: v * 0.82, high: v * 1.18, method: `ZIP ${p.zip} asking price per sq ft`, confidence: 'low', count: items.length }; }
  if (zm?.value && p.type !== 'land') {
    const v = (zm.valueTop ? zm.value * 0.6 + zm.valueTop * 0.4 : zm.value * 1.12) * (p.type === 'multi' ? 1.05 : p.type === 'condo' ? 0.75 : p.type === 'manufactured' ? 0.45 : 1) * clamp(scale, 0.5, 1.8);
    return { arv: Math.round(v / 100) * 100, low: v * 0.75, high: v * 1.25, method: `Typical ZIP ${p.zip} home value, adjusted for size`, confidence: 'low', count: 0 };
  }
  return { arv: null, low: null, high: null, method: 'Not enough nearby sales or listings', confidence: 'none', count: 0 };
}

const BR: number[] = [0.72, 0.8, 1, 1.22, 1.42, 1.58, 1.7];
export function rentOf(p: Property, a: Assumptions): { rent: number | null; method: string } {
  if (p.type === 'land') return { rent: null, method: '' };
  const zm = zipMarket(p.zip);
  let base = zm?.rent ?? null, method = `Zillow rent index for ${p.zip}`;
  if (!base && zm?.value) { base = (zm.value * yieldForState(p.state)) / 12; method = `Estimated from ${p.zip} home values and ${p.state} rent levels`; }
  if (!base) return { rent: p.statedRent, method: p.statedRent ? 'Rent stated in the listing' : '' };
  const units = Math.max(1, p.units), perBeds = clamp(Math.round((p.beds ?? (units > 1 ? units * 2 : 3)) / units), 0, 6);
  // The index blends all sizes and centres near two and a bit bedrooms.
  let rent = base * (BR[perBeds] / 1.08);
  if (p.sqft && units === 1) rent *= clamp(Math.pow(p.sqft / (500 + perBeds * 330), 0.25), 0.88, 1.15);
  if (p.type === 'manufactured') rent *= 0.75;
  rent *= units * (units > 1 ? 0.93 : 1) * (1 + a.rentAdjustPct / 100);
  rent = Math.round(rent / 5) * 5;
  return { rent, method: `${method}, ${units > 1 ? `${units} units of ${perBeds} bed` : `${perBeds} bed`}` };
}

const EXTRA: [string, string, number][] = [['foundation', 'foundation', 14000], ['roof_bad', 'roof', 9500], ['water', 'water damage', 7500], ['mold', 'mold', 4500], ['fire', 'fire damage', 30000], ['mechanicals_bad', 'systems', 13000], ['old_wiring', 'wiring', 9000], ['hazard', 'abatement', 6500]];
export function rehabOf(p: Property, a: Assumptions): { rehab: number; method: string } {
  if (p.type === 'land') return { rehab: 0, method: 'Land' };
  if (p.rehabPlan) return { rehab: planTotal(p.rehabPlan, a), method: 'Your itemised plan' };
  const g: Grade = p.grade ?? 'average', rate = settings().rehabRates[g], sqft = p.sqft ?? sizeGuess(p);
  const guess = p.sqft ? '' : `, size assumed ${sqft.toLocaleString('en-US')} sq ft`;
  const extras = EXTRA.filter(([k]) => p.signals.some((s) => s.key === k));
  // A gut budget already includes these.
  const add = g === 'gut' ? 0 : extras.reduce((s, e) => s + e[2], 0);
  const base = sqft * rate * (p.type === 'condo' ? 0.75 : 1);
  const label = { gut: 'Gut', heavy: 'Heavy', dated: 'Dated', average: 'Average', updated: 'Updated', turnkey: 'Turnkey' }[g];
  if (!p.grade) return { rehab: Math.round((base * (1 - a.selfPerformDiscountPct / 100)) / 100) * 100, method: `Condition unknown, assumed average at $${rate}/sq ft${guess}` };
  return { rehab: Math.round(((base + add) * (1 - a.selfPerformDiscountPct / 100)) / 100) * 100, method: `${label} condition at $${rate}/sq ft${add ? ` plus ${extras.map((e) => e[1]).join(', ')}` : ''}${guess}` };
}

export const assumptionsFor = (p: Property): Assumptions => ({ ...settings().assumptions, ...p.overrides.assumptions });

export function dealInput(p: Property, m: { arv: number | null; rent: number | null; rehab: number }, a: Assumptions): DealInput | null {
  const price = p.overrides.price ?? basisPrice(p.price, p.priceKind, a);
  return { price: price ?? 0, arv: m.arv, rent: m.rent, rehab: m.rehab, units: p.overrides.units ?? p.units, taxesAnnual: p.overrides.taxes ?? p.taxesAnnual, hoaMonthly: hoaOf(p, a).hoa, insuranceAnnual: p.overrides.insurance ?? null };
}

export function measure(p: Property, ix: Index): Metrics {
  const a = assumptionsFor(p), o = p.overrides;
  const v = valueOf(p, findComps(p, ix, a), ix, a);
  if (o.arv) Object.assign(v, { arv: o.arv, low: o.arv, high: o.arv, method: 'Your number', confidence: 'high' });
  const r = o.rent ? { rent: o.rent, method: 'Your number' } : rentOf(p, a);
  const h = o.rehab != null ? { rehab: o.rehab, method: 'Your number' } : rehabOf(p, a);
  const d = dealInput(p, { arv: v.arv, rent: r.rent, rehab: h.rehab }, a)!;
  const rate = mortgageRate().rate, priced = d.price > 0;
  const f = p.type === 'land' ? null : flip(d, a), rt = priced ? rental(d, a, rate) : null, b = priced ? brrrr(d, a, rate) : null;
  const area = ix.ppsf.get(`${p.zip}:${group(p.type)}`) ?? null;
  const m: Metrics = {
    arv: v.arv, arvLow: v.low && Math.round(v.low), arvHigh: v.high && Math.round(v.high), arvMethod: v.method, arvConfidence: v.confidence, compCount: v.count,
    rent: r.rent, rentMethod: r.method, rehab: h.rehab, rehabMethod: h.method,
    flipProfit: f && priced ? Math.round(f.profit) : null, flipRoi: priced ? f?.roi ?? null : null, flipAnnualRoi: priced ? f?.annualRoi ?? null : null, mao: f?.mao ?? null, mao70: f?.mao70 ?? null, pctOfArv: f && priced ? f.pctOfArv : null,
    capRate: rt?.capRate ?? null, cashFlow: rt ? Math.round(rt.cashFlowMonthly) : null, coc: rt?.coc ?? null, dscr: rt?.dscr ?? null, rentToPrice: rt?.rentToPrice ?? null, grm: rt?.grm ?? null,
    brrrrCashLeft: b ? Math.round(b.cashLeft) : null, brrrrCashFlow: b ? Math.round(b.cashFlowMonthly) : null, score: 0, scoreParts: [], areaPpsf: area,
  };
  m.scoreParts = scoreParts(p, m, priced);
  m.score = clamp(Math.round(m.scoreParts.reduce((s, x) => s + x.points, 0)), 0, 100);
  return m;
}

function scoreParts(p: Property, m: Metrics, priced: boolean): ScorePart[] {
  const parts: ScorePart[] = [], trust = { none: 0, low: 0.6, medium: 0.85, high: 1 }[m.arvConfidence];
  const margin = m.flipProfit != null && m.arv ? (m.flipProfit / m.arv) * 100 : null;
  // Until the remarks have been read the rehab is a guess, so the profit counts for less.
  const known = p.grade || p.rehabPlan || p.overrides.rehab != null ? 1 : 0.7;
  const flipPts = margin == null ? 0 : 60 * ramp(margin, -5, 20) * trust * known;
  const rentPts = m.capRate == null ? 0 : 60 * (0.55 * ramp(m.capRate, 3, 10) + 0.45 * ramp(m.coc ?? 0, -3, 12)) * 0.95;
  const best = flipPts >= rentPts;
  parts.push({ label: best ? 'Flip numbers' : 'Rental numbers', points: Math.max(flipPts, rentPts), max: 60, note: !priced ? 'No price published yet' : best ? `${(margin ?? 0).toFixed(0)}% margin on resale value, ${m.arvConfidence} confidence${known < 1 ? ', condition not known yet' : ''}` : `${m.capRate!.toFixed(1)}% cap rate, ${(m.coc ?? 0).toFixed(1)}% cash-on-cash` });
  const ratio = p.price && p.sqft && m.areaPpsf ? p.price / p.sqft / m.areaPpsf : null;
  parts.push({ label: 'Price against area', points: ratio == null ? 0 : 15 * ramp(1.02 - ratio, 0, 0.45), max: 15, note: ratio == null ? 'No area figure to compare' : `$${Math.round(p.price! / p.sqft!)} per sq ft against $${Math.round(m.areaPpsf!)} typical` });
  const keys = new Set(p.signals.map((s) => s.key)), why: string[] = [];
  let mot = 0;
  if (p.dom != null && p.dom > 30) { mot += 5 * ramp(p.dom, 30, 120); why.push(`${p.dom} days listed`); }
  if (p.priceCutPct > 1) { mot += 5 * ramp(p.priceCutPct, 0, 12); why.push(`cut ${p.priceCutPct.toFixed(0)}%`); }
  if (['bank_owned', 'foreclosure', 'short_sale', 'auction'].includes(p.saleType)) { mot += 5; why.push('distressed sale'); }
  for (const [k, n, l] of [['motivated', 4, 'motivated wording'], ['estate', 4, 'estate'], ['relocating', 2, 'life event'], ['vacant', 2, 'vacant'], ['cash', 3, 'cash only']] as const) if (keys.has(k)) { mot += n; why.push(l); }
  parts.push({ label: 'Seller motivation', points: Math.min(15, mot), max: 15, note: why.join(', ') || 'Nothing notable' });
  const ups = p.signals.filter((s) => s.group === 'upside');
  const land = p.type === 'house' && (p.lotAcres ?? 0) >= 0.5 ? 2 : 0;
  parts.push({ label: 'Upside', points: Math.min(10, ups.length * 4 + land), max: 10, note: ups.map((s) => s.label.toLowerCase()).join(', ') || 'None mentioned' });
  const risks = p.signals.filter((s) => s.group === 'risk' && s.key !== 'old_wiring'), w = risks.reduce((s, x) => s + (x.key === 'land_lease' ? 15 : x.key === 'title' || x.key === 'no_interior' ? 6 : 3), 0) + (p.flood?.high ? 8 : 0) + (p.priceKind === 'opening_bid' || p.priceKind === 'current_bid' ? 5 : 0);
  if (w) parts.push({ label: 'Risk', points: -Math.min(25, w), max: 0, note: [...risks.map((s) => s.label.toLowerCase()), p.flood?.high ? 'FEMA flood zone' : '', p.priceKind.endsWith('bid') ? 'final auction price unknown' : ''].filter(Boolean).join(', ') });
  return parts;
}

/** Re-grades and re-scores everything, or just the given properties. Yields to the event loop so the site stays responsive. */
export async function analyze(ids?: Iterable<number>) {
  const targets = ids ? [...ids].map((i) => props().get(i)).filter((p): p is Property => !!p) : [...props().values()];
  const ix = buildIndex();
  const grade = (p: Property) => {
    const area = ix.ppsf.get(`${p.zip}:${group(p.type)}`);
    return readCondition({ description: p.description, remarks: p.remarks, yearBuilt: p.yearBuilt, saleType: p.saleType, type: p.type, isNew: p.saleType === 'new_construction', ppsfRatio: p.price && p.sqft && area && p.priceKind === 'list' ? p.price / p.sqft / area : null });
  };
  // Grades first: comps are chosen by condition, so every neighbour needs one before anything is valued.
  for (let i = 0; i < targets.length; i += 400) {
    const slice = targets.slice(i, i + 400);
    tx(() => { for (const p of slice) { const c = grade(p); Object.assign(p, { grade: c.grade, conditionScore: c.score, signals: c.signals, statedRent: c.statedRent }); run('UPDATE properties SET grade = ?, condition_score = ?, signals = ?, stated_rent = ? WHERE id = ?', c.grade, c.score, JSON.stringify(c.signals), c.statedRent, p.id); } });
    await new Promise((r) => setImmediate(r));
  }
  for (let i = 0; i < targets.length; i += 200) {
    const slice = targets.slice(i, i + 200);
    tx(() => { for (const p of slice) { p.metrics = measure(p, ix); run('UPDATE properties SET metrics = ? WHERE id = ?', JSON.stringify(p.metrics), p.id); } });
    await new Promise((r) => setImmediate(r));
  }
  refresh(targets.length > 2000 ? [] : targets.map((p) => p.id));
}
