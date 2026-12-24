// Runs server/api.ts inside the page and adds what differs on GitHub Pages: saving in the browser and scraping through GitHub.
import { api } from '../../../server/api.ts';
import { fingerprint, type Live, type Meta } from '../../../shared/plan.ts';
import type { Cloud } from '../lib.tsx';
import * as account from './account.ts';
import { emit, listen } from './bus.ts';
import type { Answer, Router } from './express.ts';
import { FRESH } from './files.ts';
import * as github from './github.ts';
import * as mine from './personal.ts';
import { look, onDone, runPlan, runState } from './runner.ts';

const router = api as unknown as ReturnType<typeof Router>, SENT = 'housescout.sent', DATA = `${import.meta.env.BASE_URL}data/`;
let failed: string | null = null, waiting: Cloud['waiting'] = null;
/** The searches behind the last scrape that ended while the page was open, and whether its listings were published. */
let over: { plan: string | null; ok: boolean } | null = null;
export { listen };

/** What this browser sent, newest first: the id the scraper repeats, a fingerprint of the searches, and when. */
interface Sent { id: string | null; mark: string; at: string }
const sent = (): Sent[] => {
  const s = localStorage.getItem(SENT);
  // Earlier versions sent the searches with a token and kept only the fingerprint.
  try { return !s ? [] : s[0] === '[' ? JSON.parse(s) : [{ id: null, mark: s, at: '' }]; } catch { return []; }
};
let ready: { id: string; mark: string; box: string; link: string; paste: string | null } | null = null;
async function cloud(): Promise<Cloud> {
  const plan = mine.plan(), mark = fingerprint(plan), list = sent(), meta = mine.published();
  if (ready?.mark !== mark) { const id = crypto.randomUUID().slice(0, 8); ready = { id, mark, ...(await github.ask({ ...plan, id })) }; }
  const has = list.find((s) => s.id === (runPlan() ?? (over?.ok ? over.plan : null) ?? meta?.plan ?? null)), asked = list[0]?.id && list[0] !== has && list[0].id !== over?.plan && Date.now() - +new Date(list[0].at) < 5 * 60_000;
  return { login: await account.state(), repo: github.repo, url: github.workflowUrl, link: ready.link, paste: ready.paste, plan: has?.mark === mark ? 'has' : asked && list[0].mark === mark ? 'asked' : has ? 'changed' : 'never', email: meta?.email ?? null, failed, waiting, at: meta?.at ?? null };
}

/** Remembers what was sent and watches for the scrape to begin. */
function sentOff() {
  if (ready) localStorage.setItem(SENT, JSON.stringify([{ id: ready.id, mark: ready.mark, at: new Date().toISOString() } satisfies Sent, ...sent()].slice(0, 8)));
  failed = null;
  ready = null;
  const tell = () => emit('data', { reason: 'cloud' });
  tell();
  void look(true);
  // If nothing has begun by then, Scrape now can be pressed again.
  setTimeout(tell, 5 * 60_000 + 1000);
}

type Own = (body: any) => unknown;
const OWN: Record<string, Own> = {
  'POST /cloud/login': async (b) => { await account.signIn(String(b?.password ?? '')); emit('data', { reason: 'cloud' }); },
  'POST /cloud/logout': async () => { await account.signOut(); emit('data', { reason: 'cloud' }); },
  'POST /cloud/scrape': async (b) => {
    if (runState()) throw new Error("A scrape is already running. Press Scrape now again when it's done.");
    await cloud();
    await account.start(ready!.box, !b?.full);
    sentOff();
  },
  'POST /cloud/stop': async () => { const r = runState(); if (r) await account.stop(r.id); },
  // On a site without a password, the link behind Scrape now was followed. Pressing Create happens on GitHub, so it can only watch.
  'POST /cloud/asked': sentOff,
  'GET /backup': () => mine.snapshot(),
  'POST /restore': async (b) => { if (b?.v !== 1 || !Array.isArray(b.searches) || typeof b.homes !== 'object') throw new Error('That is not a HouseScout backup file.'); await mine.apply({ ...b, synced: null }); emit('data', { reason: 'restore' }); },
};
/** Requests that only ask a question, even though they carry a body. */
const ASKS = /^\/(properties\/(query|many)|searches\/preview|export|geo\/|settings\/test)/;

export async function handle(method: string, url: string, body?: unknown): Promise<Answer> {
  const own = OWN[`${method} ${url}`];
  try {
    if (own) return { status: 200, json: JSON.parse(JSON.stringify((await own(body)) ?? { ok: true })) };
    const r = await router.handle(method, url, body);
    // The first look at GitHub may have come back while the searches were being sealed.
    if (method === 'GET' && url === '/bootstrap') { r.json.cloud = await cloud(); r.json.run = runState(); }
    if (r.status >= 400 || method === 'GET' || ASKS.test(url)) return r;
    const f = /^\/properties\/(\d+)\/facts$/.exec(url);
    if (f) mine.rememberFacts(Number(f[1]), body as any);
    if (/^\/searches/.test(url)) { mine.markCovered(); if (method !== 'DELETE') void mine.outlines([...(body as any).criteria.locations, ...(body as any).criteria.excludeLocations]); }
    mine.save();
    return r;
  } catch (e) { return { status: 400, json: { error: (e as Error).message } }; }
}

/** Newer listings are out. They go on screen with the next page load, so nothing moves under the reader. */
function arrived(added: number | null) { waiting = { added }; emit('data', { reason: 'cloud' }); }
async function newer() {
  const m: Meta | null = await fetch(`${DATA}meta.json?t=${Date.now()}`, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  if (!m || m.at <= (mine.published()?.at ?? '')) return false;
  arrived(null);
  return true;
}
function finished(l: Live | null) {
  over = l && { plan: l.plan, ok: l.state === 'done' };
  const have = mine.published()?.at ?? '';
  if (l?.data) { if (l.data.at > have) { localStorage.setItem(FRESH, JSON.stringify(l.data)); arrived(l.added); } }
  else if (l?.state === 'failed' && l.startedAt > have) { failed = l.url; emit('data', { reason: 'cloud' }); }
  // It went quiet before saying where the new listings are. They may still reach the site.
  else if (!l) { let n = 0; const t = setInterval(() => void newer().then((y) => { if (y || ++n > 8) clearInterval(t); }), 30_000); }
}

export function begin() {
  // The token this site used to need. Nothing reads it any more.
  localStorage.removeItem('housescout.token');
  onDone(finished);
  // Another tab changed something: take its version rather than write over it.
  addEventListener('storage', (e) => { if (e.key === mine.KEY && e.newValue) void mine.apply(mine.read()).then(() => emit('data', { reason: 'tab' })); });
  addEventListener('visibilitychange', () => { if (document.hidden) return; void look(); if (!waiting && !runState()) void newer(); });
  void look();
}
