// Opens the site on GitHub Pages: download the listings, start SQLite, then load the same code the desktop version's server runs.
import type { Meta } from '../../../shared/plan.ts';
import geoUrl from '../../../assets/geo.json.gz?url';
import { files, FRESH } from './files.ts';
import { raw } from './github.ts';

const DATA = `${import.meta.env.BASE_URL}data/`;

async function unpack(r: Response): Promise<Uint8Array> {
  const b = new Uint8Array(await r.arrayBuffer());
  // Some servers unpack .gz files on the way.
  if (b[0] !== 0x1f || b[1] !== 0x8b) return b;
  return new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
}
async function need(url: string, what: string): Promise<Response> {
  for (let n = 0; ; n++) {
    try { const r = await fetch(url); if (r.ok) return r; if (r.status !== 503 || n > 1) throw new Error(`HTTP ${r.status}`); }
    catch (e) { if (n > 1) throw new Error(`The ${what} did not download (${(e as Error).message}). Check your connection and reload.`); }
    await new Promise((d) => setTimeout(d, 1500));
  }
}

export async function open() {
  (globalThis as any).setImmediate ??= (f: () => void) => setTimeout(f, 0);
  // Only its file storage needs special headers, and the listings are kept in memory.
  (globalThis as any).sqlite3ApiConfig = { warn() {}, log() {} };
  const m = await fetch(`${DATA}meta.json?t=${Date.now()}`, { cache: 'no-store' });
  let meta: Meta | null = m.ok && (m.headers.get('content-type') ?? '').includes('json') ? await m.json() : null, from = DATA;
  // A scrape that just finished: take its listings from the repository, a minute before the site has them.
  const fresh: { sha: string; at: string } | null = JSON.parse(localStorage.getItem(FRESH) ?? 'null');
  if (fresh && fresh.at > (meta?.at ?? '')) {
    const r = await fetch(raw(fresh.sha, 'meta.json')).catch(() => null);
    if (r?.ok) { meta = await r.json(); from = raw(fresh.sha, ''); }
  } else localStorage.removeItem(FRESH);
  const [sqlite3, geo, db] = await Promise.all([
    import('@sqlite.org/sqlite-wasm').then((x) => x.default()),
    need(geoUrl, 'place list').then(unpack),
    meta ? need(`${from}housescout.db.gz?v=${encodeURIComponent(meta.at)}`, 'list of homes').then(unpack) : null,
  ]);
  Object.assign(files, { sqlite3, db, geo: new TextDecoder().decode(geo) });
  const [{ apply, read, setMeta }, backend] = await Promise.all([import('./personal.ts'), import('./backend.ts')]);
  files.geo = '';
  setMeta(meta);
  await apply(read());
  backend.begin();
  return backend;
}
