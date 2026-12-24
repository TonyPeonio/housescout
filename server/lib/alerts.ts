// Turns run results into in-app alerts and, if wanted, one digest by email, phone push or webhook.
import nodemailer from 'nodemailer';
import type { Property, SavedSearch } from '../../shared/types.ts';
import type { Change } from './ingest.ts';
import { all, now, run } from './db.ts';
import { emit } from './bus.ts';
import { settings } from './settings.ts';
import { prop } from './store.ts';

export interface Alert { type: string; propertyId: number | null; searchId: number | null; title: string; body: string; push: boolean }

const usd = (n: number | null | undefined) => (n == null ? 'no price' : (n < 0 ? '−$' : '$') + Math.abs(Math.round(n)).toLocaleString('en-US'));
const where = (p: Property) => `${p.address}${p.unit ? ` #${p.unit}` : ''}, ${p.city}`;
const facts = (p: Property) => [p.beds != null && `${p.beds} bd`, p.baths != null && `${p.baths} ba`, p.sqft && `${p.sqft.toLocaleString('en-US')} sq ft`, p.yearBuilt && `built ${p.yearBuilt}`].filter(Boolean).join(', ');
const deal = (p: Property) => { const m = p.metrics; return !m ? '' : [m.flipProfit != null && `flip profit ${usd(m.flipProfit)}`, m.capRate != null && `cap rate ${m.capRate.toFixed(1)}%`, `score ${m.score}`].filter(Boolean).join(', '); };
const WORDS: Record<string, string> = { active: 'active', pending: 'pending', coming_soon: 'coming soon', off_market: 'off the market', sold: 'sold', not_listed: 'not listed' };

export function buildAlerts(changes: Change[], fresh: { search: SavedSearch; ids: number[]; first: boolean }[], searchesOf: (id: number) => SavedSearch[]): Alert[] {
  const out: Alert[] = [];
  for (const { search, ids, first } of fresh) {
    if (!search.notify.newMatch) continue;
    const list = ids.map(prop).filter((p): p is Property => !!p && !p.hidden).sort((a, b) => (b.metrics?.score ?? 0) - (a.metrics?.score ?? 0));
    if (!list.length) continue;
    const base = { searchId: search.id, push: search.notify.push };
    if (first || list.length > 12) {
      out.push({ ...base, type: 'match', propertyId: null, title: `${list.length.toLocaleString('en-US')} ${first ? 'homes match' : 'new matches for'} ${search.name}`, body: list.slice(0, 3).map((p) => `${where(p)} at ${usd(p.price)}`).join('; ') });
      if (!first) for (const p of list.slice(0, 5)) out.push({ ...base, type: 'match', propertyId: p.id, title: `${usd(p.price)} · ${where(p)}`, body: [search.name, facts(p), deal(p)].filter(Boolean).join(' · ') });
    } else for (const p of list) out.push({ ...base, type: 'match', propertyId: p.id, title: `${usd(p.price)} · ${where(p)}`, body: [search.name, facts(p), deal(p)].filter(Boolean).join(' · ') });
  }
  const s = settings(), done = new Set<string>();
  for (const c of changes) {
    const p = prop(c.propertyId), tag = `${c.propertyId}:${c.type}`;
    if (!p || p.hidden || done.has(tag)) continue;
    done.add(tag);
    const mine = p.favorite || !!p.stage, hits = searchesOf(p.id);
    const want = (k: 'priceDrop' | 'statusChange' | 'backOnMarket') => mine || hits.some((x) => x.notify[k]);
    const base = { propertyId: p.id, searchId: hits[0]?.id ?? null, push: mine || hits.some((x) => x.notify.push) };
    if (c.type === 'price') {
      const a = Number(c.old), b = Number(c.next), pct = ((b - a) / a) * 100;
      if (p.targetPrice && b <= p.targetPrice && a > p.targetPrice) out.push({ ...base, type: 'target', push: true, title: `Hit your target: ${where(p)} is now ${usd(b)}`, body: `Target ${usd(p.targetPrice)}, was ${usd(a)}` });
      else if (b < a && want('priceDrop') && (!mine || -pct >= s.favoriteDropPct)) out.push({ ...base, type: 'drop', title: `Down ${usd(a - b)} (${Math.abs(pct).toFixed(1)}%) · ${where(p)}`, body: `${usd(a)} to ${usd(b)} · ${deal(p)}` });
      else if (b > a && mine) out.push({ ...base, type: 'rise', push: false, title: `Up ${usd(b - a)} (${pct.toFixed(1)}%) · ${where(p)}`, body: `${usd(a)} to ${usd(b)}` });
    } else if (c.type === 'relisted' && want('backOnMarket')) out.push({ ...base, type: 'relisted', title: `Back on the market · ${where(p)}`, body: `${usd(p.price)}, was ${WORDS[c.old ?? ''] ?? c.old}` });
    else if (c.type === 'status' && want('statusChange')) out.push({ ...base, type: 'status', push: mine, title: `Now ${WORDS[c.next ?? ''] ?? c.next} · ${where(p)}`, body: `${usd(p.price)}, was ${WORDS[c.old ?? ''] ?? c.old}` });
    else if (c.type === 'gone' && want('statusChange')) out.push({ ...base, type: 'gone', push: mine, title: `Left the market · ${where(p)}`, body: `Last price ${usd(p.price)}${c.old === 'pending' ? ', was pending, so it probably closed' : ''}` });
  }
  return out;
}

