// Plans and carries out scrapes: which sites, which areas, what to open in detail, and what to report afterwards.
import type { Criteria, LocationSpec, Property, PropType, SavedSearch } from '../../shared/types.ts';
import { SOURCES, sourceById } from '../sources/index.ts';
import type { Source, SweepEnd, Target } from '../sources/types.ts';
import { analyze } from './analyze.ts';
import { buildAlerts, deliver, storeAlerts } from './alerts.ts';
import { emit } from './bus.ts';
import { all, get, now, run, tx } from './db.ts';
import { boundary, inLocation } from './geo.ts';
import { ingest, retire, retireStale, type Change } from './ingest.ts';
import { matchesBasics } from './match.ts';
import type { RawListing } from './normalize.ts';
import { updateMarket, updateMortgage } from './market.ts';
import { getSearch, listSearches, updateMatches } from './searches.ts';
import { progress } from './progress.ts';
import { kv, settings } from './settings.ts';
import { props, refresh } from './store.ts';
import { sendSummary } from './summary.ts';

export interface Step { source: string; name: string; status: 'waiting' | 'running' | 'done' | 'partial' | 'failed' | 'skipped'; area: string; done: number; total: number; found: number; added: number; changed: number; pages: number; notes: string[]; ms: number; /** While running: when it started, and how much of the current area is read. */ at?: number; part?: number }
export interface RunState { id: number; trigger: string; label: string; startedAt: string; phase: string; steps: Step[]; found: number; added: number; changed: number; gone: number; matched: number; details: { done: number; total: number; most: number }; fast: boolean; budget: number; pct: number }
export interface RunRequest { trigger: 'schedule' | 'manual' | 'catch-up' | 'favorite'; searchId?: number; sources?: string[]; spec?: LocationSpec; label?: string; /** Read everything, even though someone is waiting. */ full?: boolean }

/** Limits for a scrape someone is waiting on. New homes and favorites come first; the scheduled runs do the rest. */
const FAST = { siteMs: 90_000, details: 20, quietPages: 2, areaMs: 8_000 };
const SLOW = new Set(SOURCES.filter((s) => s.slow).map((s) => s.id));

let current: { state: RunState; abort: AbortController } | null = null;
const queue: { req: RunRequest; resolve: (id: number | null) => void }[] = [];

export const runState = () => (current ? { ...current.state, queued: queue.length, ...progress(current.state, SLOW) } : null);
export const cancelRun = () => { queue.splice(0).forEach((q) => q.resolve(null)); current?.abort.abort(new Error('Stopped')); };
export const enabledSources = () => SOURCES.filter((s) => settings().sources[s.id] !== false);

let lastPush = 0;
function push(force = false) {
  if (!current || (!force && Date.now() - lastPush < 400)) return;
  lastPush = Date.now();
  emit('run', runState());
}

export function startRun(req: RunRequest): Promise<number | null> {
  // Pressing the button twice should not scrape twice.
  if (req.trigger !== 'favorite' && queue.some((q) => q.req.trigger !== 'favorite' && q.req.searchId === req.searchId && !q.req.sources)) return Promise.resolve(null);
  return new Promise((resolve) => { queue.push({ req, resolve }); void pump(); });
}
async function pump() {
  if (current || !queue.length) return;
  const { req, resolve } = queue.shift()!;
  let id: number | null = null;
  try { id = await execute(req); } catch (e) { console.error('[run]', e); } finally { current = null; emit('run', null); resolve(id); void pump(); }
}

