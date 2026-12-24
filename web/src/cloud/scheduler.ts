// Stands in for server/lib/scheduler.ts. GitHub keeps the timetable; this only reads it out.
import { TIMES_UTC } from '../../../shared/plan.ts';

export function nextRun(from = Date.now()): string {
  const all = [0, 1].flatMap((d) => TIMES_UTC.map((t) => { const [h, m] = t.split(':').map(Number), x = new Date(from); x.setUTCDate(x.getUTCDate() + d); x.setUTCHours(h, m, 0, 0); return +x; }));
  return new Date(Math.min(...all.filter((t) => t > from))).toISOString();
}
