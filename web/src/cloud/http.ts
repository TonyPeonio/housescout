// Stands in for server/lib/http.ts. A browser may only call services that allow it, and the site has no business calling others.
export const USER_AGENT = '';
export class BlockedError extends Error {}
export class HttpError extends Error { status: number; constructor(status: number, url: string) { super(`HTTP ${status} from ${new URL(url).host}`); this.status = status; } }

const OPEN = new Set(['tigerweb.geo.census.gov', 'hazards.fema.gov']);
export async function fetchText(url: string, o: { timeoutMs?: number; signal?: AbortSignal } = {}): Promise<string> {
  const host = new URL(url).host;
  if (!OPEN.has(host)) throw new Error(`${host} can only be reached from the scraper`);
  const r = await fetch(url, { signal: AbortSignal.timeout(o.timeoutMs ?? 30000), credentials: 'omit', referrerPolicy: 'no-referrer' });
  if (!r.ok) throw new HttpError(r.status, url);
  return r.text();
}
export async function fetchJson<T = any>(url: string, o = {}): Promise<T> { return JSON.parse(await fetchText(url, o)) as T; }