/** Merges every active search into the fewest site visits that still cover all of them. */
export function plan(searches: SavedSearch[], sources: Source[], extra: LocationSpec[] = []): Map<string, Target[]> {
  const head = settings().scrape.compHeadroom, out = new Map<string, Target[]>();
  type Want = { spec: LocationSpec; c: Criteria | null };
  const wants: Want[] = [...searches.flatMap((s) => s.criteria.locations.map((spec) => ({ spec, c: s.criteria }))), ...extra.map((spec) => ({ spec, c: null }))];
  for (const src of sources) {
    const merged = new Map<string, Target>();
    for (const { spec, c } of wants) for (const t of src.targets(spec)) {
      // Reach above the price ceiling so finished homes nearby are on file as comps.
      const max = c?.priceMax && src.kind === 'mls' ? Math.round(c.priceMax * head) : undefined;
      const min = c?.priceMin && src.kind === 'mls' ? Math.round(c.priceMin * 0.6) : undefined;
      const types: PropType[] | undefined = src.kind === 'mls' && c?.types?.length ? c.types : undefined;
      const m = merged.get(t.scope);
      if (!m) { merged.set(t.scope, { ...t, priceMax: max, priceMin: min, types }); continue; }
      m.priceMax = m.priceMax && max ? Math.max(m.priceMax, max) : undefined;
      m.priceMin = m.priceMin && min ? Math.min(m.priceMin, min) : undefined;
      m.types = m.types && types ? [...new Set([...m.types, ...types])] : undefined;
    }
    out.set(src.id, [...merged.values()]);
  }
  return out;
}

