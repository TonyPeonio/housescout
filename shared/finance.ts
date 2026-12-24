// All deal maths lives here. Pure functions: the server uses them to rank listings, the browser for live what-if edits.
import type { Assumptions, PriceKind, Property, RehabRates } from './types.ts';

export const DEFAULT_ASSUMPTIONS: Assumptions = {
  closingBuyPct: 2, inspection: 600, auctionBidUpPct: 30, buyersPremiumPct: 5,
  flipFinancing: 'hard_money', hmLtvPct: 85, hmRehabPct: 100, hmRate: 11, hmPoints: 2,
  holdMonths: 5, autoHold: true,
  sellAgentPct: 5, sellClosingPct: 1.5, stagingCost: 2000,
  contingencyPct: 10, utilitiesMonthly: 300, insurancePct: 0.8,
  maoRulePct: 70, minProfit: 30000, minProfitPctArv: 12,
  selfPerformDiscountPct: 0,
  downPct: 25, mortgageRate: null, rateSpread: 0.75, termYears: 30,
  vacancyPct: 6, mgmtPct: 8, maintenancePct: 7, capexPct: 6,
  rentalInsurancePct: 0.6, landlordUtilities: 0, otherIncome: 0,
  taxPctFallback: 1.3, rentAdjustPct: 0, condoHoaMonthly: 350, rentReadyRehabPct: 65,
  refiLtvPct: 75, refiRateSpread: 0.75, refiClosingPct: 2.5, refiMonths: 6,
  appreciationPct: 3, rentGrowthPct: 3, expenseGrowthPct: 3, holdYears: 10,
  askToSalePct: 97, compRadiusMiles: 1.5, compSqftPct: 25, compYearSpan: 25,
};

/** Dollars per square foot by condition, at contractor-retail pricing. Editable in Settings. */
export const DEFAULT_REHAB_RATES: RehabRates = { gut: 95, heavy: 62, dated: 38, average: 20, updated: 7, turnkey: 2 };

export interface DealInput {
  price: number; arv: number | null; rent: number | null; rehab: number; units: number;
  taxesAnnual: number | null; hoaMonthly: number | null; insuranceAnnual?: number | null;
}

const pct = (n: number) => n / 100;

/** What the house will really cost to win. A list price stands; an opening bid is only where the bidding starts. */
export function basisPrice(price: number | null, kind: PriceKind, a: Pick<Assumptions, 'auctionBidUpPct' | 'buyersPremiumPct'>): number | null {
  if (price == null) return null;
  if (kind !== 'opening_bid' && kind !== 'current_bid') return price;
  const up = kind === 'opening_bid' ? a.auctionBidUpPct : a.auctionBidUpPct / 2;
  return Math.round(price * (1 + pct(up)) * (1 + pct(a.buyersPremiumPct)));
}

/** Condos always charge something, so a missing fee is filled in rather than read as zero. */
export function hoaOf(p: Pick<Property, 'type' | 'hoaMonthly' | 'overrides'>, a: Assumptions): { hoa: number | null; assumed: boolean } {
  const known = p.overrides.hoa ?? p.hoaMonthly;
  if (known != null) return { hoa: known, assumed: false };
  if (p.type === 'condo') return { hoa: a.condoHoaMonthly, assumed: true };
  if (p.type === 'townhouse') return { hoa: Math.round(a.condoHoaMonthly / 2), assumed: true };
  return { hoa: null, assumed: false };
}

export function monthlyPayment(principal: number, annualRatePct: number, years: number): number {
  if (principal <= 0) return 0;
  const r = annualRatePct / 1200, n = years * 12;
  return r === 0 ? principal / n : (principal * r) / (1 - Math.pow(1 + r, -n));
}

export function loanBalance(principal: number, annualRatePct: number, years: number, monthsPaid: number): number {
  const r = annualRatePct / 1200, n = years * 12;
  if (principal <= 0 || monthsPaid >= n) return 0;
  if (r === 0) return principal * (1 - monthsPaid / n);
  return (principal * (Math.pow(1 + r, n) - Math.pow(1 + r, monthsPaid))) / (Math.pow(1 + r, n) - 1);
}

