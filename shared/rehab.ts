// Rehab cost book: line items with quantity formulas driven by the size of the house.
import type { Assumptions, CostItem, Grade, RehabLine } from './types.ts';

/** `qty` is arithmetic over sqft, beds, baths, stories, units, footprint and perimeter. Costs are installed prices. */
export const DEFAULT_COST_BOOK: CostItem[] = [
  { key: 'demo', group: 'Site and demo', label: 'Demo and dumpsters', unit: 'sq ft', cost: 3.5, qty: 'sqft' },
  { key: 'permits', group: 'Site and demo', label: 'Permits and plans', unit: 'job', cost: 2200, qty: '1' },
  { key: 'landscape', group: 'Site and demo', label: 'Landscaping and cleanup', unit: 'job', cost: 3000, qty: '1' },
  { key: 'foundation', group: 'Structure', label: 'Foundation repair', unit: 'job', cost: 14000, qty: '1' },
  { key: 'waterproof', group: 'Structure', label: 'Basement waterproofing', unit: 'lin ft', cost: 85, qty: 'perimeter' },
  { key: 'framing', group: 'Structure', label: 'Framing and layout changes', unit: 'sq ft', cost: 9, qty: 'sqft*0.3' },
  { key: 'roof', group: 'Exterior', label: 'Roof, tear-off and asphalt', unit: 'square', cost: 575, qty: 'footprint*1.3/100' },
  { key: 'siding', group: 'Exterior', label: 'Vinyl siding', unit: 'sq ft', cost: 7.5, qty: 'perimeter*9*stories*0.85' },
  { key: 'windows', group: 'Exterior', label: 'Windows', unit: 'each', cost: 650, qty: 'sqft/110' },
  { key: 'extdoors', group: 'Exterior', label: 'Exterior doors', unit: 'each', cost: 1100, qty: '2' },
  { key: 'gutters', group: 'Exterior', label: 'Gutters', unit: 'lin ft', cost: 11, qty: 'perimeter' },
  { key: 'extpaint', group: 'Exterior', label: 'Exterior paint', unit: 'sq ft', cost: 2.4, qty: 'perimeter*9*stories' },
  { key: 'deck', group: 'Exterior', label: 'Deck or porch', unit: 'sq ft', cost: 38, qty: '160' },
  { key: 'driveway', group: 'Exterior', label: 'Driveway and walks', unit: 'sq ft', cost: 9, qty: '600' },
  { key: 'hvac', group: 'Systems', label: 'Furnace and A/C', unit: 'system', cost: 11500, qty: 'units' },
  { key: 'electrical', group: 'Systems', label: 'Full rewire', unit: 'sq ft', cost: 7.5, qty: 'sqft' },
  { key: 'panel', group: 'Systems', label: '200A panel', unit: 'each', cost: 2800, qty: 'units' },
  { key: 'plumbing', group: 'Systems', label: 'Repipe', unit: 'sq ft', cost: 5.5, qty: 'sqft' },
  { key: 'sewer', group: 'Systems', label: 'Sewer line', unit: 'job', cost: 7500, qty: '1' },
  { key: 'waterheater', group: 'Systems', label: 'Water heater', unit: 'each', cost: 1700, qty: 'units' },
  { key: 'insulation', group: 'Interior', label: 'Insulation', unit: 'sq ft', cost: 1.9, qty: 'sqft' },
  { key: 'drywall', group: 'Interior', label: 'Drywall', unit: 'sq ft', cost: 7, qty: 'sqft' },
  { key: 'paint', group: 'Interior', label: 'Interior paint', unit: 'sq ft', cost: 3.2, qty: 'sqft' },
  { key: 'trim', group: 'Interior', label: 'Trim and interior doors', unit: 'sq ft', cost: 3.6, qty: 'sqft' },
  { key: 'lvp', group: 'Interior', label: 'LVP flooring', unit: 'sq ft', cost: 6, qty: 'sqft*0.7' },
  { key: 'refinish', group: 'Interior', label: 'Refinish hardwood', unit: 'sq ft', cost: 4.75, qty: 'sqft*0.5' },
  { key: 'carpet', group: 'Interior', label: 'Carpet', unit: 'sq ft', cost: 3.6, qty: 'beds*140' },
  { key: 'lighting', group: 'Interior', label: 'Lights and fixtures', unit: 'sq ft', cost: 1.6, qty: 'sqft' },
  { key: 'kitchen', group: 'Kitchen and bath', label: 'Kitchen remodel', unit: 'each', cost: 19500, qty: 'units' },
  { key: 'kitchenlite', group: 'Kitchen and bath', label: 'Kitchen refresh', unit: 'each', cost: 7500, qty: 'units' },
  { key: 'appliances', group: 'Kitchen and bath', label: 'Appliance package', unit: 'each', cost: 3200, qty: 'units' },
  { key: 'bath', group: 'Kitchen and bath', label: 'Bathroom remodel', unit: 'each', cost: 9500, qty: 'baths' },
  { key: 'bathlite', group: 'Kitchen and bath', label: 'Bathroom refresh', unit: 'each', cost: 3200, qty: 'baths' },
  { key: 'basementfin', group: 'Value add', label: 'Finish basement', unit: 'sq ft', cost: 42, qty: 'footprint*0.6' },
  { key: 'addbath', group: 'Value add', label: 'Add a bathroom', unit: 'each', cost: 17000, qty: '1' },
  { key: 'mold', group: 'Hazards', label: 'Mold remediation', unit: 'job', cost: 4500, qty: '1' },
  { key: 'asbestos', group: 'Hazards', label: 'Asbestos or lead abatement', unit: 'job', cost: 6500, qty: '1' },
];