async function execute(req: RunRequest): Promise<number> {
  const startedAt = now(), abort = new AbortController(), fast = req.trigger === 'manual' && !req.full && !req.sources;
  const only = req.searchId ? getSearch(req.searchId) : null;
  const searches = req.spec ? [] : only ? [only] : listSearches().filter((s) => s.active);
  const favs = [...props().values()].filter((p) => p.favorite || p.stage);
  // Watched homes outside every search still need their ZIP checked.
  const favZips: LocationSpec[] = req.spec || only ? [] : [...new Map(favs.filter((p) => p.zip && p.state && !searches.some((s) => s.criteria.locations.some((l) => l.kind !== 'state' && inLocation(p, l)))).map((p) => [p.zip, { kind: 'zip', zip: p.zip, state: p.state } as LocationSpec])).values()];
  const label = req.label ?? (only ? only.name : 'All searches and favorites');
  const id = Number(run('INSERT INTO runs(trigger, label, started_at, status) VALUES (?,?,?,?)', req.trigger, label, startedAt, 'running').lastInsertRowid);
  const state: RunState = { id, trigger: req.trigger, label, startedAt, phase: 'Planning', steps: [], found: 0, added: 0, changed: 0, gone: 0, matched: 0, details: { done: 0, total: 0, most: req.trigger === 'favorite' ? 0 : fast ? FAST.details : settings().scrape.maxDetails }, fast, budget: fast ? FAST.siteMs : settings().scrape.maxMinutes * 60_000, pct: 0 };
  current = { state, abort };
  push(true);

  let sources = enabledSources().filter((s) => !req.sources || req.sources.includes(s.id));
  if (req.trigger === 'favorite') sources = sources.filter((s) => s.kind === 'mls');
  // The slowest site mostly repeats another one, so nobody should have to wait for it.
  if (fast && sources.some((s) => !s.slow && s.kind === 'mls')) sources = sources.filter((s) => !s.slow);
  const changes: Change[] = [], touched = new Set<number>();
  let status = 'done';
  try {
    // City and county outlines make location matching exact. Fetch them once; they are kept.
    const specs = [...searches.flatMap((s) => [...s.criteria.locations, ...s.criteria.excludeLocations])].filter((l) => l.kind === 'city' || l.kind === 'county');
    await Promise.all(specs.map((l) => boundary(l)));
    void updateMortgage();
    const targets = plan(searches, sources, req.spec ? [req.spec] : favZips);
    state.steps = sources.map((s) => ({ source: s.id, name: s.name, status: targets.get(s.id)!.length ? 'waiting' : 'skipped', area: '', done: 0, total: targets.get(s.id)!.length, found: 0, added: 0, changed: 0, pages: 0, notes: targets.get(s.id)!.length ? [] : [s.kind === 'mls' ? 'Needs a city, county, ZIP or map area. Whole states are too large.' : 'Nothing in range'], ms: 0 }));
    state.phase = 'Reading listings';
    push(true);
    // Different sites run side by side; each site only ever gets one request at a time.
    const sweep = (list: Source[]) => Promise.all(list.map((s) => sweepSource(s, targets.get(s.id)!, state.steps.find((x) => x.source === s.id)!, state, abort.signal, changes, touched)));
    const slow = sweep(sources.filter((s) => s.slow));
    await sweep(sources.filter((s) => !s.slow));
    abort.signal.throwIfAborted();

    if (req.trigger !== 'favorite') {
      if (fast) await verifyWatched(startedAt, abort.signal, changes, touched);
      state.phase = 'Opening listing pages';
      await enrich(searches, state, abort.signal, changes, touched);
      state.phase = 'Finishing the slower sites';
      push(true);
      await slow;
      abort.signal.throwIfAborted();
      if (!fast) await verifyWatched(startedAt, abort.signal, changes, touched);
    }
    await slow;
    abort.signal.throwIfAborted();
  } catch (e) {
    status = abort.signal.aborted ? 'stopped' : 'failed';
    if (!abort.signal.aborted) console.error('[run]', e);
  }

  // Whatever was gathered is still worth scoring, even after a stop.
  state.phase = 'Running the numbers';
  push(true);
  if (status === 'done' && req.trigger !== 'favorite') { const old = retireStale(settings().scrape.staleDays); changes.push(...old); old.forEach((c) => touched.add(c.propertyId)); }
  refresh(touched);
  await analyze();
  state.gone = new Set(changes.filter((c) => c.type === 'gone').map((c) => c.propertyId)).size;

  const every = listSearches().filter((s) => s.active), first = new Set(every.filter((s) => !s.lastRunAt).map((s) => s.id));
  const fresh = every.map((search) => ({ search, ids: updateMatches(search.id), first: first.has(search.id) }));
  state.matched = fresh.reduce((n, f) => n + f.ids.length, 0);
  const bySearch = new Map<number, SavedSearch[]>();
  for (const r of all('SELECT search_id s, property_id p FROM matches')) { const s = every.find((x) => x.id === r.s); if (s) (bySearch.get(r.p) ?? bySearch.set(r.p, []).get(r.p)!).push(s); }
  const alerts = buildAlerts(changes, fresh, (p) => bySearch.get(p) ?? []);
  storeAlerts(alerts);
  if (status !== 'failed') for (const s of searches) run('UPDATE searches SET last_run_at = ? WHERE id = ?', now(), s.id);

  const failed = state.steps.filter((s) => s.status === 'failed').length;
  if (status === 'done' && failed) status = failed === state.steps.filter((s) => s.status !== 'skipped').length ? 'failed' : 'partial';
  for (const s of state.steps) { delete s.at; delete s.part; }
  run('UPDATE runs SET finished_at = ?, status = ?, found = ?, added = ?, changed = ?, gone = ?, matched = ?, steps = ? WHERE id = ?', now(), status, state.found, state.added, state.changed, state.gone, state.matched, JSON.stringify(state.steps), id);
  run('DELETE FROM runs WHERE id NOT IN (SELECT id FROM runs ORDER BY id DESC LIMIT 300)');
  emit('data', { reason: 'run' });
  void updateMarket().then(() => {});

  const toSend = alerts.filter((a) => a.push);
  if (toSend.length || (!settings().notify.onlyWhenNew && req.trigger === 'schedule'))
    void deliver(toSend.length ? `HouseScout: ${toSend.length} update${toSend.length === 1 ? '' : 's'}` : 'HouseScout: nothing new this run', toSend.length ? toSend : [{ title: 'No changes', body: `${state.found} listings checked` }]);
  if (status !== 'failed' && req.trigger !== 'favorite') await sendSummary(req.trigger === 'manual' ? 'manual' : 'schedule', startedAt);
  return id;
}

