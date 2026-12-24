// Builds assets/geo.json.gz from Census gazetteer files, the Zillow zip file (zip -> city/county/state) and Craigslist's area list.
// Run once by the developer: node scripts/build-geo.ts <dir with place.txt county.txt zcta.txt> <zhvi.csv> <clareas.json>
import fs from 'node:fs';
import readline from 'node:readline';
import zlib from 'node:zlib';

const [dir, zhvi, cl] = process.argv.slice(2);
const rows = (f: string) => fs.readFileSync(`${dir}/${f}`, 'utf8').split(/\r?\n/).slice(1).filter(Boolean).map((l) => l.split('|').map((s) => s.trim()));
const r4 = (n: string) => Math.round(Number(n) * 1e4) / 1e4;
const clean = (n: string) => n
  .replace(/\s+\((balance|part)\)$/i, '')
  .replace(/\s+(city and borough|consolidated government|metropolitan government|metro government|unified government|urban county|municipality|city|town|village|CDP|borough|corporation|comunidad|zona urbana)$/, '')
  .replace(/^(Nashville)-Davidson.*$/, '$1').replace(/^(Louisville)\/Jefferson.*$/, '$1').replace(/^(Lexington)-Fayette.*$/, '$1')
  .replace(/^(Augusta)-Richmond.*$/, '$1').replace(/^(Athens)-Clarke.*$/, '$1').replace(/^(Indianapolis).*$/, '$1');

const zipInfo = new Map<string, [string, string, string, number]>();
const rl = readline.createInterface({ input: fs.createReadStream(zhvi), crlfDelay: Infinity });
let head = true;
for await (const line of rl) {
  if (head) { head = false; continue; }
  const p: string[] = []; let cur = '', q = false;
  for (const c of line) { if (c === '"') q = !q; else if (c === ',' && !q) { p.push(cur); cur = ''; if (p.length > 9) break; } else cur += c; }
  zipInfo.set(p[2].padStart(5, '0'), [p[5], p[6], p[8].replace(/ (County|Parish|Borough|Census Area|Municipality)$/, ''), Number(p[1])]);
}

const places = rows('place.txt').map((r) => [clean(r[4]), r[0], r[1], r4(r[11]), r4(r[12]), Math.round(Number(r[9]) * 10) / 10]);
const counties = rows('county.txt').map((r) => [r[4], r[0], r[1], r4(r[9]), r4(r[10]), Math.round(Number(r[7]))]);
const zips = rows('zcta.txt').map((r) => { const z = zipInfo.get(r[0]); return [r[0], r4(r[6]), r4(r[7]), Math.round(Number(r[4]) * 10) / 10, z?.[0] ?? '', z?.[1] ?? '', z?.[2] ?? '', z?.[3] ?? 0]; });
// ZIPs Zillow does not cover take their state from the nearest place.
const grid = new Map<string, typeof places>();
for (const p of places) { const k = `${Math.floor(p[3] as number)},${Math.floor(p[4] as number)}`; (grid.get(k) ?? grid.set(k, []).get(k)!).push(p); }
for (const z of zips) {
  if (z[4]) continue;
  let best: any = null, bd = 1e9;
  for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const p of grid.get(`${Math.floor(z[1] as number) + a},${Math.floor(z[2] as number) + b}`) ?? []) {
    const d = ((p[3] as number) - (z[1] as number)) ** 2 + ((p[4] as number) - (z[2] as number)) ** 2; if (d < bd) { bd = d; best = p; }
  }
  if (best) { z[4] = best[1]; z[5] = best[0]; }
}
const areas = JSON.parse(fs.readFileSync(cl, 'utf8')).filter((a: any) => a.Country === 'US').map((a: any) => [a.Hostname, a.Description, a.Region, r4(a.Latitude), r4(a.Longitude)]);
const out = zlib.gzipSync(JSON.stringify({ places, counties, zips, craigslist: areas }), { level: 9 });
fs.writeFileSync('assets/geo.json.gz', out);
console.log({ places: places.length, counties: counties.length, zips: zips.length, craigslist: areas.length, kb: Math.round(out.length / 1024) });
