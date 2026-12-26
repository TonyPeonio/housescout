// The summary email: watched homes that changed, the best new matches, price drops and auctions coming up. Plain rules, no AI.
import nodemailer from 'nodemailer';
import { mailServer } from '../../shared/mail.ts';
import type { Property, SavedSearch } from '../../shared/types.ts';
import { facts, realDrop, usd, where, WORDS } from './alerts.ts';
import { all, get, now } from './db.ts';
import { listSearches, matching } from './searches.ts';
import { DEFAULTS, kv, settings } from './settings.ts';
import { props } from './store.ts';

/** GitHub's computers run on UTC, where an evening scrape is already tomorrow. */
const ZONE = process.env.GITHUB_ACTIONS ? 'America/New_York' : undefined;
const HOUR = 3_600_000, TOP = 5, LIVE = new Set(['active', 'coming_soon']);
export type Sent = 'off' | 'not due' | 'nothing new' | 'sent' | 'no mailbox' | 'refused' | 'failed';
export interface Digest { subject: string; html: string; text: string; empty: boolean }
interface Line { p: Property; lead: string; good?: boolean; strategy: SavedSearch['strategy'] }
interface Block { title: string; lines: Line[]; rest?: string }

const many = (n: number, one: string, more = one + 's') => `${n.toLocaleString('en-US')} ${n === 1 ? one : more}`;
const score = (p: Property) => p.metrics?.score ?? 0;
/** The score counts flipping and renting, so homes that lose money the way this search means to use them go last. */
const pays = (p: Property, s: SavedSearch['strategy']) => (s !== 'rent' && (p.metrics?.flipProfit ?? 0) > 0) || (s !== 'flip' && (p.metrics?.cashFlow ?? 0) > 0);
const best = (a: Line, b: Line) => Number(pays(b.p, b.strategy)) - Number(pays(a.p, a.strategy)) || score(b.p) - score(a.p);
const price = (p: Property) => (p.price == null ? 'No price given' : p.priceKind === 'opening_bid' ? `Opening bid ${usd(p.price)}` : p.priceKind === 'current_bid' ? `Bid at ${usd(p.price)}` : usd(p.price));
function deal({ p, strategy }: Line): string {
  const m = p.metrics;
  if (!m) return '';
  const flip = [m.flipProfit != null && `Flip profit ${usd(m.flipProfit)}`, m.mao != null && m.mao > 0 && `max offer ${usd(m.mao)}`], rent = [m.cashFlow != null && `Cash flow ${usd(m.cashFlow)} a month`, m.capRate != null && `cap rate ${m.capRate.toFixed(1)}%`];
  const out = [...(strategy === 'rent' ? rent : strategy === 'flip' ? flip : [flip[0], rent[0]]), `score ${m.score}`].filter(Boolean).join(', ');
  return out[0].toUpperCase() + out.slice(1);
}