export const rentalRate = (a: Assumptions, marketRate: number) => a.mortgageRate ?? marketRate + a.rateSpread;

/** Bigger jobs take longer: a month to close and pull permits, a month per $25k of work, two months to sell. */
export function holdMonthsFor(a: Assumptions, rehab: number): number {
  if (!a.autoHold) return a.holdMonths;
  return Math.min(14, Math.max(3, Math.round((3 + rehab / 25000) * 2) / 2));
}

export interface FlipResult {
  price: number; arv: number; rehab: number; contingency: number; holdMonths: number;
  buyClosing: number; loan: number; points: number; interest: number;
  taxes: number; insurance: number; utilities: number; hoa: number; holding: number;
  selling: number; totalCost: number; profit: number; cashIn: number;
  roi: number | null; annualRoi: number | null; marginPct: number; pctOfArv: number;
  /** 70% rule price. */
  mao70: number;
  /** Highest price that still clears the profit target after every modelled cost. */
  mao: number;
  breakEvenArv: number;
}

export function flip(d: DealInput, a: Assumptions): FlipResult | null {
  if (!d.arv || d.arv <= 0) return null;
  const target = Math.max(a.minProfit, d.arv * pct(a.minProfitPctArv));
  // Profit only falls as price rises, so bisect for the break point.
  let lo = 0, hi = flipAt(0, d, a).profit < target ? 0 : d.arv * 1.2;
  for (let i = 0; i < 40 && hi - lo > 20; i++) {
    const m = (lo + hi) / 2;
    if (flipAt(m, d, a).profit >= target) lo = m; else hi = m;
  }
  return {
    ...flipAt(d.price, d, a),
    mao: Math.floor(lo / 100) * 100,
    mao70: Math.max(0, Math.round(d.arv * pct(a.maoRulePct) - d.rehab)),
  };
}

function flipAt(price: number, d: DealInput, a: Assumptions): FlipResult {
  const arv = d.arv!;
  const contingency = d.rehab * pct(a.contingencyPct);
  const work = d.rehab + contingency;
  const hold = holdMonthsFor(a, d.rehab);
  const buyClosing = price * pct(a.closingBuyPct) + a.inspection;
  const hm = a.flipFinancing === 'hard_money';
  const purchaseLoan = hm ? price * pct(a.hmLtvPct) : 0;
  const rehabLoan = hm ? work * pct(a.hmRehabPct) : 0;
  const loan = purchaseLoan + rehabLoan;
  const points = loan * pct(a.hmPoints);
  // Rehab money is drawn as work completes, so it carries interest for roughly 60% of the hold.
  const interest = (purchaseLoan + rehabLoan * 0.6) * hold * (a.hmRate / 1200);
  const taxes = ((d.taxesAnnual ?? price * pct(a.taxPctFallback)) / 12) * hold;
  const insurance = ((d.insuranceAnnual ?? Math.max(price, arv * 0.6) * pct(a.insurancePct)) / 12) * hold;
  const utilities = a.utilitiesMonthly * hold;
  const hoa = (d.hoaMonthly ?? 0) * hold;
  const holding = interest + taxes + insurance + utilities + hoa;
  const sellPct = pct(a.sellAgentPct + a.sellClosingPct);
  const selling = arv * sellPct + a.stagingCost;
  const totalCost = price + buyClosing + work + points + holding + selling;
  const profit = arv - totalCost;
  const cashIn = price - purchaseLoan + buyClosing + points + (work - rehabLoan) + holding;
  const roi = cashIn > 0 ? (profit / cashIn) * 100 : null;
  return {
    price, arv, rehab: d.rehab, contingency, holdMonths: hold, buyClosing, loan, points, interest,
    taxes, insurance, utilities, hoa, holding, selling, totalCost, profit, cashIn,
    roi, annualRoi: roi == null ? null : (roi * 12) / hold,
    marginPct: (profit / arv) * 100, pctOfArv: ((price + d.rehab) / arv) * 100,
    mao: 0, mao70: 0,
    breakEvenArv: (totalCost - arv * sellPct) / (1 - sellPct),
  };
}

