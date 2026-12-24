// How far along a scrape is, and roughly how long it has left. Page counts are used where a site gives them, time limits where not.
import type { RunState, Step } from './runner.ts';

const OVER = new Set(['done', 'partial', 'failed', 'skipped']), PAGE_MS = 2200;

/** Milliseconds one site still needs, from how much of it is read so far. It can never need more than its time limit. */
function stepLeft(s: Step, budget: number, now: number): number {
  if (OVER.has(s.status)) return 0;
  if (!s.at) return budget * 0.6;
  const took = now - s.at, f = Math.min(0.99, (s.done + (s.part ?? 0)) / Math.max(1, s.total));
  return Math.max(1000, Math.min(budget - took, f > 0.03 && took > 4000 ? (took * (1 - f)) / f : budget * 0.6));
}

export function progress(r: RunState, slow: Set<string>, now = Date.now()): { pct: number; left: number } {
  const longest = (list: Step[]) => Math.max(0, ...list.map((s) => stepLeft(s, r.budget, now)));
  const later = longest(r.steps.filter((s) => slow.has(s.source))), finish = 8000;
  const pages = r.details.total ? (r.details.total - r.details.done) * PAGE_MS : r.phase === 'Opening listing pages' ? 0 : r.details.most * PAGE_MS;
  const left = r.phase === 'Running the numbers' ? finish
    : (r.phase === 'Finishing the slower sites' ? later : r.phase === 'Opening listing pages' ? Math.max(pages, later) : Math.max(longest(r.steps.filter((s) => !slow.has(s.source))) + pages, later)) + finish;
  const took = now - +new Date(r.startedAt);
  // A new estimate may move the finish line, but the bar itself never runs backwards.
  r.pct = Math.max(r.pct, Math.min(99, Math.round((took / (took + left)) * 1000) / 10));
  return { pct: r.pct, left: Math.round(left / 1000) };
}
