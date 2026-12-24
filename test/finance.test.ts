import assert from 'node:assert/strict';
import { test } from 'node:test';
import { basisPrice, brrrr, DEFAULT_ASSUMPTIONS, flip, hoaOf, holdMonthsFor, holdProjection, irr, loanBalance, maxRentalPrice, monthlyPayment, rental, type DealInput } from '../shared/finance.ts';
import { DEFAULT_COST_BOOK, evalQty, planTotal, sizeGuess, suggestPlan } from '../shared/rehab.ts';
import type { Assumptions } from '../shared/types.ts';

const near = (a: number | null, b: number, by = 0.5) => assert.ok(a != null && Math.abs(a - b) <= by, `${a} is not within ${by} of ${b}`);
/** Round numbers so every expected value below can be checked by hand. */
const A: Assumptions = {
  ...DEFAULT_ASSUMPTIONS, closingBuyPct: 2, inspection: 0, flipFinancing: 'cash', autoHold: false, holdMonths: 6, contingencyPct: 10, utilitiesMonthly: 200, insurancePct: 1,
  sellAgentPct: 5, sellClosingPct: 1, stagingCost: 1000, minProfit: 30000, minProfitPctArv: 0, maoRulePct: 70,
  downPct: 25, mortgageRate: 6, termYears: 30, vacancyPct: 5, mgmtPct: 10, maintenancePct: 5, capexPct: 5, rentalInsurancePct: 1, rentReadyRehabPct: 100, taxPctFallback: 1.2,
};
const D: DealInput = { price: 100_000, arv: 200_000, rent: 1500, rehab: 30_000, units: 1, taxesAnnual: 2400, hoaMonthly: 0, insuranceAnnual: 1200 };

test('mortgage payment and balance match standard tables', () => {
  near(monthlyPayment(100_000, 6, 30), 599.55, 0.01);
  near(monthlyPayment(12_000, 0, 1), 1000, 0.001);
  near(loanBalance(100_000, 6, 30, 120), 83_685.72, 1);
  assert.equal(loanBalance(100_000, 6, 30, 360), 0);
});

test('a cash flip adds up line by line', () => {
  const f = flip(D, A)!;
  near(f.buyClosing, 2000); near(f.contingency, 3000); near(f.taxes, 1200); near(f.insurance, 600); near(f.utilities, 1200);
  near(f.selling, 13_000);
  near(f.totalCost, 100_000 + 2000 + 33_000 + 3000 + 13_000);
  near(f.profit, 49_000);
  near(f.cashIn, 138_000);
  near(f.roi, (49_000 / 138_000) * 100, 0.01);
  near(f.annualRoi, (49_000 / 138_000) * 200, 0.01);
  assert.equal(f.mao70, 110_000);
});

test('max offer is the last price that still clears the profit target', () => {
  for (const a of [A, { ...A, flipFinancing: 'hard_money' as const }, DEFAULT_ASSUMPTIONS]) {
    const mao = flip(D, a)!.mao, target = Math.max(a.minProfit, D.arv! * a.minProfitPctArv / 100);
    assert.ok(flip({ ...D, price: mao }, a)!.profit >= target);
    assert.ok(flip({ ...D, price: mao + 250 }, a)!.profit < target);
  }
  assert.equal(flip({ ...D, arv: 40_000 }, A)!.mao, 0);
});

test('selling at the break-even value leaves no profit', () => {
  const f = flip(D, A)!;
  near(flip({ ...D, arv: f.breakEvenArv }, A)!.profit, 0, 1);
});

test('hard money costs points and interest but frees up cash', () => {
  const cash = flip(D, A)!, hm = flip(D, { ...A, flipFinancing: 'hard_money', hmLtvPct: 80, hmRehabPct: 100, hmRate: 12, hmPoints: 2 })!;
  near(hm.loan, 113_000); near(hm.points, 2260);
  near(hm.interest, (80_000 + 33_000 * 0.6) * 0.06, 1);
  assert.ok(hm.profit < cash.profit && hm.cashIn < cash.cashIn);
});

test('a rental adds up line by line', () => {
  const r = rental(D, A, 7)!;
  near(r.egi, 17_100); near(r.mgmt, 1710);
  near(r.opex, 2400 + 1200 + 1710 + 900 + 900);
  near(r.noi, 9990);
  near(r.allIn, 135_000);
  near(r.capRate, 7.4, 0.01);
  near(r.debtService, monthlyPayment(75_000, 6, 30) * 12, 0.01);
  near(r.cashFlowMonthly, (9990 - 5395.95) / 12, 0.1);
  near(r.cashIn, 60_000);
  near(r.coc, ((9990 - 5395.95) / 60_000) * 100, 0.01);
  near(r.dscr, 9990 / 5395.95, 0.001);
  assert.equal(rental({ ...D, rent: null }, A, 7), null);
});