export interface RentalResult {
  price: number; rehab: number; allIn: number; grossRent: number; vacancy: number; egi: number;
  taxes: number; insurance: number; mgmt: number; maintenance: number; capex: number; hoa: number; utilities: number;
  opex: number; noi: number; capRate: number; loan: number; rate: number; debtService: number;
  cashFlowMonthly: number; cashIn: number; coc: number | null; dscr: number | null; grm: number; rentToPrice: number;
  breakEvenOccupancy: number; expenseRatio: number;
}

export function rental(d: DealInput, a: Assumptions, marketRate: number): RentalResult | null {
  if (!d.rent || d.rent <= 0 || d.price <= 0) return null;
  const rehab = d.rehab * pct(a.rentReadyRehabPct);
  const work = rehab * (1 + pct(a.contingencyPct));
  const closing = d.price * pct(a.closingBuyPct) + a.inspection;
  const allIn = d.price + work + closing;
  const grossRent = (d.rent + a.otherIncome) * 12;
  const vacancy = grossRent * pct(a.vacancyPct);
  const egi = grossRent - vacancy;
  const taxes = d.taxesAnnual ?? d.price * pct(a.taxPctFallback);
  const insurance = d.insuranceAnnual ?? Math.max(allIn, 60000) * pct(a.rentalInsurancePct);
  const mgmt = egi * pct(a.mgmtPct);
  const maintenance = grossRent * pct(a.maintenancePct);
  const capex = grossRent * pct(a.capexPct);
  const hoa = (d.hoaMonthly ?? 0) * 12;
  const utilities = a.landlordUtilities * 12;
  const opex = taxes + insurance + mgmt + maintenance + capex + hoa + utilities;
  const noi = egi - opex;
  const loan = d.price * (1 - pct(a.downPct));
  const rate = rentalRate(a, marketRate);
  const debtService = monthlyPayment(loan, rate, a.termYears) * 12;
  const cashIn = d.price - loan + work + closing;
  const cf = noi - debtService;
  return {
    price: d.price, rehab, allIn, grossRent, vacancy, egi, taxes, insurance, mgmt, maintenance, capex, hoa, utilities,
    opex, noi, capRate: (noi / allIn) * 100, loan, rate, debtService,
    cashFlowMonthly: cf / 12, cashIn,
    coc: cashIn > 0 ? (cf / cashIn) * 100 : null,
    dscr: debtService > 0 ? noi / debtService : null,
    grm: d.price / grossRent, rentToPrice: (d.rent / allIn) * 100,
    breakEvenOccupancy: ((opex + debtService) / grossRent) * 100,
    expenseRatio: (opex / egi) * 100,
  };
}

export interface BrrrrResult {
  allIn: number; carry: number; refiLoan: number; refiCosts: number; cashOut: number; cashLeft: number; rate: number;
  debtService: number; noi: number; cashFlowMonthly: number; coc: number | null; dscr: number | null;
  equity: number; infinite: boolean;
}

