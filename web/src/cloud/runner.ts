// Stands in for server/lib/runner.ts. Scrapes run on GitHub, so this follows the one in progress.
import { SLOT, type Live } from '../../../shared/plan.ts';
import type { RunState } from '../lib.tsx';
import { emit } from './bus.ts';
import { live } from './github.ts';

let current: RunState | null = null, plan: string | null = null, until = 0, timer = 0, lost = 0, ended = 0;
export const runState = () => current;
/** Which version of the searches the scrape in progress works from. */
export const runPlan = () => (current ? plan : null);
/** The server code calls these; the site goes through GitHub instead, from backend.ts. */
export const startRun = async () => null;
export const cancelRun = () => {};

/** Called once when a scrape ends. `l` is missing if it went quiet without saying how. */
let done: (l: Live | null) => void = () => {};
export const onDone = (f: typeof done) => { done = f; };

const toRun = (l: Live): RunState => ({ id: l.run, trigger: l.trigger, label: 'All searches and favorites', startedAt: l.startedAt, phase: l.phase, steps: l.steps.map((s) => ({ ...s, area: '', notes: [] })), found: l.found, added: l.added, changed: l.changed, matched: 0, details: l.details, queued: 0, pct: l.pct, left: l.left, fast: l.fast, url: l.url });

/** Looks now, then keeps looking: with every new file while a scrape runs or is expected, seldom otherwise. A hidden tab stops, and backend.ts calls this when it comes back. */
export async function look(expecting = false): Promise<void> {
  clearTimeout(timer);
  if (expecting) until = Date.now() + 5 * 60_000;
  try {
    const l = await live(), was = current;
    if (l?.state === 'running') { current = toRun(l); plan = l.plan; until = 0; lost = 0; }
    // One missing file can be a slow upload. Two in a row means it stopped.
    else if (!l && was && ++lost < 2) { /* look again */ }
    else {
      current = null;
      if (l ? ended !== l.run : was) { ended = l?.run ?? 0; done(l); }
    }
    if (JSON.stringify(was) !== JSON.stringify(current)) emit('run', current);
  } catch { /* offline, or GitHub is having trouble: the listings on screen are still good */ }
  // Just after the next file starts to count.
  const gap = current || Date.now() < until ? SLOT * 1000 - (Date.now() % (SLOT * 1000)) + 1500 : 5 * 60_000;
  timer = window.setTimeout(() => { if (!document.hidden) void look(); }, gap);
}
