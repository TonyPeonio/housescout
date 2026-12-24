import type { Criteria, NotifyPrefs, SavedSearch } from '../../shared/types.ts';
import { all, get, now, run, tx } from './db.ts';
import { matches } from './match.ts';
import { props } from './store.ts';

export const NOTIFY_DEFAULT: NotifyPrefs = { newMatch: true, priceDrop: true, statusChange: false, backOnMarket: true, push: true };
const row = (r: any): SavedSearch => ({
  id: r.id, name: r.name, strategy: r.strategy, active: !!r.active, color: r.color, createdAt: r.created_at, lastRunAt: r.last_run_at,
  criteria: { locations: [], excludeLocations: [], ...JSON.parse(r.criteria) }, notify: { ...NOTIFY_DEFAULT, ...JSON.parse(r.notify) },
});
export const listSearches = () => all('SELECT * FROM searches ORDER BY id').map(row);
export const getSearch = (id: number) => { const r = get('SELECT * FROM searches WHERE id = ?', id); return r ? row(r) : null; };

export function withCounts(): SavedSearch[] {
  const seen = new Map<number, number>();
  for (const r of all(`SELECT m.search_id s, count(*) n FROM matches m LEFT JOIN tracking t ON t.property_id = m.property_id WHERE m.current = 1 AND t.seen_at IS NULL AND COALESCE(t.hidden, 0) = 0 GROUP BY 1`)) seen.set(r.s, r.n);
  return listSearches().map((s) => ({ ...s, matchCount: matching(s.criteria).length, newCount: seen.get(s.id) ?? 0 }));
}
export const matching = (c: Criteria, showHidden = false) => [...props().values()].filter((p) => (showHidden || !p.hidden) && matches(p, c));

export function saveSearch(id: number | null, s: Partial<SavedSearch>): SavedSearch {
  const cur = id ? getSearch(id) : null;
  const v = { name: 'New search', strategy: 'either', active: true, color: '#1f5fbf', criteria: { locations: [], excludeLocations: [] } as Criteria, notify: NOTIFY_DEFAULT, ...cur, ...s };
  const args = [String(v.name).slice(0, 80) || 'New search', v.strategy, v.active, v.color, JSON.stringify(v.criteria), JSON.stringify(v.notify)] as const;
  if (id) run('UPDATE searches SET name = ?, strategy = ?, active = ?, color = ?, criteria = ?, notify = ? WHERE id = ?', ...args, id);
  else id = Number(run('INSERT INTO searches(name, strategy, active, color, criteria, notify, created_at) VALUES (?,?,?,?,?,?,?)', ...args, now()).lastInsertRowid);
  updateMatches(id);
  return getSearch(id)!;
}

/** Syncs one search's match list and returns the properties that just started matching. */
export function updateMatches(id: number): number[] {
  const s = getSearch(id);
  if (!s) return [];
  const hits = new Set(matching(s.criteria, true).map((p) => p.id));
  const had = new Map(all('SELECT property_id p, current c FROM matches WHERE search_id = ?', id).map((r) => [r.p, r.c]));
  const fresh: number[] = [], at = now();
  tx(() => {
    for (const p of hits) {
      if (!had.has(p)) { fresh.push(p); run('INSERT INTO matches(search_id, property_id, first_at) VALUES (?,?,?)', id, p, at); }
      else if (!had.get(p)) run('UPDATE matches SET current = 1 WHERE search_id = ? AND property_id = ?', id, p);
    }
    for (const [p, c] of had) if (c && !hits.has(p)) run('UPDATE matches SET current = 0 WHERE search_id = ? AND property_id = ?', id, p);
  });
  return fresh;
}