const SCOPE: Record<Grade, string[]> = {
  turnkey: ['landscape'],
  updated: ['landscape', 'paint'],
  average: ['landscape', 'paint', 'lvp', 'lighting', 'kitchenlite', 'bathlite'],
  dated: ['demo', 'landscape', 'paint', 'lvp', 'trim', 'lighting', 'kitchen', 'appliances', 'bath'],
  heavy: ['demo', 'permits', 'landscape', 'paint', 'lvp', 'trim', 'lighting', 'kitchen', 'appliances', 'bath', 'roof', 'windows', 'hvac', 'panel', 'waterheater'],
  gut: ['demo', 'permits', 'landscape', 'framing', 'roof', 'siding', 'windows', 'extdoors', 'gutters', 'hvac', 'electrical', 'panel', 'plumbing', 'waterheater', 'insulation', 'drywall', 'paint', 'trim', 'lvp', 'lighting', 'kitchen', 'appliances', 'bath'],
};
/** Problems named in the listing add their line items; work already done removes them. */
const SIGNAL_ADDS: Record<string, string[]> = {
  foundation: ['foundation'], roof_bad: ['roof'], water: ['waterproof', 'mold'], mold: ['mold'],
  fire: ['demo', 'framing', 'electrical', 'drywall'], hazard: ['asbestos'], old_wiring: ['electrical', 'panel'], mechanicals_bad: ['hvac', 'waterheater'],
};
const SIGNAL_REMOVES: Record<string, string[]> = {
  new_roof: ['roof'], new_hvac: ['hvac'], new_windows: ['windows'], new_kitchen: ['kitchen', 'kitchenlite', 'appliances'], new_bath: ['bath', 'bathlite'],
};

export interface Dims { sqft: number | null; beds: number | null; baths: number | null; stories: number | null; units: number }

/** Stand-in when a listing gives no size: a typical small house, or a two-bed flat per unit. */
export const sizeGuess = (d: { units: number }) => (d.units > 1 ? d.units * 1000 : 1400);

export function evalQty(formula: string, d: Dims): number {
  const sqft = d.sqft ?? sizeGuess(d), stories = Math.max(1, d.stories ?? 1.5), footprint = sqft / stories;
  const vars: Record<string, number> = {
    sqft, beds: d.beds ?? 3, baths: Math.max(1, d.baths ?? 1), stories, units: Math.max(1, d.units), footprint,
    perimeter: 4 * Math.sqrt(footprint) * 1.08,
  };
  if (/[^\w\s.+\-*/()]/.test(formula)) return 0;
  const toks = formula.match(/[a-z_]+|\d+\.?\d*|[-+*/()]/gi) ?? [];
  // A typo gives nothing at all, never a half-read number.
  let i = 0, bad = false;
  const atom = (): number => {
    const t = toks[i++];
    if (t === '(') { const v = sum(); if (toks[i++] !== ')') bad = true; return v; }
    if (t === '-') return -atom();
    const n = t == null ? undefined : /^[a-z_]/i.test(t) ? (Object.hasOwn(vars, t.toLowerCase()) ? vars[t.toLowerCase()] : undefined) : Number(t);
    if (n == null || Number.isNaN(n)) { bad = true; return 0; }
    return n;
  };
  const prod = (): number => {
    let v = atom();
    while (toks[i] === '*' || toks[i] === '/') { const op = toks[i++], r = atom(); v = op === '*' ? v * r : r ? v / r : 0; }
    return v;
  };
  const sum = (): number => {
    let v = prod();
    while (toks[i] === '+' || toks[i] === '-') { const op = toks[i++], r = prod(); v = op === '+' ? v + r : v - r; }
    return v;
  };
  const v = sum();
  return !bad && i === toks.length && Number.isFinite(v) ? Math.max(0, v) : 0;
}

const roundQty = (n: number) => (n >= 20 ? Math.round(n) : Math.round(n * 2) / 2);

export function suggestPlan(book: CostItem[], grade: Grade | null, signals: string[], d: Dims): RehabLine[] {
  const on = new Set(SCOPE[grade ?? 'average']);
  for (const s of signals) for (const k of SIGNAL_ADDS[s] ?? []) on.add(k);
  for (const s of signals) for (const k of SIGNAL_REMOVES[s] ?? []) on.delete(k);
  return book.map((b) => ({
    key: b.key, label: b.label, group: b.group, unit: b.unit, qty: roundQty(evalQty(b.qty, d)), unitCost: b.cost, on: on.has(b.key),
  }));
}

export const planTotal = (plan: RehabLine[], a: Pick<Assumptions, 'selfPerformDiscountPct'>) =>
  Math.round(plan.reduce((s, l) => s + (l.on ? l.qty * l.unitCost : 0), 0) * (1 - a.selfPerformDiscountPct / 100));
