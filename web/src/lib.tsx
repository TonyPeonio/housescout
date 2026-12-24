// Data fetching, live updates, routing and formatting shared by every page.
import { createContext, useCallback, useContext, useEffect, useRef, useState, useSyncExternalStore, type AnchorHTMLAttributes, type MouseEvent } from 'react';
import type { Assumptions, CostItem, Criteria, Grade, Metrics, Property, PropType, RehabRates, SaleType, SavedSearch, Signal, Status } from '../../shared/types.ts';

export type Row = Omit<Property, 'photos' | 'description' | 'features' | 'rehabPlan' | 'metrics'> & { photo: string | null; photoCount: number; metrics: Omit<Metrics, 'scoreParts'> | null };

export interface Step { source: string; name: string; status: 'waiting' | 'running' | 'done' | 'partial' | 'failed' | 'skipped'; area: string; done: number; total: number; found: number; added: number; changed: number; pages: number; notes: string[]; ms: number }
export interface RunState { id: number; trigger: string; label: string; startedAt: string; phase: string; steps: Step[]; found: number; added: number; changed: number; matched: number; details: { done: number; total: number }; queued: number; /** Percent, and seconds left. */ pct: number; left: number | null; fast: boolean; /** The run on GitHub. */ url?: string }
export interface SourceInfo { id: string; name: string; kind: 'mls' | 'bank' | 'auction' | 'owner'; home: string; about: string; enabled: boolean }
export interface Settings {
  schedule: { enabled: boolean; times: string[]; days: number[]; catchUp: boolean };
  sources: Record<string, boolean>;
  scrape: { maxPages: number; maxDetails: number; maxMinutes: number; compHeadroom: number; staleDays: number };
  assumptions: Assumptions; rehabRates: RehabRates; costBook: CostItem[];
  notify: {
    email: { enabled: boolean; host: string; port: number; user: string; pass: string; from: string; to: string; when: 'every' | 'scheduled' | 'daily' };
    ntfy: { enabled: boolean; server: string; topic: string }; webhook: { enabled: boolean; url: string }; onlyWhenNew: boolean;
  };
  rentcastKey: string; favoriteDropPct: number;
}
/** Present only on GitHub Pages, where scraping happens on GitHub and everything personal stays in the browser. */
export interface Cloud {
  /** Whether this browser may start scrapes, or null if the site has no password and that happens on GitHub. */
  login: 'in' | 'out' | null;
  repo: string; url: string;
  /** Opens GitHub with the searches filled in, sealed. When they are too long for a link, `paste` goes on the clipboard. */
  link: string; paste: string | null;
  /** The searches the scraper works from: these ones, on their way, an earlier version of these, or not from this browser. */
  plan: 'has' | 'asked' | 'changed' | 'never';
  /** How the last summary email went. */
  email: string | null;
  /** Link to the last scrape, if it failed. */
  failed: string | null;
  /** Newer listings are published than the ones on screen. */
  waiting: { added: number | null } | null; at: string | null;
}
export interface Boot {
  cloud?: Cloud;
  settings: Settings; searches: SavedSearch[]; run: RunState | null; unread: number; rate: { rate: number; asOf: string | null };
  market: { updatedAt: string | null; loading: boolean; zips: number; error: string | null }; nextRun: string | null; total: number;
  sources: SourceInfo[]; signals: Pick<Signal, 'key' | 'label' | 'group'>[];
}

// ---------------------------------------------------------------- requests
let backend: Awaited<ReturnType<typeof import('./cloud/boot.ts').open>> | null = null;
/** On GitHub Pages, loads the listings and the code that answers for the server. Elsewhere there is nothing to do. */
export async function openSite() { if (__CLOUD__) backend = await (await import('./cloud/boot.ts')).open(); }

export async function api<T = any>(path: string, body?: unknown, method = body === undefined ? 'GET' : 'POST'): Promise<T> {
  if (__CLOUD__) { const a = await backend!.handle(method, path, body); if (a.status >= 400) throw new Error(a.json.error); return a.json as T; }
  let r: Response;
  try { r = await fetch('/api' + path, { method, headers: body === undefined ? {} : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }); }
  catch { throw new Error('HouseScout is not running. Start it again, then reload this page.'); }
  const j = await r.json().catch(() => ({ error: `The server answered ${r.status}` }));
  if (!r.ok) throw new Error(j.error ?? `The server answered ${r.status}`);
  return j as T;
}

