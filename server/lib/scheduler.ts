// Runs at the chosen times. If the computer was asleep or off at the time, it catches up as soon as it can.
import { all } from './db.ts';
import { runState, startRun } from './runner.ts';
import { listSearches } from './searches.ts';
import { kv, settings } from './settings.ts';
import { props } from './store.ts';

const at = (base: Date, hhmm: string) => { const [h, m] = hhmm.split(':').map(Number); const d = new Date(base); d.setHours(h, m, 0, 0); return d; };
const slots = (from: number, to: number): Date[] => {
  const s = settings().schedule, out: Date[] = [];
  for (let d = from; d <= to; d++) { const day = new Date(); day.setDate(day.getDate() + d); if (s.days.includes(day.getDay())) for (const t of s.times) out.push(at(day, t)); }
  return out.sort((a, b) => +a - +b);
};
export const nextRun = (): string | null => (settings().schedule.enabled ? slots(0, 8).find((d) => +d > Date.now())?.toISOString() ?? null : null);

export function tick() {
  const s = settings().schedule;
  if (!s.enabled || !s.times.length) return;
  const due = slots(-2, 0).filter((d) => +d <= Date.now()).at(-1);
  if (!due) return;
  const handled = kv.get<string>('schedule.handled');
  if (!handled) { kv.set('schedule.handled', due.toISOString()); return; } // first start: wait for the next slot
  if (handled >= due.toISOString()) return;
  kv.set('schedule.handled', due.toISOString());
  const late = Date.now() - +due > 10 * 60_000;
  if (late && !s.catchUp) return;
  const last = all("SELECT started_at FROM runs WHERE trigger <> 'favorite' AND label = 'All searches and favorites' ORDER BY id DESC LIMIT 1")[0]?.started_at;
  if (last && last >= due.toISOString()) return;
  if (!listSearches().some((x) => x.active) && ![...props().values()].some((p) => p.favorite)) return;
  if (!runState()) console.log(`[schedule] ${late ? 'catching up on' : 'running'} the ${due.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })} scrape`);
  void startRun({ trigger: late ? 'catch-up' : 'schedule' });
}
export function startScheduler() { setTimeout(tick, 5000); setInterval(tick, 30_000); }
