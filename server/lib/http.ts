// One polite HTTP client for every source: honest user agent, robots.txt enforced, one request at a time per host with a gap,
// and no attempt to get around a site that says no.
import { setTimeout as sleep } from 'node:timers/promises';

export const USER_AGENT = 'HouseScout/1.0 (personal home search tool)';

export class BlockedError extends Error {}
export class HttpError extends Error {
  status: number;
  constructor(status: number, url: string) { super(`HTTP ${status} from ${new URL(url).host}`); this.status = status; }
}

interface Rule { allow: boolean; re: RegExp; len: number }
interface Robots { rules: Rule[]; delayMs: number; at: number }

const robotsCache = new Map<string, Promise<Robots>>();
const chains = new Map<string, Promise<unknown>>();
const lastHit = new Map<string, number>();
const DAY = 86_400_000;

export function parseRobots(text: string, agent = 'housescout'): { rules: Rule[]; delayMs: number } {
  const groups: { agents: string[]; rules: Rule[]; delay: number }[] = [];
  let cur: (typeof groups)[number] | null = null, inAgents = false;
  // Some hosts answer /robots.txt with their HTML app shell. That is not a rule set.
  if (/^\s*<(!doctype|html)/i.test(text)) return { rules: [], delayMs: 0 };
  for (const raw of text.split(/\r?\n/)) {
    const m = raw.replace(/#.*/, '').match(/^\s*([a-z-]+)\s*:\s*(.*?)\s*$/i);
    if (!m) continue;
    const key = m[1].toLowerCase(), val = m[2];
    if (key === 'user-agent') {
      if (!inAgents || !cur) { cur = { agents: [], rules: [], delay: 0 }; groups.push(cur); }
      cur.agents.push(val.toLowerCase());
      inAgents = true;
    } else {
      if (key === 'sitemap') continue;
      inAgents = false;
      if (!cur) continue;
      if (key === 'crawl-delay') cur.delay = Number(val) * 1000 || 0;
      if ((key === 'allow' || key === 'disallow') && val) {
        const re = new RegExp('^' + val.replace(/[.+?^{}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\$$/, '\u0000').replace(/\$/g, '\\$').replace('\u0000', '$'));
        cur.rules.push({ allow: key === 'allow', re, len: val.length });
      }
    }
  }
  const mine = groups.filter((g) => g.agents.some((a) => a !== '*' && agent.includes(a)));
  const pick = mine.length ? mine : groups.filter((g) => g.agents.includes('*'));
  return { rules: pick.flatMap((g) => g.rules), delayMs: Math.max(0, ...pick.map((g) => g.delay)) };
}

export function robotsAllows(rules: Rule[], path: string): boolean {
  let best: Rule | null = null;
  for (const r of rules) if (r.re.test(path) && (!best || r.len > best.len || (r.len === best.len && r.allow))) best = r;
  return best ? best.allow : true;
}

async function robotsFor(origin: string): Promise<Robots> {
  const cached = robotsCache.get(origin);
  if (cached && Date.now() - (await cached).at < DAY) return cached;
  const p = (async (): Promise<Robots> => {
    try {
      const r = await fetch(origin + '/robots.txt', { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(15000) });
      if (r.ok) return { ...parseRobots(await r.text()), at: Date.now() };
    } catch { /* unreachable robots.txt: the page request itself will report the outage */ }
    return { rules: [], delayMs: 0, at: Date.now() };
  })();
  robotsCache.set(origin, p);
  return p;
}

export interface FetchOpts {
  accept?: string; gapMs?: number; signal?: AbortSignal; headers?: Record<string, string>;
  /** Official data APIs and dataset downloads are not crawling, so they skip the robots check. */
  api?: boolean; timeoutMs?: number;
  /** Set to 0 when someone is waiting on the answer. */
  retries?: number;
}

/** Serialises calls per host and leaves a gap between them. */
async function queued<T>(host: string, gapMs: number, signal: AbortSignal | undefined, fn: () => Promise<T>): Promise<T> {
  const prev = chains.get(host) ?? Promise.resolve();
  const run = prev.catch(() => {}).then(async () => {
    signal?.throwIfAborted();
    const wait = (lastHit.get(host) ?? 0) + gapMs * (0.85 + Math.random() * 0.3) - Date.now();
    if (wait > 0) await sleep(wait, undefined, { signal });
    try { return await fn(); } finally { lastHit.set(host, Date.now()); }
  });
  chains.set(host, run);
  return run;
}

export async function fetchText(url: string, o: FetchOpts = {}): Promise<string> {
  const u = new URL(url);
  let gap = o.gapMs ?? 1100;
  if (!o.api) {
    const robots = await robotsFor(u.origin);
    if (!robotsAllows(robots.rules, u.pathname + u.search)) throw new BlockedError(`${u.host} asks bots not to read ${u.pathname}`);
    gap = Math.max(gap, robots.delayMs);
  }
  for (let attempt = 0; ; attempt++) {
    const res = await queued(u.host, gap, o.signal, async () => {
      const timeout = AbortSignal.timeout(o.timeoutMs ?? 45000);
      const r = await fetch(url, {
        headers: { 'User-Agent': USER_AGENT, Accept: o.accept ?? 'text/html,application/json;q=0.9,*/*;q=0.5', 'Accept-Language': 'en-US,en;q=0.8', ...o.headers },
        signal: o.signal ? AbortSignal.any([o.signal, timeout]) : timeout,
      });
      return { status: r.status, retry: Number(r.headers.get('retry-after')) || 0, body: await r.text() };
    }).catch((e: Error) => {
      if (o.signal?.aborted) throw e;
      return { status: 0, retry: 0, body: String((e as any)?.cause?.code ?? e.message) };
    });
    if (res.status >= 200 && res.status < 300 && res.status !== 202) return res.body;
    // Refusals are final. Only hiccups are retried, and with growing pauses.
    if (res.status === 401 || res.status === 403 || res.status === 202) throw new BlockedError(`${u.host} refused the request (HTTP ${res.status})`);
    if (res.status === 404 || res.status === 410 || attempt >= (o.retries ?? 2)) {
      if (res.status === 0) throw new Error(`Could not reach ${u.host}: ${res.body}`);
      throw new HttpError(res.status, url);
    }
    await sleep(res.retry ? Math.min(res.retry, 60) * 1000 : 2500 * 2 ** attempt, undefined, { signal: o.signal });
  }
}

export async function fetchJson<T = any>(url: string, o: FetchOpts = {}): Promise<T> {
  const t = await fetchText(url, { accept: 'application/json', ...o });
  try { return JSON.parse(t) as T; } catch { throw new Error(`${new URL(url).host} did not return the data format expected`); }
}
