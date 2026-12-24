// Reads listing remarks with a fixed phrase dictionary (no AI) and turns them into a condition grade plus tagged signals.
import type { Grade, RemarksRead, Signal } from '../../shared/types.ts';

interface Rule { key: string; label: string; group: Signal['group']; re: RegExp; w: number }
const r = (key: string, label: string, group: Signal['group'], w: number, re: RegExp): Rule => ({ key, label, group, w, re });

// w moves the condition score: 0 is a shell, 100 is brand new. Rules with w = 0 only add a tag.
export const RULES: Rule[] = [
  r('gut', 'Gut or shell', 'distress', -45, /\b(down to (the )?studs|gutted|full gut|gut (job|rehab|renovation)|shell (condition|of a)|complete (rehab|renovation|remodel) (needed|required)|tear[- ]?down|uninhabitable|not habitable|condemned|knock[- ]?down)\b/i),
  r('fire', 'Fire damage', 'distress', -40, /\bfire[- ]?(damaged?|loss)|(smoke|fire) damage\b/i),
  r('foundation', 'Foundation problem', 'distress', -22, /\bfoundation (issues?|problems?|repairs?|work|damage|needs|crack|concerns?)|structural(ly)? (issues?|problems?|damage|repairs?|concerns?|unsound)|bowing (wall|foundation|basement)|(needs|requires?) foundation\b/i),
  r('water', 'Water damage', 'distress', -18, /\bwater (damaged?|intrusion|in (the )?basement)|flood(ed|ing) (basement|damage)|burst pipes?|frozen pipes?|pipes? (have )?(burst|froze)|roof leaks?|leaking roof\b/i),
  r('mold', 'Mold', 'distress', -14, /\b(mold|mildew|mould)\b(?!ing)/i),
  r('roof_bad', 'Needs a roof', 'distress', -14, /\b(needs?|requires?|will need) (a )?(new )?roof|roof (needs|is (old|failing)|replacement needed|in need)\b/i),
  r('mechanicals_bad', 'Systems missing or failed', 'distress', -16, /\b(no|missing|stolen|needs?( a)?( new)?|inoperable) (furnace|hvac|boiler|copper|plumbing|mechanicals|heat(ing)?( system)?|water heater)\b|utilities (are )?(off|not on)|(copper|plumbing) (has been )?(removed|stolen)/i),
  r('old_wiring', 'Old wiring', 'risk', -8, /\bknob[- ](and|&|n)[- ]tube|fuse box|aluminum wiring|ungrounded|electrical (needs|issues|updat(e|ing) needed)\b/i),
  r('hazard', 'Asbestos or lead', 'risk', -6, /\basbestos|lead[- ](paint|based paint) (present|hazard|violation|abatement)|vermiculite\b/i),
  r('fixer', 'Fixer', 'distress', -24, /\b(fixer(-| )?upper|fixer\b|handy ?m[ae]n('?s)?|diy(er)?|sweat equity|needs? (some |a lot of |lots of |your |total |major |extensive )?(work|repairs?|tlc|updat(e|es|ing)|renovat\w+|rehab\w*|love|remodel\w*|restor\w+|cosmetic\w*)|in need of|tlc\b|bring your (tools|contractor|vision|ideas|imagination)|rehab(ber)?s? (special|dream|opportunity|project|loan)|(restoration|renovation) (project|opportunity|candidate)|diamond in the rough|project (home|house|property)|full of potential|endless potential|blank canvas)\b/i),
  r('investor', 'Aimed at investors', 'distress', -8, /\b(investor(s|'s)?( special| alert| opportunity|s? welcome)?|investment (property|opportunity|special)|flippers?\b|wholesale|buy (and|&) hold|great flip)\b/i),
  r('asis', 'Sold as-is', 'distress', -9, /\b(sold |selling |being sold |strictly )?as[- ]is\b|no (repairs|warranties)( will be)?( made)?|seller will (not|make no)( make)? (any )?repairs/i),
  r('cash', 'Cash only', 'distress', -14, /\bcash (only|buyers? only|or (hard money|rehab|203k|conventional))|(will|does|may|would) not (qualify|go|pass|finance)( for)? (fha|va|financing|conventional|traditional)|no fha|203\(?k\)?|not financeable\b/i),
  r('original', 'Original or dated finishes', 'distress', -13, /\b(original (condition|kitchen|bath\w*|cabinets|finishes)|dated|outdated|retro|time capsule|one owner|same (owner|family) (for|since)|(first|1st) time (on|to) (the )?market|ready for your (updates|touch|personal)|(cosmetic|some|your) (updates|updating)|priced (accordingly|to reflect)|vintage (kitchen|bath))\b/i),
  r('boarded', 'Boarded or vandalised', 'distress', -22, /\b(boarded( up)?|vandali[sz]\w+|squatters?|code violations?|point of sale violations?|housing court|demolition (list|order))\b/i),

  r('renovated', 'Renovated', 'updated', 26, /\b((fully|completely|totally|newly|beautifully|recently|extensively|professionally|tastefully|just|freshly|stunning(ly)?|total|complete|full) (renovat\w+|remodel\w+|rehab\w+|restor\w+|updated|redone|renovation|remodel)|renovated (throughout|top|from|in 20\d\d|home)|(everything|all) (is )?(brand )?new|down to the studs renovation|like new|gut renovated)\b/i),
  r('movein', 'Move-in ready', 'updated', 14, /\b(move[- ]?in (ready|condition)|turn[- ]?key|just (move|unpack)|nothing to do|immaculate|pristine|meticulously (maintained|kept)|impeccabl\w+)\b/i),
  r('new_kitchen', 'New kitchen', 'updated', 9, /\b((new|updated|remodeled|renovated|redone|gorgeous|modern|chef'?s?) (eat-?in )?kitchen|kitchen (has been |was |is )?(completely |fully |recently |newly )?(updated|remodeled|renovated|redone)|(quartz|granite) (counter\w*|tops?)|new (cabinets|cabinetry|stainless|appliances))\b/i),
  r('new_bath', 'New baths', 'updated', 7, /\b((new|updated|remodeled|renovated|redone) (full |half |master |primary )?bath\w*|bath\w* (have been |has been |are |were )?(completely |fully |recently )?(updated|remodeled|renovated|redone))\b/i),
  r('new_roof', 'New roof', 'updated', 6, /\b((brand )?new(er)? (\w+ )?roof|roof (is |was )?(new|replaced|20[12]\d|\(?20[12]\d)|roof (and|&|,)[\w ,&]+(new|20[12]\d))\b/i),
  r('new_hvac', 'New HVAC', 'updated', 5, /\b((brand )?new(er)? (hvac|furnace|central air|a\/?c|heating|boiler|mechanicals)|(furnace|hvac|a\/?c|boiler)( \w+)? (is |was |replaced )?(new|20[12]\d|\(?20[12]\d))\b/i),
  r('new_windows', 'New windows', 'updated', 4, /\b(new(er)?|replacement|updated|vinyl) windows\b/i),
  r('fresh', 'Fresh paint or floors', 'updated', 4, /\b(fresh(ly)? paint\w*|new (carpet\w*|floor\w*|lvp|paint|luxury vinyl)|refinished (hardwood|floors?|wood))\b/i),
  r('new_build', 'New construction', 'updated', 35, /\b(new construction|to be built|newly built|brand new home|under construction)\b/i),

  r('motivated', 'Motivated seller', 'motivation', 0, /\b(motivated|must (sell|go)|bring (all|any) offers?|all offers (considered|reviewed)|make (an|us an) offer|priced to sell|quick (close|closing|sale)|won'?t last|below market|instant equity|desperate|reduced (for|to)|price (just )?(reduced|improvement|drop))\b/i),
  r('estate', 'Estate or probate', 'motivation', 0, /\b(estate sale|probate|the estate of|estate property|executor|trustee sale|heirs?|court approval|guardianship)\b/i),
  r('relocating', 'Life event', 'motivation', 0, /\b(relocat\w+|job transfer|divorce|downsizing|retiring|seller (has|is) (moved|moving))\b/i),
  r('vacant', 'Vacant', 'motivation', 0, /\b(vacant (home|house|property|and)|currently vacant|property is vacant|immediate (possession|occupancy))\b/i),

  r('tenant', 'Tenant in place', 'upside', 0, /\b(tenant[- ]occupied|currently (rented|leased)|tenants? (in place|currently|would like|pays?|on|month)|month[- ]to[- ]month|existing (tenant|lease)|leased (until|through|thru)|long[- ]term tenant)\b/i),
  r('seller_finance', 'Seller financing', 'upside', 0, /\b(seller|owner)[- ](will )?(financ\w+|carry|carryback)|land contract|contract for deed|lease[- ](option|purchase)|rent[- ]to[- ]own\b/i),
  r('assumable', 'Assumable loan', 'upside', 0, /\bassum(able|e) (the )?(loan|mortgage|va|fha|\d)|loan is assumable\b/i),
  r('adu', 'Extra living unit', 'upside', 0, /\b(adu\b|accessory dwelling|in[- ]?law suite|mother[- ]in[- ]law|guest house|carriage house|second (unit|dwelling|kitchen)|separate (entrance|living quarters|apartment)|garage apartment|granny flat)\b/i),
  r('expand', 'Room to add space', 'upside', 0, /\b(unfinished (attic|basement|upstairs|second|third|3rd|2nd)|walk[- ]?up attic|(potential|possible|could be)( for)?( an?)?( additional| extra| \w+)? (bed\w*|bath\w*|living space|suite)|room (to|for) (expan\w+|add\w*)|expansion potential|full,? unfinished|ready to be finished|high ceilings in (the )?basement)\b/i),
  r('extra_lot', 'Extra lot or split', 'upside', 0, /\b(extra lot|additional (lot|parcel)|side lot|adjacent (lot|parcel)|(two|2|three|3|multiple|double) (separate )?(lots?|parcels)|sub-?divid\w+|lot split|splittable|buildable)\b/i),
  r('zoning', 'Zoning upside', 'upside', 0, /\b(zoned? (for )?(multi\w*|commercial|mixed|r-?[2-9]|duplex|b-?\d)|multi-?family zoning|opportunity zone|up-?zon\w+)\b/i),

  r('flood_zone', 'Flood zone mentioned', 'risk', 0, /\bflood (zone|insurance (required|is required)|plain)\b/i),
  r('septic', 'Septic or well', 'risk', 0, /\bseptic|private well|well water|cesspool\b/i),
  r('land_lease', 'Leased land', 'risk', 0, /\b(land lease|leased land|leasehold|lot rent|ground (rent|lease)|does not include (the )?land)\b/i),
  r('age_restricted', 'Age-restricted', 'risk', 0, /\b(55\s?(\+|plus|and (over|older|up|better))|age[- ]restricted|senior (community|living)|active adult)\b/i),
  r('no_interior', 'No interior access', 'risk', 0, /\b(drive[- ]by (only|offers)|do not (disturb|enter|approach)|no (interior )?(showings?|access|interior)|interior (photos|access) (not|un)available|occupied,? do not)\b/i),
  r('title', 'Title or lien issue', 'risk', 0, /\b(quit ?claim|back taxes|liens?\b|title (issues?|problems?)|redemption period|unpermitted|without permits?)\b/i),
  r('busy_road', 'Shared or awkward site', 'risk', 0, /\b(shared (driveway|well)|easements?|encroach\w+|landlocked)\b/i),
];

const NEGATED = /\b(no|not|without|never|zero|free of|isn'?t|doesn'?t|don'?t|nothing)\b[\w\s,'-]{0,18}$/i;

export interface Reading { grade: Grade | null; score: number | null; signals: Signal[]; statedRent: number | null }

export interface ConditionInput {
  description: string | null; yearBuilt: number | null; saleType: string; type: string; isNew?: boolean;
  /** Asking price per square foot relative to the neighbourhood median, e.g. 0.6 = 40% below. */
  ppsfRatio?: number | null;
  /** Used when the remarks were read earlier and only the result was kept. */
  remarks?: RemarksRead | null;
}

export function readCondition(i: ConditionInput): Reading {
  const text = (i.description ?? '').replace(/\s+/g, ' '), read = text ? { signals: findSignals(text), rent: statedRent(text) } : i.remarks;
  const signals: Signal[] = [...(read?.signals ?? [])];
  let score = 62, evidence = 0;
  for (const s of signals) { const w = WEIGHT.get(s.key); if (w) { score += w; evidence++; } }
  const has = (k: string) => signals.some((s) => s.key === k);
  if (i.isNew && !has('new_build')) signals.push({ key: 'new_build', label: 'New construction', group: 'updated', hit: '' });
  if (i.type === 'land') return { grade: null, score: null, signals, statedRent: null };

  // Without remarks, lean on circumstances: bank-owned and auction homes run rough, and a deep discount usually has a reason.
  const y = i.yearBuilt;
  if (y) score += y >= 2015 ? 14 : y >= 2000 ? 6 : y < 1940 ? -6 : y < 1980 ? -3 : 0;
  if (i.saleType === 'auction' || i.saleType === 'foreclosure') { score -= 18; evidence++; }
  else if (i.saleType === 'bank_owned') { score -= 12; evidence++; }
  if (i.ppsfRatio != null) {
    if (i.ppsfRatio < 0.45) { score -= 20; evidence++; } else if (i.ppsfRatio < 0.65) { score -= 10; evidence++; } else if (i.ppsfRatio > 1.25) score += 6;
  }
  if (i.isNew || has('new_build')) score = Math.max(score, 95);
  if (!read && !evidence) return { grade: null, score: null, signals, statedRent: null };
  score = Math.max(0, Math.min(100, score));
  // Flips are marketed with the same words as fixers ("investors, take note"), so a clear renovation claim sets a floor.
  if (has('renovated') && !has('gut') && !has('fire')) score = Math.max(score, 78);
  const grade: Grade = score < 18 ? 'gut' : score < 34 ? 'heavy' : score < 50 ? 'dated' : score < 68 ? 'average' : score < 84 ? 'updated' : 'turnkey';
  return { grade, score: Math.round(score), signals, statedRent: read?.rent ?? null };
}

const WEIGHT = new Map(RULES.map((x) => [x.key, x.w]));
function findSignals(text: string, around = 42): Signal[] {
  const out: Signal[] = [];
  for (const rule of RULES) {
    const m = rule.re.exec(text);
    if (!m) continue;
    if (rule.w < 0 && NEGATED.test(text.slice(Math.max(0, m.index - 26), m.index)) && !/^(no|missing|not|will not|does not)/i.test(m[0])) continue;
    out.push({ key: rule.key, label: rule.label, group: rule.group, hit: snippet(text, m.index, m[0].length, around) });
  }
  return out;
}

const CONTACT = /[^\s@]+@[^\s@]+|https?:\S+|(?:\+?1[-. ]?)?\(?\d{3}\)?[-. ]*\d{3}[-. ]*\d{4}/g;
/** The shareable result of reading remarks: signals with a few words of context, any stated rent, and an alphabetical word list for filters. */
export function condense(description: string): RemarksRead {
  const text = description.replace(CONTACT, ' ').replace(/\s+/g, ' ');
  const words = new Set((text.toLowerCase().match(/[a-z][a-z0-9'-]*[a-z0-9]|\d{1,4}(?![\d-])/g) ?? []).filter((w) => w.length > 1));
  return { signals: findSignals(text, 14), rent: statedRent(text), words: [...words].sort().join(' ') };
}

function snippet(t: string, at: number, len: number, around: number): string {
  const a = Math.max(0, at - around), b = Math.min(t.length, at + len + around);
  return (a > 0 ? '…' : '') + t.slice(a, b).trim() + (b < t.length ? '…' : '');
}

/** Pulls a monthly rent out of phrases like "currently rented for $1,250/month". */
export function statedRent(t: string): number | null {
  const m = t.match(/\b(?:rent(?:s|ed|ing|al)?|leased?|tenants? pay(?:s|ing)?|gross(?:es|ing)?|income)\b[^.$]{0,45}\$\s?(\d{1,2},?\d{3}|\d{3})(?!\s?k|,\d{3})(\s*(?:\/|per|a)\s*(?:yr|year|annual\w*|annum))?/i)
    ?? t.match(/\$\s?(\d{1,2},?\d{3}|\d{3})()\s*(?:\/|per|a)\s*mo(?:nth)?\b[^.]{0,25}\b(?:rent|lease|tenant|income)/i);
  if (!m) return null;
  let n = Number(m[1].replace(/,/g, ''));
  if (m[2]) n /= 12;
  return n >= 350 && n <= 25000 ? Math.round(n) : null;
}
