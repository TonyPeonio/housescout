// Types shared by the server and the web app.

export type PropType = 'house' | 'townhouse' | 'condo' | 'multi' | 'manufactured' | 'land' | 'other';
export type SaleType = 'standard' | 'foreclosure' | 'bank_owned' | 'auction' | 'short_sale' | 'fsbo' | 'new_construction';
export type Status = 'active' | 'coming_soon' | 'pending' | 'off_market' | 'sold' | 'not_listed';
export type Grade = 'gut' | 'heavy' | 'dated' | 'average' | 'updated' | 'turnkey';
export type PriceKind = 'list' | 'opening_bid' | 'current_bid' | 'none';

export type LocationSpec =
  | { kind: 'city'; name: string; state: string }
  | { kind: 'county'; name: string; state: string }
  | { kind: 'zip'; zip: string; state: string }
  | { kind: 'state'; state: string }
  | { kind: 'radius'; lat: number; lng: number; miles: number; label: string }
  | { kind: 'polygon'; points: [number, number][]; label: string };

export interface Criteria {
  locations: LocationSpec[];
  excludeLocations: LocationSpec[];
  text?: string;
  types?: PropType[];
  saleTypes?: SaleType[];
  statuses?: Status[];
  grades?: Grade[];
  sources?: string[];
  priceMin?: number; priceMax?: number;
  ppsfMin?: number; ppsfMax?: number;
  bedsMin?: number; bedsMax?: number;
  bathsMin?: number; bathsMax?: number;
  unitsMin?: number;
  sqftMin?: number; sqftMax?: number;
  /** Lot size in acres. */
  lotMin?: number; lotMax?: number;
  yearMin?: number; yearMax?: number;
  storiesMin?: number; storiesMax?: number;
  garageMin?: number;
  basement?: 'yes' | 'no';
  hoa?: 'none';
  hoaMax?: number;
  taxMax?: number;
  domMin?: number; domMax?: number;
  newWithinDays?: number;
  priceCutMinPct?: number;
  priceCutsMin?: number;
  photosMin?: number;
  keywordsAny?: string[];
  keywordsAll?: string[];
  keywordsNone?: string[];
  signalsAny?: string[];
  signalsNone?: string[];
  occupancy?: 'vacant' | 'occupied';
  // Deal maths
  scoreMin?: number;
  profitMin?: number;
  flipRoiMin?: number;
  pctOfArvMax?: number;
  underMaoOnly?: boolean;
  rehabMax?: number;
  capRateMin?: number;
  cashFlowMin?: number;
  cocMin?: number;
  dscrMin?: number;
  rentToPriceMin?: number;
  brrrrCashLeftMax?: number;
  confidenceMin?: 'low' | 'medium' | 'high';
  /** Drop listings whose value for a filtered field is unknown. Off by default so thin listings are not silently lost. */
  strictUnknown?: boolean;
}

export interface NotifyPrefs {
  newMatch: boolean; priceDrop: boolean; statusChange: boolean; backOnMarket: boolean; push: boolean;
}

export interface SavedSearch {
  id: number; name: string; strategy: 'flip' | 'rent' | 'either'; active: boolean; color: string;
  criteria: Criteria; notify: NotifyPrefs; createdAt: string; lastRunAt: string | null;
  matchCount?: number; newCount?: number;
}

export interface Signal {
  key: string; label: string;
  group: 'distress' | 'updated' | 'motivation' | 'upside' | 'risk';
  hit: string;
}

/** What the phrase reader took from a listing's remarks. Published in place of the remarks themselves, which belong to whoever wrote them. */
export interface RemarksRead { signals: Signal[]; rent: number | null; words: string }

export interface ScorePart { label: string; points: number; max: number; note: string }

export interface Metrics {
  arv: number | null; arvLow: number | null; arvHigh: number | null;
  arvMethod: string; arvConfidence: 'none' | 'low' | 'medium' | 'high'; compCount: number;
  rent: number | null; rentMethod: string;
  rehab: number; rehabMethod: string;
  flipProfit: number | null; flipRoi: number | null; flipAnnualRoi: number | null;
  mao: number | null; mao70: number | null; pctOfArv: number | null;
  capRate: number | null; cashFlow: number | null; coc: number | null; dscr: number | null;
  rentToPrice: number | null; grm: number | null;
  brrrrCashLeft: number | null; brrrrCashFlow: number | null;
  score: number; scoreParts: ScorePart[];
  areaPpsf: number | null;
}