async function sweepSource(src: Source, targets: Target[], step: Step, state: RunState, signal: AbortSignal, changes: Change[], touched: Set<number>) {
  if (!targets.length) return;
  const t0 = Date.now(), pages = settings().scrape.maxPages, { budget, fast } = state, room = () => budget - (Date.now() - t0);
  step.at = t0;
  // Areas read longest ago go first, so a slow site works its way round over several runs.
  const seenAt = kv.get<Record<string, string>>(`swept.${src.id}`) ?? {}, mine = new Set<number>();
  targets = [...targets].sort((a, b) => (seenAt[a.scope] ?? '').localeCompare(seenAt[b.scope] ?? ''));
  step.status = 'running';
  let failures = 0, partial = false;
  const note = (s: string) => { if (step.notes.length < 6 && !step.notes.includes(s)) step.notes.push(s); };

  interface Job { t: Target; began: string; it: AsyncGenerator<RawListing[], SweepEnd>; read: number; quiet: number }
  const cut: Job[] = [];
  /** Reads an area until it ends, holds nothing new, or its share of the time is up. */
  const work = async (j: Job, until: number) => {
    const { t, began } = j;
    step.area = t.label;
    try {
      for (;;) {
        const r = await j.it.next();
        if (r.done) {
          if (r.value.note) note(r.value.note);
          if (!r.value.complete) partial = true;
          else {
            // A price band or type filter hides listings without them having gone anywhere, so skip those.
            const gone = tx(() => retire(src.id, t.scope, began, (l) => (t.priceMax && l.price > t.priceMax) || (t.priceMin && l.price < t.priceMin) || (!!t.types && !t.types.includes(get('SELECT type FROM properties WHERE id = ?', l.property_id)?.type))));
            changes.push(...gone);
            gone.forEach((c) => touched.add(c.propertyId));
          }
          break;
        }
        let news = 0;
        tx(() => {
          for (const l of r.value) {
            const res = ingest(l, t.scope);
            touched.add(res.id);
            mine.add(res.id);
            changes.push(...res.changes);
            news += res.changes.length;
            step.found++; state.found++;
            if (res.changes.some((c) => c.type === 'new')) { step.added++; state.added++; } else if (res.changes.length) { step.changed++; state.changed++; }
          }
        });
        push();
        j.quiet = news || !r.value.length ? 0 : j.quiet + 1;
        if (fast && src.newestFirst && j.quiet >= FAST.quietPages) { note('Stopped at homes already on file.'); await j.it.return({ complete: false }); break; }
        if (Date.now() > until) { cut.push(j); break; }
      }
      seenAt[t.scope] = began;
      failures = 0;
    } catch (e) {
      if (signal.aborted) return;
      note(`${t.label}: ${(e as Error).message}`);
      failures++;
      partial = true;
      // A site that keeps refusing gets left alone until the next run.
      if (failures >= 3 || targets.length === 1) step.status = 'failed';
    }
  };

  for (const t of targets) {
    if (signal.aborted) break;
    if (step.done && (room() < 0 || step.pages >= pages)) { partial = true; note(`${fast ? 'Fast scrape.' : `Reached the ${step.pages >= pages ? 'page' : 'time'} limit.`} ${targets.length - step.done} area${targets.length - step.done === 1 ? '' : 's'} go first next run.`); break; }
    step.part = 0;
    const j: Job = { t, began: now(), read: 0, quiet: 0, it: src.sweep(t, { signal, maxPages: Math.max(1, pages - step.pages), page: (of) => { step.pages++; j.read++; if (of) step.part = Math.min(0.99, j.read / of); push(); } }) };
    // In a hurry, several areas share the time, so the first one can't use it all.
    await work(j, fast ? Date.now() + Math.max(FAST.areaMs, room() / (targets.length - step.done)) : Infinity);
    if ((step.status as Step['status']) === 'failed') break;
    step.done++;
    step.part = 0;
    push();
  }
  // Areas cut short carry on with the time the quick ones left.
  const more = step.done === targets.length ? cut.splice(0) : [];
  for (const [i, j] of more.entries()) {
    if (signal.aborted || room() < 3000) { cut.push(j); continue; }
    step.done = targets.length - (more.length - i);
    await work(j, Date.now() + room() / (more.length - i));
    step.done = targets.length;
  }
  for (const j of cut) { partial = true; note('Fast scrape. The next scheduled run reads the rest.'); await j.it.return({ complete: false }); }
  kv.set(`swept.${src.id}`, seenAt);
  // Score this site's homes now, so results show up while slower sites are still being read.
  if (mine.size && !signal.aborted) { refresh(mine); await analyze(mine); emit('data', { reason: 'progress' }); }
  step.ms = Date.now() - t0;
  step.area = '';
  if ((step.status as Step['status']) !== 'failed') step.status = signal.aborted || partial ? 'partial' : 'done';
  push(true);
}