/** Everything worth telling since a moment. `runAt` also counts homes that only began to match in that run, say after a price cut. */
export function digest(since: string, runAt?: string): Digest {
  const searches = listSearches().filter((s) => s.active), hits = new Map(searches.map((s) => [s.id, matching(s.criteria)]));
  const moved = new Map<number, { was: number; now: number }>(), status = new Map<number, { was: string; now: string }>();
  for (const e of all("SELECT property_id p, type, old, new FROM events WHERE at > ? AND type IN ('price', 'status') ORDER BY id", since)) {
    if (e.type === 'price') { if (e.old != null && e.new != null) moved.set(e.p, { was: moved.get(e.p)?.was ?? Number(e.old), now: Number(e.new) }); }
    else status.set(e.p, { was: status.get(e.p)?.was ?? e.old, now: e.new });
  }
  const change = (p: Property) => { const m = moved.get(p.id); return m && m.was !== m.now ? m : null; }, turn = (p: Property) => { const s = status.get(p.id); return s && s.was !== s.now ? s : null; };
  const cut = (m: { was: number; now: number }) => `Down ${usd(m.was - m.now)} (${(((m.was - m.now) / m.was) * 100).toFixed(1)}%)`;
  const shown = new Set<number>(), blocks: Block[] = [];

  const watched = [...props().values()].filter((p) => p.favorite || p.stage), minDrop = settings().favoriteDropPct;
  const news = watched.flatMap((p): Line[] => {
    const m = change(p), s = turn(p), bits: string[] = [];
    if (m && m.now < m.was && (p.targetPrice && m.now <= p.targetPrice && m.was > p.targetPrice)) bits.push(`Hit your target of ${usd(p.targetPrice)}`);
    if (m && (m.now > m.was || ((m.was - m.now) / m.was) * 100 >= minDrop || bits.length)) bits.push(m.now < m.was ? cut(m) : `Up ${usd(m.now - m.was)}`);
    if (s) bits.push(`Now ${WORDS[s.now] ?? s.now}, was ${WORDS[s.was] ?? s.was}`);
    return bits.length ? [{ p, lead: bits.join('. '), good: !!m && m.now < m.was, strategy: 'either' }] : [];
  });
  news.forEach((l) => shown.add(l.p.id));
  if (news.length) blocks.push({ title: 'Homes you watch', lines: news.slice(0, 12), rest: watched.length > news.length ? `${many(watched.length - news.length, 'other home')} you watch had no changes.` : undefined });

  let fresh = 0;
  const seen = new Set<number>();
  for (const s of searches) {
    if (!s.notify.newMatch) continue;
    const began = runAt ? new Set(all('SELECT property_id p FROM matches WHERE search_id = ? AND current = 1 AND first_at >= ?', s.id, runAt).map((r) => r.p)) : null;
    const list = hits.get(s.id)!.filter((p) => !seen.has(p.id) && LIVE.has(p.status) && (p.firstSeen > since || began?.has(p.id)));
    if (!list.length) continue;
    list.forEach((p) => { seen.add(p.id); });
    fresh += list.length;
    const lines = list.filter((p) => !shown.has(p.id)).map((p): Line => ({ p, lead: '', strategy: s.strategy })).sort(best).slice(0, TOP);
    lines.forEach((l) => shown.add(l.p.id));
    blocks.push({ title: `${s.name}: ${many(list.length, 'new home')}`, lines, rest: list.length > lines.length ? `These are the best ${lines.length}.` : undefined });
  }

  const pool = (k: 'priceDrop' | 'backOnMarket') => { const by = new Map<number, Line>(); for (const s of searches) if (s.notify[k]) for (const p of hits.get(s.id)!) if (!shown.has(p.id) && !seen.has(p.id) && !p.favorite && !p.stage && LIVE.has(p.status) && !by.has(p.id)) by.set(p.id, { p, lead: '', strategy: s.strategy }); return [...by.values()]; };
  const share = (l: Line) => { const m = moved.get(l.p.id)!; return (m.was - m.now) / m.was; };
  const drops = pool('priceDrop').filter((l) => { const m = change(l.p); return m && realDrop(l.p, m.was, m.now); }).sort((a, b) => share(b) - share(a));
  const dropLines = drops.slice(0, TOP).map((l): Line => ({ ...l, lead: cut(moved.get(l.p.id)!), good: true }));
  if (dropLines.length) blocks.push({ title: many(drops.length, 'price drop'), lines: dropLines, rest: drops.length > TOP ? `These are the biggest ${TOP}.` : undefined });
  dropLines.forEach((l) => shown.add(l.p.id));
  const back = pool('backOnMarket').filter((l) => { const s = turn(l.p); return s && s.now === 'active' && s.was !== 'coming_soon'; }).sort(best);
  if (back.length) blocks.push({ title: 'Back on the market', lines: back.slice(0, TOP).map((l) => ({ ...l, lead: `Was ${WORDS[status.get(l.p.id)!.was] ?? status.get(l.p.id)!.was}` })) });
  const empty = !blocks.length;

  // Auctions are a reminder, not news, so they never cause an email by themselves.
  const at = now(), soon = new Date(Date.now() + 7 * 24 * HOUR).toISOString(), bids = new Map<number, Line>();
  for (const l of [...watched.map((p): Line => ({ p, lead: '', strategy: 'either' })), ...searches.flatMap((s) => hits.get(s.id)!.map((p): Line => ({ p, lead: '', strategy: s.strategy })))]) if (l.p.auctionDate && l.p.auctionDate > at && l.p.auctionDate < soon && LIVE.has(l.p.status) && !bids.has(l.p.id)) bids.set(l.p.id, l);
  const auctions = [...bids.values()].sort((a, b) => Number(b.p.favorite) - Number(a.p.favorite) || best(a, b)).slice(0, TOP).sort((a, b) => a.p.auctionDate!.localeCompare(b.p.auctionDate!));
  if (auctions.length) blocks.push({ title: 'Auctions in the next 7 days', lines: auctions.map((l) => ({ ...l, lead: `Auction ${new Date(l.p.auctionDate!).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: ZONE })}` })), rest: bids.size > TOP ? `These are the best ${TOP} of ${bids.size.toLocaleString('en-US')}.` : undefined });

  const parts = [news.length && `${many(news.length, 'home')} you watch changed`, fresh && many(fresh, 'new home'), drops.length && many(drops.length, 'price drop')].filter(Boolean).join(', ');
  return render(parts || 'Nothing new', blocks, empty);
}