export interface Overrides {
  arv?: number; rent?: number; rehab?: number; price?: number; taxes?: number; insurance?: number; hoa?: number; units?: number;
  assumptions?: Partial<Assumptions>;
  excludedComps?: string[];
}

export interface RehabLine {
  key: string; label: string; group: string; unit: string; qty: number; unitCost: number; on: boolean; note?: string;
}

export interface Property {
  id: number; address: string; unit: string | null; city: string; state: string; zip: string; county: string | null;
  lat: number | null; lng: number | null;
  type: PropType; units: number; beds: number | null; baths: number | null; sqft: number | null; lotAcres: number | null;
  yearBuilt: number | null; stories: number | null; garage: number | null; basement: string | null;
  hoaMonthly: number | null; taxesAnnual: number | null; parcel: string | null;
  saleType: SaleType; status: Status; price: number | null; priceKind: PriceKind; origPrice: number | null;
  listDate: string | null; dom: number | null; auctionDate: string | null; occupancy: string | null;
  description: string | null; remarks: RemarksRead | null; photos: string[]; features: Record<string, string>;
  firstSeen: string; lastSeen: string; detailAt: string | null;
  priceCuts: number; priceCutPct: number; lastPriceChangeAt: string | null; lastPriceDelta: number | null;
  grade: Grade | null; conditionScore: number | null; signals: Signal[]; statedRent: number | null;
  metrics: Metrics | null; sources: string[];
  favorite: boolean; favoritedAt: string | null; favoritePrice: number | null; targetPrice: number | null;
  stage: string | null; stageAt: string | null; rating: number | null; hidden: boolean; tags: string[]; seenAt: string | null;
  overrides: Overrides; rehabPlan: RehabLine[] | null;
  flood: { zone: string; subtype: string; high: boolean } | null;
}

export interface Assumptions {
  // Buying
  closingBuyPct: number; inspection: number;
  /** Auctions: how far above the opening bid to assume the hammer falls, and the house's cut on top. */
  auctionBidUpPct: number; buyersPremiumPct: number;
  // Flip
  flipFinancing: 'cash' | 'hard_money';
  hmLtvPct: number; hmRehabPct: number; hmRate: number; hmPoints: number;
  holdMonths: number; autoHold: boolean;
  sellAgentPct: number; sellClosingPct: number; stagingCost: number;
  contingencyPct: number; utilitiesMonthly: number; insurancePct: number;
  maoRulePct: number; minProfit: number; minProfitPctArv: number;
  /** Saved off the cost book for owners who use their own crew. */
  selfPerformDiscountPct: number;
  // Rental
  downPct: number; mortgageRate: number | null; rateSpread: number; termYears: number;
  vacancyPct: number; mgmtPct: number; maintenancePct: number; capexPct: number;
  rentalInsurancePct: number; landlordUtilities: number; otherIncome: number;
  taxPctFallback: number; rentAdjustPct: number;
  /** Used for a condo whose listing gives no fee. Townhouses count half. */
  condoHoaMonthly: number;
  /** Share of a full flip-grade rehab needed to make a rental ready. */
  rentReadyRehabPct: number;
  // BRRRR
  refiLtvPct: number; refiRateSpread: number; refiClosingPct: number; refiMonths: number;
  // Long-term hold
  appreciationPct: number; rentGrowthPct: number; expenseGrowthPct: number; holdYears: number;
  // Valuation
  askToSalePct: number; compRadiusMiles: number; compSqftPct: number; compYearSpan: number;
}

export type RehabRates = Record<Grade, number>;

export interface CostItem { key: string; label: string; group: string; unit: string; cost: number; qty: string }

export interface Comp {
  key: string; id: number | null; address: string; price: number; sqft: number | null; ppsf: number | null;
  beds: number | null; baths: number | null; yearBuilt: number | null; distance: number | null; lat: number | null; lng: number | null;
  kind: 'sold' | 'pending' | 'asking'; date: string | null; grade: Grade | null; weight: number; url: string | null; photo: string | null;
  excluded: boolean; source: string;
}