const detailUrl = (id: number) => all('SELECT source, url FROM listings WHERE property_id = ? AND active = 1', id).find((l) => sourceById.get(l.source)?.detail && l.source !== 'craigslist');

/** Opens individual listing pages for remarks, systems and taxes: favorites first, then whatever scores highest so far. */
async function enrich(searches: SavedSearch[], state: RunState, signal: AbortSignal, changes: Change[], touched: Set<number>) {
  const old = Date.now() - 21 * 86_400_000;
  const rank = (p: Property) => (p.favorite || p.stage ? 1000 : 0) + (p.detailAt ? 0 : 5) + (p.metrics?.score ?? 0);
  const todo = [...props().values()].filter((p) => {
    if (p.detailAt && +new Date(p.detailAt) > old && !(p.lastPriceChangeAt && p.lastPriceChangeAt > p.detailAt)) return false;
    if (state.fast && (p.detailAt || p.firstSeen < state.startedAt) && !p.favorite && !p.stage) return false;
    return !p.hidden && (p.favorite || !!p.stage || searches.some((s) => matchesBasics(p, s.criteria)));
  }).sort((a, b) => rank(b) - rank(a)).map((p) => ({ p, l: detailUrl(p.id) })).filter((x) => x.l).slice(0, state.details.most);
  state.details.total = todo.length;
  push(true);
  let misses = 0;
  for (const { p, l } of todo) {
    if (signal.aborted) return;
    try {
      const d = await sourceById.get(l.source)!.detail!(l.url, signal);
      if (d && d.address) { const r = tx(() => ingest(d, null)); changes.push(...r.changes); touched.add(r.id); }
      misses = 0;
    } catch (e) { if (signal.aborted) return; if (++misses >= 5) { state.steps.find((s) => s.source === l.source)?.notes.push(`Stopped opening pages: ${(e as Error).message}`); return; } }
    touched.add(p.id);
    state.details.done++;
    push();
  }
}

/** Favorites get a definite answer: if a sweep missed one, its own page settles whether it is gone. */
async function verifyWatched(startedAt: string, signal: AbortSignal, changes: Change[], touched: Set<number>) {
  const rows = all(`SELECT l.* FROM listings l JOIN tracking t ON t.property_id = l.property_id WHERE l.active = 1 AND l.last_seen < ? AND l.source <> 'manual' AND (t.favorite = 1 OR t.stage IS NOT NULL)`, startedAt);
  for (const l of rows.slice(0, 40)) {
    const src = sourceById.get(l.source);
    if (!src?.detail || signal.aborted) continue;
    try {
      const d = await src.detail(l.url, signal);
      if (d && d.address) changes.push(...tx(() => ingest(d, null)).changes);
      touched.add(l.property_id);
    } catch { /* checked again next run */ }
  }
}

/** Marks a run left hanging by a crash or shutdown. */
export const cleanUpRuns = () => run("UPDATE runs SET status = 'stopped', finished_at = COALESCE(finished_at, ?) WHERE status = 'running'", now());