export function useApi<T>(path: string | null, body?: unknown): { data: T | null; /** What `data` was the answer to. Behind `body` while loading. */ asked?: any; error: string | null; loading: boolean; reload: () => void; set: (d: T) => void } {
  const [s, setS] = useState<{ data: T | null; asked?: any; error: string | null; loading: boolean }>({ data: null, error: null, loading: !!path });
  const [n, setN] = useState(0);
  const key = path + JSON.stringify(body ?? null), turn = useRef(0);
  useEffect(() => {
    if (!path) return;
    const mine = ++turn.current;
    setS((x) => ({ ...x, loading: true }));
    api<T>(path, body).then((data) => { if (mine === turn.current) setS({ data, asked: body, error: null, loading: false }); }, (e) => { if (mine === turn.current) setS((x) => ({ ...x, error: e.message, loading: false })); });
  }, [key, n]);
  return { ...s, reload: useCallback(() => setN((x) => x + 1), []), set: (data) => setS((x) => ({ ...x, data, error: null, loading: false })) };
}

// ---------------------------------------------------------------- live updates
type LiveFn = (type: string, data: any) => void;
const live = new Set<LiveFn>();
let es: EventSource | null = null;
export function connect() {
  if (__CLOUD__) { backend!.listen((t, d) => live.forEach((f) => f(t, d))); return; }
  if (es) return;
  es = new EventSource('/api/stream');
  for (const t of ['run', 'data', 'alerts']) es.addEventListener(t, (e) => live.forEach((f) => f(t, JSON.parse((e as MessageEvent).data))));
  let dropped = false;
  es.onerror = () => { dropped = true; };
  es.onopen = () => { if (dropped) { dropped = false; live.forEach((f) => f('data', { reason: 'reconnect' })); } };
}
export function useLive(fn: LiveFn) {
  const r = useRef(fn);
  r.current = fn;
  useEffect(() => { const f: LiveFn = (t, d) => r.current(t, d); live.add(f); return () => { live.delete(f); }; }, []);
}

// ---------------------------------------------------------------- app context
export interface App { boot: Boot; reload: () => void; toast: (msg: string, kind?: 'ok' | 'bad', action?: { label: string; run: () => void }) => void; attempt: <T>(p: Promise<T>, ok?: string) => Promise<T | null> }
export const AppCtx = createContext<App>(null as unknown as App);
export const useApp = () => useContext(AppCtx);

// ---------------------------------------------------------------- routing
const subs = new Set<() => void>();
window.addEventListener('popstate', () => subs.forEach((f) => f()));
/** The folder the site is served from, without its last slash. Page addresses in the code start after it. */
const BASE = import.meta.env.BASE_URL.replace(/\/$/, '');
export function go(to: string, replace = false) {
  history[replace ? 'replaceState' : 'pushState'](null, '', BASE + to);
  if (!replace) window.scrollTo(0, 0);
  subs.forEach((f) => f());
}
export const useLoc = () => useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => (location.pathname.slice(BASE.length) || '/') + location.search);
export function Link({ to, ...rest }: { to: string } & AnchorHTMLAttributes<HTMLAnchorElement>) {
  return <a href={BASE + to} {...rest} onClick={(e: MouseEvent<HTMLAnchorElement>) => { rest.onClick?.(e); if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || e.button) return; e.preventDefault(); go(to); }} />;
}

/** Remembers a value for this browser tab, so going back to a page finds it as it was left. */
export function useSticky<T>(key: string, init: T): [T, (v: T | ((o: T) => T)) => void] {
  const [v, setV] = useState<T>(() => { try { const s = sessionStorage.getItem(key); return s ? JSON.parse(s) : init; } catch { return init; } });
  useEffect(() => { try { sessionStorage.setItem(key, JSON.stringify(v)); } catch { /* private mode */ } }, [key, v]);
  return [v, setV];
}
export function useDebounced<T>(v: T, ms: number): T {
  const [d, setD] = useState(v);
  useEffect(() => { const t = setTimeout(() => setD(v), ms); return () => clearTimeout(t); }, [JSON.stringify(v), ms]);
  return d;
}

