import { Router, json, type NextFunction, type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import type { Criteria, Property } from '../shared/types.ts';
import { suggestPlan } from '../shared/rehab.ts';
import { analyze, assumptionsFor, buildIndex, findComps } from './lib/analyze.ts';
import { deliver, unread } from './lib/alerts.ts';
import { preview, testSummary } from './lib/summary.ts';
import { emit, subscribe } from './lib/bus.ts';
import { RULES } from './lib/condition.ts';
import { all, DATA_DIR, db, get, now, run } from './lib/db.ts';
import { boundary, geocode, suggest } from './lib/geo.ts';
import { ingest } from './lib/ingest.ts';
import { sortBy } from './lib/match.ts';
import { allZipMarkets, marketStatus, mortgageRate, updateMarket, zipMarket } from './lib/market.ts';
import { cancelRun, runState, startRun } from './lib/runner.ts';
import { nextRun } from './lib/scheduler.ts';
import { matching, saveSearch, withCounts } from './lib/searches.ts';
import { acceptSettings, publicSettings, settings } from './lib/settings.ts';
import { prop, props } from './lib/store.ts';
import { addFavorite, floodZone, notesFor, rentcast, setFacts, track, UserError } from './lib/track.ts';
import { SOURCES, sourceById } from './sources/index.ts';

export const api = Router();
api.use(json({ limit: '2mb' }));
const h = (fn: (req: Request, res: Response) => unknown) => async (req: Request, res: Response, next: NextFunction) => {
  try { const r = await fn(req, res); if (!res.headersSent) res.json(r ?? { ok: true }); } catch (e) { next(e); }
};
const idOf = (req: Request) => Number(req.params.id);
const need = (id: number): Property => { const p = prop(id); if (!p) throw new UserError('That property is no longer on file'); return p; };
const changed = (reason: string) => emit('data', { reason });

/** Everything a list or map needs, without the long text. */
const slim = (p: Property) => {
  const { description: _d, features: _f, rehabPlan: _r, metrics, photos, signals, ...rest } = p;
  return { ...rest, photo: photos[0] ?? null, photoCount: photos.length, signals: signals.map(({ key, label, group }) => ({ key, label, group })), metrics: metrics && { ...metrics, scoreParts: undefined } };
};
const asCriteria = (c: any): Criteria => ({ ...c, locations: Array.isArray(c?.locations) ? c.locations : [], excludeLocations: Array.isArray(c?.excludeLocations) ? c.excludeLocations : [] });

api.get('/bootstrap', h(() => ({
  settings: publicSettings(), searches: withCounts(), run: runState(), unread: unread(), rate: mortgageRate(), market: marketStatus(), nextRun: nextRun(), total: props().size,
  sources: SOURCES.map((s) => ({ id: s.id, name: s.name, kind: s.kind, home: s.home, about: s.about, enabled: settings().sources[s.id] !== false })),
  signals: RULES.map(({ key, label, group }) => ({ key, label, group })),
})));
api.get('/stream', (_req, res) => subscribe(res));

// ---------------------------------------------------------------- places
api.get('/geo/suggest', h((req) => suggest(String(req.query.q ?? ''))));
api.get('/geo/address', h((req) => geocode(String(req.query.q ?? ''))));
api.post('/geo/boundary', h((req) => boundary(req.body.spec)));

// ---------------------------------------------------------------- properties
api.post('/properties/query', h((req) => {
  const { criteria, sort = 'score', dir = 'desc', offset = 0, limit = 60, showHidden = false, unseen = false, map = false } = req.body;
  let list = matching(asCriteria(criteria), showHidden);
  if (unseen) list = list.filter((p) => !p.seenAt);
  const nums = (f: (p: Property) => number | null | undefined) => list.map(f).filter((n): n is number => n != null).sort((a, b) => a - b);
  const mid = (a: number[]) => (a.length ? a[a.length >> 1] : null);
  const stats = { total: list.length, medianPrice: mid(nums((p) => p.price)), medianProfit: mid(nums((p) => p.metrics?.flipProfit)), medianCap: mid(nums((p) => p.metrics?.capRate)), underMao: list.filter((p) => p.price && p.metrics?.mao && p.price <= p.metrics.mao).length, cuts: list.filter((p) => p.priceCuts > 0).length, unseen: list.filter((p) => !p.seenAt).length };
  if (map) return { stats, pins: list.filter((p) => p.lat != null).slice(0, 6000).map((p) => ({ id: p.id, lat: p.lat, lng: p.lng, price: p.price, score: p.metrics?.score ?? 0, status: p.status, fav: p.favorite, bid: p.priceKind.endsWith('bid') })) };
  return { stats, rows: sortBy(list, sort, dir).slice(offset, offset + Math.min(limit, 300)).map(slim) };
}));

api.get('/properties/:id', h((req) => {
  const p = need(idOf(req)), a = assumptionsFor(p);
  const comps = findComps(p, buildIndex(), a).slice(0, 40);
  const zm = zipMarket(p.zip);
  const listings = all('SELECT source, url, price, price_kind AS priceKind, status, agent, mls_id AS mlsId, first_seen AS firstSeen, last_seen AS lastSeen, active FROM listings WHERE property_id = ? ORDER BY active DESC, last_seen DESC', p.id)
    .map((l) => ({ ...l, name: sourceById.get(l.source)?.name ?? 'Entered by you' }));
  return {
    property: p, listings, comps, zip: zm ?? null, assumptions: a, rate: mortgageRate(),
    events: all('SELECT at, type, old, new, source FROM events WHERE property_id = ? ORDER BY at, id', p.id), notes: notesFor(p.id),
    suggestedPlan: suggestPlan(settings().costBook, p.grade, p.signals.map((s) => s.key), { sqft: p.sqft, beds: p.beds, baths: p.baths, stories: p.stories, units: p.units }),
    searches: all('SELECT s.id, s.name, s.color FROM matches m JOIN searches s ON s.id = m.search_id WHERE m.property_id = ? AND m.current = 1', p.id),
  };
}));
api.post('/properties/many', h((req) => (req.body.ids as number[]).slice(0, 8).map((i) => prop(i)).filter(Boolean)));
api.post('/properties/:id/seen', h((req) => { need(idOf(req)); track(idOf(req), { seen: true }); }));
api.post('/properties/seen', h((req) => { for (const id of (req.body.ids as number[]).slice(0, 2000)) if (prop(id) && !prop(id)!.seenAt) track(id, { seen: true }); changed('seen'); }));
api.get('/properties/:id/flood', h((req) => floodZone(need(idOf(req)))));
api.post('/properties/:id/refresh', h(async (req) => {
  const p = need(idOf(req));
  const l = all('SELECT source, url FROM listings WHERE property_id = ? AND active = 1', p.id).find((x) => sourceById.get(x.source)?.detail);
  if (!l) { if (p.zip) void startRun({ trigger: 'favorite', spec: { kind: 'zip', zip: p.zip, state: p.state }, label: `Checking ${p.address}` }); return { queued: true }; }
  const d = await sourceById.get(l.source)!.detail!(l.url);
  if (d?.address) ingest(d, null);
  (await import('./lib/store.ts')).refresh([p.id]);
  await analyze([p.id]);
  return { queued: false, gone: !d };
}));
api.patch('/properties/:id/track', h(async (req) => {
  const p = need(idOf(req)), b = req.body;
  track(p.id, b);
  if ('overrides' in b || 'rehabPlan' in b) await analyze([p.id]);
  changed('track');
  return prop(p.id);
}));
api.patch('/properties/:id/facts', h(async (req) => { need(idOf(req)); await setFacts(idOf(req), req.body); changed('facts'); return prop(idOf(req)); }));
api.post('/properties/:id/notes', h((req) => { need(idOf(req)); const { body, kind = 'note', amount = null } = req.body; if (!String(body ?? '').trim() && !amount) throw new UserError('Write something first'); run('INSERT INTO notes(property_id, at, kind, body, amount) VALUES (?,?,?,?,?)', idOf(req), now(), kind, String(body ?? ''), amount); return notesFor(idOf(req)); }));
api.delete('/notes/:id', h((req) => { run('DELETE FROM notes WHERE id = ?', idOf(req)); }));
api.post('/properties/:id/comps', h(async (req) => {
  const p = need(idOf(req)), b = req.body;
  if (!(b.price > 0) || !String(b.address ?? '').trim()) throw new UserError('A comp needs an address and a sale price');
  const g = await geocode(/\d{5}|,/.test(b.address) ? b.address : `${b.address}, ${p.city}, ${p.state} ${p.zip}`).catch(() => null);
  run('INSERT OR REPLACE INTO comps(property_id, address, city, state, zip, lat, lng, price, sqft, beds, baths, year_built, type, sold_date, source) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)', p.id, String(b.address).split(',')[0], g?.city ?? p.city, p.state, g?.zip ?? p.zip, g?.lat, g?.lng, b.price, b.sqft || null, b.beds || null, b.baths || null, b.yearBuilt || null, p.type, b.soldDate || now().slice(0, 10), 'manual');
  await analyze([p.id]);
}));
api.delete('/comps/:id', h(async (req) => { const c = get('SELECT property_id FROM comps WHERE id = ?', idOf(req)); run('DELETE FROM comps WHERE id = ?', idOf(req)); if (c?.property_id) await analyze([c.property_id]); }));
api.post('/properties/:id/rentcast', h((req) => { need(idOf(req)); return rentcast(idOf(req), req.body.what); }));

// ---------------------------------------------------------------- favorites
api.get('/favorites', h(() => [...props().values()].filter((p) => p.favorite).sort((a, b) => (b.favoritedAt ?? '').localeCompare(a.favoritedAt ?? '')).map((p) => ({ ...slim(p), history: all("SELECT at, type, old, new FROM events WHERE property_id = ? AND type IN ('listed','price') ORDER BY at, id", p.id) }))));
api.post('/favorites', h(async (req) => {
  const lines = String(req.body.input ?? '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean).slice(0, 50);
  if (!lines.length) throw new UserError('Enter an address first');
  const results: { input: string; id?: number; found?: boolean; lookingUp?: boolean; error?: string }[] = [];
  for (const input of lines) { try { results.push({ input, ...(await addFavorite(input, req.body.targetPrice)) }); } catch (e) { if (!(e instanceof UserError)) throw e; results.push({ input, error: e.message }); } }
  if (results.length === 1 && results[0].error) throw new UserError(results[0].error);
  return results;
}));
api.get('/pipeline', h(() => [...props().values()].filter((p) => p.stage).sort((a, b) => (b.stageAt ?? '').localeCompare(a.stageAt ?? '')).map(slim)));

// ---------------------------------------------------------------- searches
api.get('/searches', h(() => withCounts()));
api.post('/searches', h((req) => { const s = saveSearch(null, { ...req.body, criteria: asCriteria(req.body.criteria) }); changed('search'); return s; }));
api.put('/searches/:id', h((req) => { const s = saveSearch(idOf(req), { ...req.body, criteria: asCriteria(req.body.criteria) }); changed('search'); return s; }));
api.delete('/searches/:id', h((req) => { run('DELETE FROM searches WHERE id = ?', idOf(req)); changed('search'); }));
api.post('/searches/preview', h((req) => ({ count: matching(asCriteria(req.body.criteria)).length })));

// ---------------------------------------------------------------- runs
api.get('/runs', h(() => all('SELECT * FROM runs ORDER BY id DESC LIMIT 60').map((r) => ({ ...r, steps: JSON.parse(r.steps) }))));
api.post('/runs', h((req) => { const { searchId, sources, full } = req.body ?? {}; if (!withCounts().some((s) => (searchId ? s.id === searchId : s.active)) && ![...props().values()].some((p) => p.favorite)) throw new UserError('Create a search or add a favorite first, so there is something to look for'); void startRun({ trigger: 'manual', searchId, sources, full }); }));
api.post('/runs/cancel', h(() => cancelRun()));

// ---------------------------------------------------------------- alerts
api.get('/alerts', h((req) => all(`SELECT a.*, s.name AS search, s.color FROM alerts a LEFT JOIN searches s ON s.id = a.search_id ${req.query.type ? 'WHERE a.type = ?' : ''} ORDER BY a.id DESC LIMIT 300`, ...(req.query.type ? [String(req.query.type)] : [])).map((a) => { const p = a.property_id ? prop(a.property_id) : null; return { ...a, photo: p?.photos[0] ?? null }; })));
api.post('/alerts/read', h((req) => { if (req.body?.id) run('UPDATE alerts SET read = 1 WHERE id = ?', req.body.id); else run('UPDATE alerts SET read = 1'); emit('alerts', {}); }));

// ---------------------------------------------------------------- markets
api.get('/markets', h((req) => {
  const by = new Map<string, Property[]>();
  for (const p of props().values()) if (p.zip && ['active', 'pending', 'coming_soon'].includes(p.status) && p.type !== 'land') (by.get(p.zip) ?? by.set(p.zip, []).get(p.zip)!).push(p);
  const mid = (a: number[]) => (a.length ? a.sort((x, y) => x - y)[a.length >> 1] : null);
  const min = Number(req.query.min ?? 3), at = mortgageRate().rate;
  return {
    rate: at, status: marketStatus(),
    rows: [...by].filter(([, l]) => l.length >= min).map(([zip, l]) => {
      const m = allZipMarkets().get(zip), own = l.filter((p) => p.priceKind === 'list'), act = own.filter((p) => p.status === 'active');
      const g = (a?: number | null, b?: number | null) => (a && b ? (a / b - 1) * 100 : null);
      return { zip, city: m?.city ?? l[0].city, state: m?.state ?? l[0].state, count: l.length, active: act.length, pendingPct: own.length ? (own.filter((p) => p.status === 'pending').length / own.length) * 100 : null, medianAsk: mid(own.map((p) => p.price!).filter(Boolean)), ppsf: mid(own.filter((p) => p.price && p.sqft).map((p) => p.price! / p.sqft!)), dom: mid(act.map((p) => p.dom).filter((d): d is number => d != null)), cutPct: act.length ? (act.filter((p) => p.priceCuts > 0).length / act.length) * 100 : null, value: m?.value ?? null, g1: g(m?.value, m?.value1y), g5: g(m?.value, m?.value5y), rent: m?.rent ?? null, rentG: g(m?.rent, m?.rent1y), yield: m?.rent && m.value ? ((m.rent * 12) / m.value) * 100 : null, deals: l.filter((p) => (p.metrics?.score ?? 0) >= 60).length, series: m?.series ?? [] };
    }),
  };
}));
api.post('/markets/refresh', h(() => { void updateMarket(true).then(() => analyze()).then(() => changed('market')); }));

// ---------------------------------------------------------------- settings
api.put('/settings', h(async (req) => {
  const before = JSON.stringify([settings().assumptions, settings().rehabRates]);
  const s = acceptSettings(req.body);
  if (JSON.stringify([s.assumptions, s.rehabRates]) !== before) await analyze();
  changed('settings');
  return { settings: publicSettings(), nextRun: nextRun() };
}));
api.get('/summary', h(() => { const { subject, html, empty } = preview(); return { subject, html, empty }; }));
api.post('/settings/test', h(async (req) => { if (req.body.channel === 'email') { try { return await testSummary(); } catch (e) { throw new UserError((e as Error).message); } } const [r] = await deliver('HouseScout test', [{ title: 'It works', body: 'Alerts from HouseScout will arrive here.' }], String(req.body.channel)); if (!r?.ok) throw new UserError(r?.error ?? 'Nothing was sent'); }));

// ---------------------------------------------------------------- files
api.post('/export', h((req, res) => {
  const { criteria, sort = 'score', dir = 'desc', favorites = false } = req.body;
  const list = favorites ? [...props().values()].filter((p) => p.favorite) : sortBy(matching(asCriteria(criteria)), sort, dir);
  const cols: [string, (p: Property) => unknown][] = [
    ['Address', (p) => p.address + (p.unit ? ` #${p.unit}` : '')], ['City', (p) => p.city], ['State', (p) => p.state], ['ZIP', (p) => p.zip], ['County', (p) => p.county], ['Status', (p) => p.status], ['Sale type', (p) => p.saleType], ['Price', (p) => p.price], ['Price is', (p) => p.priceKind], ['Original price', (p) => p.origPrice], ['Days listed', (p) => p.dom],
    ['Type', (p) => p.type], ['Units', (p) => p.units], ['Beds', (p) => p.beds], ['Baths', (p) => p.baths], ['Sq ft', (p) => p.sqft], ['Lot acres', (p) => p.lotAcres && +p.lotAcres.toFixed(3)], ['Year built', (p) => p.yearBuilt], ['Taxes/yr', (p) => p.taxesAnnual], ['HOA/mo', (p) => p.hoaMonthly], ['Parcel', (p) => p.parcel], ['Condition', (p) => p.grade],
    ['Score', (p) => p.metrics?.score], ['ARV', (p) => p.metrics?.arv], ['ARV confidence', (p) => p.metrics?.arvConfidence], ['Rehab', (p) => p.metrics?.rehab], ['Flip profit', (p) => p.metrics?.flipProfit], ['Flip ROI %', (p) => p.metrics?.flipRoi?.toFixed(1)], ['Max offer', (p) => p.metrics?.mao], ['Rent/mo', (p) => p.metrics?.rent], ['Cap rate %', (p) => p.metrics?.capRate?.toFixed(2)], ['Cash flow/mo', (p) => p.metrics?.cashFlow], ['Cash-on-cash %', (p) => p.metrics?.coc?.toFixed(1)], ['DSCR', (p) => p.metrics?.dscr?.toFixed(2)],
    ['Signals', (p) => p.signals.map((s) => s.label).join('; ')], ['Auction date', (p) => p.auctionDate?.slice(0, 10)], ['First seen', (p) => p.firstSeen.slice(0, 10)], ['Stage', (p) => p.stage], ['Link', (p) => get('SELECT url FROM listings WHERE property_id = ? ORDER BY active DESC, last_seen DESC', p.id)?.url],
  ];
  // Spreadsheets run cells that begin with these characters as formulas, and listing text comes from strangers.
  const cell = (v: unknown) => { if (v == null) return ''; if (typeof v === 'number') return String(v); const s = String(v), t = /^[=+\-@\t\r]/.test(s) && !/^-?[\d.]+$/.test(s) ? `'${s}` : s; return /[",\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
  res.type('text/csv').attachment(`housescout-${now().slice(0, 10)}.csv`).send('\ufeff' + [cols.map((c) => c[0]).join(','), ...list.map((p) => cols.map((c) => cell(c[1](p))).join(','))].join('\r\n'));
}));
api.get('/backup', (_req, res, next) => {
  const f = path.join(DATA_DIR, `backup-${Date.now()}.db`);
  try { db.prepare('VACUUM INTO ?').run(f); } catch (e) { return next(e); }
  res.download(f, `housescout-backup-${now().slice(0, 10)}.db`, () => fs.rm(f, () => {}));
});

api.use((_req, res) => { res.status(404).json({ error: 'Not found' }); });
api.use((e: Error, _req: Request, res: Response, _next: NextFunction) => {
  const known = e instanceof UserError;
  if (!known) console.error('[api]', e);
  if (!res.headersSent) res.status(known ? 400 : 500).json({ error: known ? e.message : `Something went wrong: ${e.message}` });
});