export function storeAlerts(list: Alert[]) {
  const at = now();
  for (const a of list) run('INSERT INTO alerts(at, type, property_id, search_id, title, body) VALUES (?,?,?,?,?,?)', at, a.type, a.propertyId, a.searchId, a.title, a.body);
  run('DELETE FROM alerts WHERE id NOT IN (SELECT id FROM alerts ORDER BY id DESC LIMIT 1500)');
  if (list.length) emit('alerts', { count: list.length });
}
export const unread = () => all<{ n: number }>('SELECT count(*) n FROM alerts WHERE read = 0')[0].n;

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** Sends to every enabled channel and reports each result. */
export async function deliver(subject: string, items: { title: string; body: string }[], only?: string): Promise<{ channel: string; ok: boolean; error?: string }[]> {
  const n = settings().notify, out: { channel: string; ok: boolean; error?: string }[] = [];
  const attempt = async (channel: string, enabled: boolean, fn: () => Promise<unknown>) => {
    if (only ? only !== channel : !enabled) return;
    try { await fn(); out.push({ channel, ok: true }); } catch (e) { out.push({ channel, ok: false, error: (e as Error).message }); console.error(`[notify:${channel}]`, (e as Error).message); }
  };
  const lines = items.slice(0, 40).map((i) => `${i.title}\n${i.body}`).join('\n\n');
  await attempt('email', n.email.enabled, async () => {
    if (!n.email.host || !n.email.to) throw new Error('Mail server and recipient are required');
    const t = nodemailer.createTransport({ host: n.email.host, port: n.email.port, secure: n.email.secure, auth: n.email.user ? { user: n.email.user, pass: n.email.pass } : undefined, connectionTimeout: 15000 });
    await t.sendMail({ from: n.email.from || n.email.user, to: n.email.to, subject, text: lines, html: `<div style="font:15px/1.5 system-ui,sans-serif;color:#1c2321">${items.slice(0, 40).map((i) => `<p style="margin:0 0 14px"><b>${esc(i.title)}</b><br><span style="color:#55605b">${esc(i.body)}</span></p>`).join('')}</div>` });
  });
  await attempt('ntfy', n.ntfy.enabled, async () => {
    if (!n.ntfy.topic) throw new Error('Topic is required');
    const r = await fetch(new URL(encodeURIComponent(n.ntfy.topic), n.ntfy.server.replace(/\/?$/, '/')), { method: 'POST', headers: { Title: subject.replace(/[^\x20-\x7e]/g, ' '), Tags: 'house' }, body: lines.slice(0, 3500), signal: AbortSignal.timeout(15000) });
    if (!r.ok) throw new Error(`Push server answered ${r.status}`);
  });
  await attempt('webhook', n.webhook.enabled, async () => {
    const text = `${subject}\n\n${lines}`.slice(0, 1900);
    const r = await fetch(n.webhook.url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text, content: text }), signal: AbortSignal.timeout(15000) });
    if (!r.ok) throw new Error(`Webhook answered ${r.status}`);
  });
  return out;
}
