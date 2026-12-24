// Stands in for server/lib/runner.ts. Scrapes run on GitHub, so this only reports on the one in progress.
import type { RunState } from '../lib.tsx';
import { emit } from './bus.ts';
import { connected, latest } from './github.ts';

let current: RunState | null = null, wait = 0, timer = 0;
export const runState = () => current;
/** The server code calls these; the site asks GitHub instead, from backend.ts. */
export const startRun = async () => null;
export const cancelRun = () => {};

let done: (ok: boolean, url: string) => void = () => {};
export const onDone = (f: typeof done) => { done = f; };

/** Looks at GitHub now, then keeps looking: often while a scrape is running, seldom otherwise, and never from a hidden tab. */
export async function look(expecting = false): Promise<void> {
  clearTimeout(timer);
  if (expecting) wait = Date.now() + 90_000;
  try {
    const r = await latest(), was = current;
    current = r && r.status !== 'completed' ? { id: r.id, trigger: r.event === 'schedule' ? 'schedule' : 'manual', label: 'All searches and favorites', startedAt: r.run_started_at, phase: r.status === 'in_progress' ? 'Scraping on GitHub' : 'Waiting for GitHub to start', steps: [], found: 0, added: 0, changed: 0, matched: 0, details: { done: 0, total: 0 }, queued: 0 } : null;
    if (current) wait = 0;
    if (JSON.stringify(was) !== JSON.stringify(current)) emit('run', current);
    if (was && !current && r?.id === was.id) done(r.conclusion === 'success', r.html_url);
  } catch { /* the listings on screen are still good; try again later */ }
  // Without a token GitHub allows 60 looks an hour.
  const gap = current || Date.now() < wait ? (connected() ? 15_000 : 90_000) : 10 * 60_000;
  timer = window.setTimeout(() => { if (document.hidden) addEventListener('visibilitychange', () => void look(), { once: true }); else void look(); }, gap);
}