/** Buy with short-term money, renovate, rent, then refinance at a share of the after-repair value. */
export function brrrr(d: DealInput, a: Assumptions, marketRate: number): BrrrrResult | null {
  if (!d.arv || !d.rent || d.price <= 0) return null;
  const work = d.rehab * (1 + pct(a.contingencyPct));
  const closing = d.price * pct(a.closingBuyPct) + a.inspection;
  const taxes = d.taxesAnnual ?? d.price * pct(a.taxPctFallback);
  const insurance = d.insuranceAnnual ?? Math.max(d.price + work, 60000) * pct(a.rentalInsurancePct);
  const hm = a.flipFinancing === 'hard_money';
  const purchaseLoan = hm ? d.price * pct(a.hmLtvPct) : 0;
  const rehabLoan = hm ? work * pct(a.hmRehabPct) : 0;
  const carry = ((taxes + insurance) / 12 + a.utilitiesMonthly + (d.hoaMonthly ?? 0)) * a.refiMonths
    + (purchaseLoan + rehabLoan * 0.6) * (a.hmRate / 1200) * a.refiMonths
    + (purchaseLoan + rehabLoan) * pct(a.hmPoints);
  const allIn = d.price + work + closing + carry;
  const refiLoan = d.arv * pct(a.refiLtvPct);
  const refiCosts = refiLoan * pct(a.refiClosingPct);
  const cashOut = refiLoan - refiCosts;
  const cashLeft = allIn - cashOut;
  const r = rental({ ...d, rehab: 0, taxesAnnual: taxes, insuranceAnnual: insurance }, a, marketRate)!;
  const rate = marketRate + a.refiRateSpread;
  const debtService = monthlyPayment(refiLoan, rate, a.termYears) * 12;
  const cf = r.noi - debtService;
  return {
    allIn, carry, refiLoan, refiCosts, cashOut, cashLeft, rate, debtService, noi: r.noi, cashFlowMonthly: cf / 12,
    coc: cashLeft > 0 ? (cf / cashLeft) * 100 : null,
    dscr: debtService > 0 ? r.noi / debtService : null,
    equity: d.arv - refiLoan, infinite: cashLeft <= 0,
  };
}

export interface HoldYear { year: number; value: number; balance: number; equity: number; noi: number; cashFlow: number; cumulative: number }
export interface HoldResult { years: HoldYear[]; irr: number | null; multiple: number; profit: number }

export function holdProjection(d: DealInput, a: Assumptions, marketRate: number): HoldResult | null {
  const r = rental(d, a, marketRate);
  if (!r) return null;
  // A rent-ready rehab captures only part of the lift to full after-repair value.
  const start = d.arv && d.arv > d.price ? d.price + (d.arv - d.price) * pct(a.rentReadyRehabPct) : d.price;
  const years: HoldYear[] = [], flows = [-r.cashIn];
  let cumulative = 0;
  for (let y = 1; y <= a.holdYears; y++) {
    const noi = r.egi * Math.pow(1 + pct(a.rentGrowthPct), y - 1) - r.opex * Math.pow(1 + pct(a.expenseGrowthPct), y - 1);
    const cashFlow = noi - r.debtService;
    const value = start * Math.pow(1 + pct(a.appreciationPct), y);
    const balance = loanBalance(r.loan, r.rate, a.termYears, y * 12);
    cumulative += cashFlow;
    years.push({ year: y, value, balance, equity: value - balance, noi, cashFlow, cumulative });
    flows.push(cashFlow);
  }
  const last = years.at(-1);
  if (!last) return null;
  flows[flows.length - 1] += last.value * (1 - pct(a.sellAgentPct + a.sellClosingPct)) - last.balance;
  const back = flows.slice(1).reduce((s, x) => s + x, 0);
  return { years, irr: irr(flows), multiple: r.cashIn > 0 ? back / r.cashIn : 0, profit: back - r.cashIn };
}

export function irr(flows: number[]): number | null {
  const npv = (r: number) => flows.reduce((s, f, i) => s + f / Math.pow(1 + r, i), 0);
  let lo = -0.95, hi = 5;
  if (npv(lo) * npv(hi) > 0) return null;
  for (let i = 0; i < 100; i++) {
    const m = (lo + hi) / 2;
    if (npv(lo) * npv(m) <= 0) hi = m; else lo = m;
  }
  return ((lo + hi) / 2) * 100;
}

/** Highest purchase price at which the rental still reaches a cash-on-cash target. */
export function maxRentalPrice(d: DealInput, a: Assumptions, marketRate: number, targetCoc: number): number | null {
  if (!d.rent) return null;
  const ok = (p: number) => (rental({ ...d, price: p }, a, marketRate)?.coc ?? -999) >= targetCoc;
  let lo = 1000, hi = 5_000_000;
  if (!ok(lo)) return 0;
  for (let i = 0; i < 50 && hi - lo > 50; i++) {
    const m = (lo + hi) / 2;
    if (ok(m)) lo = m; else hi = m;
  }
  return Math.floor(lo / 100) * 100;
}