test('the investor rate follows the market unless it is set', () => {
  assert.equal(rental(D, { ...A, mortgageRate: null, rateSpread: 0.75 }, 7)!.rate, 7.75);
  assert.equal(rental(D, A, 7)!.rate, 6);
});

test('BRRRR cash left is everything in, less the refinance proceeds', () => {
  const b = brrrr(D, { ...A, refiLtvPct: 75, refiClosingPct: 2, refiMonths: 6 }, 7)!;
  near(b.refiLoan, 150_000); near(b.refiCosts, 3000);
  near(b.carry, (300 + 200) * 6);
  near(b.allIn, 100_000 + 33_000 + 2000 + 3000);
  near(b.cashLeft, 138_000 - 147_000);
  assert.ok(b.infinite && b.coc === null);
});

test('IRR and the long hold agree with first principles', () => {
  near(irr([-100, 110]), 10, 0.001);
  near(irr([-1000, 0, 0, 1331]), 10, 0.001);
  assert.equal(irr([-100, -5]), null);
  const h = holdProjection(D, { ...A, holdYears: 5 }, 7)!;
  assert.equal(h.years.length, 5);
  near(h.years[4].balance, loanBalance(75_000, 6, 30, 60), 0.01);
  near(h.years[2].cumulative, h.years.slice(0, 3).reduce((s, y) => s + y.cashFlow, 0), 0.01);
});

test('the most to pay for a target return really hits it', () => {
  const p = maxRentalPrice(D, A, 7, 10)!;
  assert.ok(rental({ ...D, price: p }, A, 7)!.coc! >= 10);
  assert.ok(rental({ ...D, price: p + 500 }, A, 7)!.coc! < 10);
});

test('auction bids are lifted to a realistic price and condo fees are never read as zero', () => {
  const a = { auctionBidUpPct: 30, buyersPremiumPct: 5 };
  assert.equal(basisPrice(100_000, 'opening_bid', a), 136_500);
  assert.equal(basisPrice(100_000, 'current_bid', a), 120_750);
  assert.equal(basisPrice(100_000, 'list', a), 100_000);
  assert.equal(basisPrice(null, 'none', a), null);
  assert.deepEqual(hoaOf({ type: 'condo', hoaMonthly: null, overrides: {} }, A), { hoa: 350, assumed: true });
  assert.deepEqual(hoaOf({ type: 'condo', hoaMonthly: 210, overrides: {} }, A), { hoa: 210, assumed: false });
  assert.deepEqual(hoaOf({ type: 'condo', hoaMonthly: 210, overrides: { hoa: 0 } }, A), { hoa: 0, assumed: false });
  assert.equal(hoaOf({ type: 'house', hoaMonthly: null, overrides: {} }, A).hoa, null);
});

test('holding time grows with the job, within limits', () => {
  const a = { ...A, autoHold: true };
  assert.equal(holdMonthsFor(a, 0), 3); assert.equal(holdMonthsFor(a, 50_000), 5); assert.equal(holdMonthsFor(a, 900_000), 14);
});

test('cost book quantities are read as arithmetic only', () => {
  const d = { sqft: 1500, beds: 3, baths: 2, stories: 2, units: 1 };
  assert.equal(evalQty('sqft*0.3', d), 450);
  assert.equal(evalQty('baths + 1', d), 3);
  assert.equal(evalQty('2*(beds+1)', d), 8);
  for (const bad of ['process.exit()', 'sqft;1', 'constructor', '(2', '']) assert.equal(evalQty(bad, d), 0, bad);
  assert.equal(sizeGuess({ units: 2 }), 2000);
});

test('worse condition never gets a cheaper plan', () => {
  const d = { sqft: 1500, beds: 3, baths: 2, stories: 2, units: 1 };
  const cost = (['turnkey', 'updated', 'average', 'dated', 'heavy', 'gut'] as const).map((g) => planTotal(suggestPlan(DEFAULT_COST_BOOK, g, [], d), { selfPerformDiscountPct: 0 }));
  for (let i = 1; i < cost.length; i++) assert.ok(cost[i] >= cost[i - 1], cost.join(' '));
  const roof = planTotal(suggestPlan(DEFAULT_COST_BOOK, 'average', ['roof_bad'], d), { selfPerformDiscountPct: 0 });
  assert.ok(roof > cost[2]);
  near(planTotal(suggestPlan(DEFAULT_COST_BOOK, 'heavy', [], d), { selfPerformDiscountPct: 20 }), cost[4] * 0.8, 150);
});
