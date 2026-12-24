// Neighbourhood values and rents by ZIP (Zillow's public research files) and mortgage rates (Freddie Mac's weekly survey).
import { Readable } from 'node:stream';
import readline from 'node:readline';
import { all, now, run, tx } from './db.ts';
import { fetchText, USER_AGENT } from './http.ts';
import { kv } from './settings.ts';
import { emit } from './bus.ts';

export interface ZipMarket {
  zip: string; city: string | null; state: string | null; metro: string | null; county: string | null;
  value: number | null; valueTop: number | null; value1y: number | null; value3y: number | null; value5y: number | null;
  rent: number | null; rent1y: number | null; series: number[]; month: string | null;
}
const BASE = 'https://files.zillowstatic.com/research/public_csvs';
const FILES = {
  mid: `${BASE}/zhvi/Zip_zhvi_uc_sfrcondo_tier_0.33_0.67_sm_sa_month.csv`,
  top: `${BASE}/zhvi/Zip_zhvi_uc_sfrcondo_tier_0.67_1.0_sm_sa_month.csv`,
  rent: `${BASE}/zori/Zip_zori_uc_sfrcondomfr_sm_month.csv`,
};

const zipMap = new Map<string, ZipMarket>();
/** Typical yearly-rent-to-value ratio per state, for ZIPs with a value but no rent index. */
let stateYield = new Map<string, number>();

export function loadMarket() {
  zipMap.clear();
  for (const r of all('SELECT * FROM zip_market')) zipMap.set(r.zip, { zip: r.zip, city: r.city, state: r.state, metro: r.metro, county: r.county, value: r.value, valueTop: r.value_top, value1y: r.value_1y, value3y: r.value_3y, value5y: r.value_5y, rent: r.rent, rent1y: r.rent_1y, series: r.series ? JSON.parse(r.series) : [], month: r.month });
  const by = new Map<string, number[]>();
  for (const z of zipMap.values()) if (z.rent && z.value && z.state) (by.get(z.state) ?? by.set(z.state, []).get(z.state)!).push((z.rent * 12) / z.value);
  stateYield = new Map([...by].filter(([, v]) => v.length >= 3).map(([k, v]) => [k, v.sort((a, b) => a - b)[Math.floor(v.length / 2)]]));
}
export const zipMarket = (zip: string) => zipMap.get(zip);
export const allZipMarkets = () => zipMap;
export const yieldForState = (st: string) => stateYield.get(st) ?? 0.075;

export function splitCsv(line: string): string[] {
  const out: string[] = [];
  let cur = '', q = false;
  for (const c of line) { if (c === '"') q = !q; else if (c === ',' && !q) { out.push(cur); cur = ''; } else cur += c; }
  out.push(cur);
  return out;
}

async function* csv(url: string): AsyncGenerator<string[]> {
  const r = await fetch(url, { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(15 * 60_000) });
  if (!r.ok || !r.body) throw new Error(`Market file unavailable (HTTP ${r.status})`);
  for await (const line of readline.createInterface({ input: Readable.fromWeb(r.body as any), crlfDelay: Infinity })) if (line) yield splitCsv(line);
}

type Row = { head: string[]; first: number; cells: string[] };
async function eachZip(url: string, fn: (r: Row) => void) {
  let head: string[] | null = null, first = 0;
  for await (const cells of csv(url)) {
    if (!head) { head = cells; first = cells.findIndex((c) => /^\d{4}-\d\d-\d\d$/.test(c)); continue; }
    fn({ head, first, cells });
  }
}
/** The last filled month, looking back at most a few. */
const back = (cells: string[], n: number) => { for (let i = cells.length - 1 - n, k = 0; k < 3 && i > 8; i--, k++) if (cells[i]) return Math.round(Number(cells[i])); return null; };

let busy: Promise<void> | null = null;
export const marketStatus = () => ({ updatedAt: kv.get<string>('market.at'), loading: !!busy, zips: zipMap.size, error: kv.get<string>('market.error') });

export function updateMarket(force = false): Promise<void> {
  const at = kv.get<string>('market.at');
  if (busy) return busy;
  if (!force && at && Date.now() - +new Date(at) < 25 * 86_400_000 && zipMap.size) return Promise.resolve();
  busy = (async () => {
    emit('market', marketStatus());
    const rows = new Map<string, any>();
    const at0 = (z: string) => rows.get(z) ?? rows.set(z, { zip: z }).get(z)!;
    // The three files come from one host, so fetch them in turn.
    await eachZip(FILES.mid, ({ head, first, cells: c }) => {
      const r = at0(c[2].padStart(5, '0'));
      Object.assign(r, { state: c[5], city: c[6], metro: c[7], county: c[8], value: back(c, 0), v1: back(c, 12), v3: back(c, 36), v5: back(c, 60), month: head.at(-1) });
      r.series = JSON.stringify(c.slice(Math.max(first, c.length - 61)).map((x) => (x ? Math.round(Number(x)) : null)).filter((x) => x != null));
    });
    await eachZip(FILES.rent, ({ cells: c }) => { const r = at0(c[2].padStart(5, '0')); r.state ??= c[5]; r.city ??= c[6]; r.metro ??= c[7]; r.county ??= c[8]; r.rent = back(c, 0); r.r1 = back(c, 12); });
    await eachZip(FILES.top, ({ cells: c }) => { const r = rows.get(c[2].padStart(5, '0')); if (r) r.top = back(c, 0); });
    if (rows.size < 5000) throw new Error('Market file came back incomplete');
    tx(() => {
      for (const r of rows.values()) run('INSERT OR REPLACE INTO zip_market(zip, city, state, metro, county, value, value_top, value_1y, value_3y, value_5y, rent, rent_1y, series, month) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
        r.zip, r.city, r.state, r.metro, r.county, r.value, r.top, r.v1, r.v3, r.v5, r.rent, r.r1, r.series, r.month);
    });
    kv.set('market.at', now());
    kv.set('market.error', null);
    loadMarket();
  })().catch((e: Error) => { kv.set('market.error', e.message); console.error('[market]', e.message); })
    .finally(() => { busy = null; emit('market', marketStatus()); });
  return busy;
}

/** Latest 30-year fixed average. Falls back to the last value seen. */
export function mortgageRate(): { rate: number; asOf: string | null } {
  return kv.get<{ rate: number; asOf: string }>('mortgage') ?? { rate: 7, asOf: null };
}
export async function updateMortgage() {
  const last = kv.get<string>('mortgage.at');
  if (last && Date.now() - +new Date(last) < 3 * 86_400_000) return;
  try {
    const t = await fetchText('https://www.freddiemac.com/pmms/docs/PMMS_history.csv', { api: true });
    for (const line of t.trim().split(/\r?\n/).reverse()) {
      const c = splitCsv(line), rate = Number(c[1]);
      if (rate > 1 && rate < 25) { kv.set('mortgage', { rate, asOf: c[0] }); kv.set('mortgage.at', now()); return; }
    }
  } catch (e) { console.error('[rates]', (e as Error).message); }
}