// ---------------------------------------------------------------- words and numbers
export const usd = (n: number | null | undefined, dash = '–') => (n == null || !Number.isFinite(n) ? dash : (n < 0 ? '−$' : '$') + Math.abs(Math.round(n)).toLocaleString('en-US'));
export const short = (n: number | null | undefined, dash = '–') => {
  if (n == null || !Number.isFinite(n)) return dash;
  const a = Math.abs(n), s = n < 0 ? '−$' : '$';
  return a >= 999_500 ? `${s}${(a / 1e6).toFixed(a >= 1e7 ? 1 : 2)}M` : a >= 10_000 ? `${s}${Math.round(a / 1000)}k` : a >= 1000 ? `${s}${(a / 1000).toFixed(1)}k` : `${s}${Math.round(a)}`;
};
export const pct = (n: number | null | undefined, d = 1, dash = '–') => (n == null || !Number.isFinite(n) ? dash : `${n < 0 ? '−' : ''}${Math.abs(n).toFixed(d)}%`);
export const num = (n: number | null | undefined, d = 0, dash = '–') => (n == null || !Number.isFinite(n) ? dash : n.toLocaleString('en-US', { maximumFractionDigits: d }));
export const signed = (n: number | null | undefined) => (n == null ? '–' : n === 0 ? 'No change' : `${n > 0 ? '+' : '−'}$${Math.abs(Math.round(n)).toLocaleString('en-US')}`);
export const plural = (n: number, one: string, many = one + 's') => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;
export const day = (s: string | null | undefined) => (s ? new Date(s.length === 10 ? s + 'T12:00:00' : s).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: new Date(s).getFullYear() === new Date().getFullYear() ? undefined : 'numeric' }) : '–');
export const clock = (s: string | null | undefined) => (s ? new Date(s).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) : '–');
export function ago(s: string | null | undefined): string {
  if (!s) return 'never';
  const m = (Date.now() - +new Date(s)) / 60000;
  return m < 1 ? 'just now' : m < 60 ? `${Math.floor(m)} min ago` : m < 1440 ? `${Math.floor(m / 60)} hr ago` : m < 2880 ? 'yesterday' : m < 43200 ? `${Math.floor(m / 1440)} days ago` : day(s);
}
export function soon(s: string | null | undefined): string {
  if (!s) return 'off';
  const d = new Date(s), t = new Date(), tm = new Date(+t + 86400000);
  return `${d.toDateString() === t.toDateString() ? 'today' : d.toDateString() === tm.toDateString() ? 'tomorrow' : d.toLocaleDateString('en-US', { weekday: 'long' })} at ${clock(s)}`;
}
export const daysUntil = (s: string | null | undefined) => (s ? Math.ceil((+new Date(s.length === 10 ? s + 'T23:59:00' : s) - Date.now()) / 86400000) : null);

export const TYPE: Record<PropType, string> = { house: 'House', townhouse: 'Townhouse', condo: 'Condo', multi: 'Multi-family', manufactured: 'Manufactured', land: 'Land', other: 'Other' };
export const SALE: Record<SaleType, string> = { standard: 'Standard sale', foreclosure: 'Foreclosure', bank_owned: 'Bank-owned', auction: 'Auction', short_sale: 'Short sale', fsbo: 'By owner', new_construction: 'New construction' };
export const STATUS: Record<Status, string> = { active: 'Active', coming_soon: 'Coming soon', pending: 'Pending', off_market: 'Off market', sold: 'Sold', not_listed: 'Not listed' };
export const GRADE: Record<Grade, string> = { gut: 'Gut', heavy: 'Heavy rehab', dated: 'Dated', average: 'Average', updated: 'Updated', turnkey: 'Turnkey' };
export const STAGES: [string, string][] = [['lead', 'Lead'], ['research', 'Researching'], ['visit', 'Visit'], ['offer', 'Offer out'], ['contract', 'Under contract'], ['owned', 'Owned'], ['passed', 'Passed']];
export const priceWord = (k: string) => (k === 'opening_bid' ? 'opening bid' : k === 'current_bid' ? 'current bid' : '');

export const full = (p: Pick<Property, 'address' | 'unit'>) => p.address + (p.unit ? ` #${p.unit}` : '');
export const town = (p: Pick<Property, 'city' | 'state' | 'zip'>) => `${p.city}${p.city && p.state ? ', ' : ''}${p.state} ${p.zip}`.trim();
export const facts = (p: Pick<Property, 'beds' | 'baths' | 'sqft' | 'type' | 'units' | 'yearBuilt' | 'lotAcres'>) => [
  p.beds != null && `${num(p.beds)} bd`, p.baths != null && `${num(p.baths, 1)} ba`, p.sqft && `${num(p.sqft)} sq ft`, p.type === 'land' && p.lotAcres && `${num(p.lotAcres, 2)} acres`,
].filter(Boolean).join(' · ') || TYPE[p.type];

async function exported(path: string, body: unknown): Promise<Blob> {
  if (__CLOUD__) { const a = await backend!.handle('POST', path, body); if (a.text == null) throw new Error('The export failed'); return new Blob([a.text], { type: 'text/csv' }); }
  const r = await fetch('/api' + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error('The export failed');
  return r.blob();
}
export const download = async (path: string, body: unknown, name: string) => saveFile(await exported(path, body), name);
export function saveFile(b: Blob, name: string) {
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(b), download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

export const EMPTY: Criteria = { locations: [], excludeLocations: [] };
/** How many filters are set, apart from places. */
export const filterCount = (c: Criteria) => Object.entries(c).filter(([k, v]) => k !== 'locations' && k !== 'excludeLocations' && k !== 'text' && v !== undefined && v !== false && v !== '' && !(Array.isArray(v) && !v.length)).length + (c.excludeLocations.length ? 1 : 0);