// ---------------------------------------------------------------- the message
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const FONT = "font-family:'IBM Plex Sans','Segoe UI',Roboto,Helvetica,Arial,sans-serif", site = () => process.env.HOUSESCOUT_SITE?.replace(/\/$/, '') || 'http://localhost:4310';

function render(headline: string, blocks: Block[], empty: boolean): Digest {
  const r = get('SELECT found, steps FROM runs WHERE finished_at IS NOT NULL ORDER BY id DESC LIMIT 1'), steps: { name: string; status: string }[] = r ? JSON.parse(r.steps) : [], bad = steps.filter((s) => s.status === 'failed').map((s) => s.name);
  const foot = [r && `The last scrape read ${many(r.found, 'listing')} on ${many(steps.filter((s) => !['skipped', 'failed'].includes(s.status)).length, 'site')}.`, bad.length && `No answer from ${bad.join(', ')}.`].filter(Boolean).join(' ');
  const link = (p: Property) => `${site()}/home/${p.id}`;
  const source = (p: Property) => { const u = get('SELECT url FROM listings WHERE property_id = ? ORDER BY active DESC, last_seen DESC', p.id)?.url; return /^https?:/.test(u ?? '') ? u as string : null; };

  const row = (l: Line) => {
    const { p } = l, pic = p.photos.find((x) => /^https:/.test(x)), url = source(p);
    return `<tr><td width="132" valign="top" style="padding:12px 14px 12px 0;border-top:1px solid #e4e9ec">${pic ? `<a href="${esc(link(p))}"><img src="${esc(pic)}" width="132" alt="" style="display:block;width:132px;max-height:100px;object-fit:cover;border-radius:4px;background:#e8ecee"></a>` : ''}</td>
<td valign="top" style="padding:12px 0;border-top:1px solid #e4e9ec;${FONT};font-size:14px;line-height:1.45;color:#44525d">
<div style="font-size:18px;font-weight:600;color:#17212a">${esc(price(p))}</div>${l.lead ? `<div style="font-weight:600;color:${l.good ? '#0a7043' : '#855400'}">${esc(l.lead)}</div>` : ''}
<div><a href="${esc(link(p))}" style="color:#1b5fae;font-weight:600">${esc(`${where(p)}, ${p.state} ${p.zip}`)}</a></div>
<div>${esc(facts(p))}</div><div style="color:#17212a">${esc(deal(l))}</div>${url ? `<div><a href="${esc(url)}" style="color:#5d6b76">See the listing</a></div>` : ''}</td></tr>`;
  };
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${esc(headline)}</title></head><body style="margin:0;background:#e8ecee">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#e8ecee"><tr><td align="center" style="padding:20px 10px">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:100%;max-width:600px;background:#ffffff;border-radius:8px"><tr><td style="padding:24px;${FONT};color:#17212a">
<div style="font-size:14px;color:#5d6b76">HouseScout, ${new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: ZONE })}</div>
<h1 style="margin:4px 0 0;font-size:22px;line-height:1.3;font-weight:600">${esc(headline)}</h1>
${blocks.map((b) => `<h2 style="margin:26px 0 8px;font-size:16px;font-weight:600">${esc(b.title)}</h2>${b.lines.length ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${b.lines.map(row).join('')}</table>` : ''}${b.rest ? `<p style="margin:6px 0 0;font-size:14px;color:#5d6b76">${esc(b.rest)}</p>` : ''}`).join('\n')}
<p style="margin:28px 0 0"><a href="${esc(site())}/" style="display:inline-block;padding:11px 18px;background:#1b5fae;color:#ffffff;border-radius:6px;font-weight:600;font-size:15px;text-decoration:none">Open HouseScout</a></p>
<p style="margin:22px 0 0;font-size:13px;line-height:1.5;color:#5d6b76">${esc(foot)} Profits and rents are estimates, so check them before you make an offer. To change or stop these emails, open <a href="${esc(site())}/settings#alerts" style="color:#5d6b76">Settings</a>.</p>
</td></tr></table></td></tr></table></body></html>`;
  const text = [headline, ...blocks.map((b) => [`\n${b.title.toUpperCase()}`, ...b.lines.map((l) => [`${price(l.p)}${l.lead ? ` (${l.lead})` : ''}`, `${where(l.p)}, ${l.p.state} ${l.p.zip}`, facts(l.p), deal(l), source(l.p) ?? link(l.p)].filter(Boolean).join('\n')), b.rest].filter(Boolean).join('\n\n')), `\n${foot}\n${site()}/`].join('\n');
  return { subject: `HouseScout: ${headline[0].toLowerCase()}${headline.slice(1)}`, html, text, empty };
}

