// Runs server/api.ts inside the page and adds what differs on GitHub Pages: saving in the browser and scraping through GitHub.
import { api } from '../../../server/api.ts';
import { fingerprint, type Meta } from '../../../shared/plan.ts';
import type { Cloud } from '../lib.tsx';
import { emit, listen } from './bus.ts';
import type { Answer, Router } from './express.ts';
import * as github from './github.ts';
import * as mine from './personal.ts';
import { look, onDone, runState } from './runner.ts';

const router = api as unknown as ReturnType<typeof Router>, SENT = 'housescout.sent', DATA = `${import.meta.env.BASE_URL}data/`;
let failed: string | null = null, waiting = false, sendError: string | null = null, timer = 0;
export { listen };

const mark = () => fingerprint(mine.plan());
const cloud = (): Cloud => ({ repo: github.repo, url: github.workflowUrl, connected: github.connected(), sent: localStorage.getItem(SENT) === mark(), sendError, failed, waiting, at: mine.published()?.at ?? null });

/** Hands the current searches and favorites to the scraper if they changed since last time. */
async function send(): Promise<void> {
  clearTimeout(timer);
  if (!github.connected()) return;
  const m = mark();
  if (localStorage.getItem(SENT) === m) return;
  try { await github.sendPlan(mine.plan()); localStorage.setItem(SENT, m); sendError = null; }
  catch (e) { sendError = (e as Error).message; throw e; } finally { emit('data', { reason: 'cloud' }); }
}
const sendSoon = () => { clearTimeout(timer); if (github.connected()) timer = window.setTimeout(() => void send().catch(() => {}), 2500); };

async function scrape() {
  if (!github.connected()) throw new Error('Connect the site to GitHub in Settings first, or press "Run workflow" on GitHub.');
  if (runState()) throw new Error('A scrape is already running.');
  await send();
  await github.start();
  failed = null;
  void look(true);
}

type Own = (body: any, id: number) => unknown;
const OWN: Record<string, Own> = {
  'POST /runs': () => scrape(),
  'POST /runs/cancel': async () => { const r = runState(); if (r) { if (!github.connected()) throw new Error('Connect the site to GitHub in Settings first, or stop it on GitHub.'); await github.stop(r.id); void look(); } },
  'POST /cloud/connect': async (b) => { await github.connect(b.token); await send(); void look(); },
  'POST /cloud/disconnect': () => { github.disconnect(); localStorage.removeItem(SENT); },
  'POST /cloud/send': async () => { localStorage.removeItem(SENT); await send(); },
  'GET /backup': () => mine.snapshot(),
  'POST /restore': async (b) => { if (b?.v !== 1 || !Array.isArray(b.searches) || typeof b.homes !== 'object') throw new Error('That is not a HouseScout backup file.'); await mine.apply({ ...b, synced: null }); emit('data', { reason: 'restore' }); },
};
/** Requests that only ask a question, even though they carry a body. */
const ASKS = /^\/(properties\/(query|many)|searches\/preview|export|geo\/|settings\/test)/;

export async function handle(method: string, url: string, body?: unknown): Promise<Answer> {
  const own = OWN[`${method} ${url}`];
  try {
    if (own) return { status: 200, json: JSON.parse(JSON.stringify((await own(body, 0)) ?? { ok: true })) };
    const r = await router.handle(method, url, body);
    if (method === 'GET' && url === '/bootstrap') r.json.cloud = cloud();
    if (r.status >= 400 || method === 'GET' || ASKS.test(url)) return r;
    const f = /^\/properties\/(\d+)\/facts$/.exec(url);
    if (f) mine.rememberFacts(Number(f[1]), body as any);
    if (/^\/searches/.test(url)) { mine.markCovered(); if (method !== 'DELETE') void mine.outlines([...(body as any).criteria.locations, ...(body as any).criteria.excludeLocations]); }
    mine.save();
    sendSoon();
    // A new address is worth looking for straight away.
    if (url === '/favorites' && github.connected() && !runState() && r.json.some((x: any) => x.id && !x.found)) await scrape().catch(() => {});
    return r;
  } catch (e) { return { status: 400, json: { error: (e as Error).message } }; }
}

async function newer() {
  const m: Meta | null = await fetch(`${DATA}meta.json?t=${Date.now()}`, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  if (!m || m.at <= (mine.published()?.at ?? '')) return false;
  waiting = true;
  emit('data', { reason: 'cloud' });
  return true;
}

export function begin() {
  onDone((ok, url) => {
    if (!ok) { failed = url; emit('data', { reason: 'cloud' }); return; }
    // The new files take a moment to reach every copy of the site.
    let n = 0; const t = setInterval(() => void newer().then((y) => { if (y || ++n > 20) clearInterval(t); }), 15_000);
  });
  // Another tab changed something: take its version rather than write over it.
  addEventListener('storage', (e) => { if (e.key === mine.KEY && e.newValue) void mine.apply(mine.read()).then(() => emit('data', { reason: 'tab' })); });
  addEventListener('visibilitychange', () => { if (!document.hidden && !waiting) void newer(); });
  void look();
}