/** What an email about the latest scrape looks like, whether or not one was sent. */
export const preview = () => digest(new Date(+new Date(get('SELECT started_at FROM runs WHERE finished_at IS NOT NULL ORDER BY id DESC LIMIT 1')?.started_at ?? now()) - 12 * HOUR).toISOString());

// ---------------------------------------------------------------- sending
/** On GitHub the mailbox comes from repository secrets. On a computer it comes from Settings. */
function mailbox() {
  const e = settings().notify.email, env = process.env;
  // A password from the secrets only goes where the secrets or the list of known servers say, whatever Settings hold.
  const own = env.EMAIL_PASSWORD ? { ...DEFAULTS.notify.email, pass: env.EMAIL_PASSWORD } : e;
  const user = (env.EMAIL_ADDRESS || own.user).trim(), known = mailServer(user), [host, port] = (env.EMAIL_HOST || own.host).trim().split(':');
  const at = host ? { host, port: Number(port) || (env.EMAIL_HOST ? 465 : own.port) } : known;
  return at && (user || own.from) && (own.pass || own.host) ? { ...at, user, pass: own.pass, from: own.from || user, to: e.to.trim() || env.EMAIL_TO?.trim() || user } : null;
}
async function post(d: Digest) {
  const m = mailbox();
  if (!m) throw Object.assign(new Error(process.env.EMAIL_PASSWORD ? 'EMAIL_PASSWORD is set, but EMAIL_ADDRESS is missing or its provider needs EMAIL_HOST, such as smtp.example.com:465. To set them on GitHub, run: node cloud/setup.ts' : 'Enter the address and app password of the mailbox to send from.'), { why: 'no mailbox' });
  try {
    const t = nodemailer.createTransport({ host: m.host, port: m.port, secure: m.port === 465, auth: m.user && m.pass ? { user: m.user, pass: m.pass } : undefined, connectionTimeout: 15_000, greetingTimeout: 15_000 });
    await t.sendMail({ from: { name: 'HouseScout', address: m.from }, to: m.to, subject: d.subject, text: d.text, html: d.html });
  } catch (e) {
    // The mail server's own words can hold the address, and on GitHub the log is public.
    const auth = (e as any).code === 'EAUTH';
    throw Object.assign(new Error(auth ? 'The mail server did not accept that address and app password.' : `The email could not be sent through ${m.host} (${(e as any).responseCode ?? (e as any).code ?? 'no answer'}).`), { why: auth ? 'refused' : 'failed' });
  }
}
export const testSummary = () => post(preview());

let result: Sent = 'off';
export const lastSummary = () => result;
/** After a scrape: sends the summary if one is wanted now and there is something to say. */
export async function sendSummary(kind: 'manual' | 'schedule', runAt: string): Promise<Sent> {
  const e = settings().notify.email, last = kv.get<string>('summary.at'), at = now();
  if (!e.enabled) return (result = 'off');
  if ((kind === 'manual' && e.when !== 'every') || (e.when === 'daily' && last && Date.now() - +new Date(last) < 20 * HOUR)) return (result = 'not due');
  const d = digest(last ?? new Date(+new Date(runAt) - 24 * HOUR).toISOString(), runAt);
  // The first one always goes out, so whoever set this up sees that it works.
  if (d.empty && last && settings().notify.onlyWhenNew) return (result = 'nothing new');
  try { await post(d); kv.set('summary.at', at); return (result = 'sent'); }
  catch (x) { console.error(`[email] ${(x as Error).message}`); return (result = (x as any).why); }
}
