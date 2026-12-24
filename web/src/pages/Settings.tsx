import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { DEFAULT_ASSUMPTIONS, DEFAULT_REHAB_RATES } from '../../../shared/finance.ts';
import { DEFAULT_COST_BOOK, evalQty } from '../../../shared/rehab.ts';
import type { Assumptions, Grade } from '../../../shared/types.ts';
import { mailServer } from '../../../shared/mail.ts';
import { api, GRADE, num, soon, useApp, type Settings as S } from '../lib.tsx';
import { AssumeGroup, GROUPS } from '../assume.tsx';
import { Btn, Check, Icon, Modal, Num, Seg, Text } from '../ui.tsx';
import { Keep, Mailbox, Scraper } from './GitHub.tsx';

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const Sec = ({ id, title, note, children }: { id: string; title: string; note?: ReactNode; children: ReactNode }) => <section className="panel setsec" id={id}><h2>{title}</h2>{note && <p className="sub">{note}</p>}{children}</section>;

export default function Settings() {
  const { boot, attempt, reload, toast } = useApp(), [s, setS] = useState<S>(boot.settings), [state, setState] = useState<'idle' | 'saving' | 'saved'>('idle'), [theme, setTheme] = useState(() => localStorage.getItem('theme') ?? 'auto');
  const dirty = useRef(false), example = useMemo(() => ({ sqft: 1500, beds: 3, baths: 2, stories: 2, units: 1 }), []);
  useEffect(() => { if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView(); }, []);
  useEffect(() => {
    if (!dirty.current) return;
    setState('saving');
    const t = setTimeout(() => { api('/settings', s, 'PUT').then(() => { dirty.current = false; setState('saved'); reload(); }, (e) => { setState('idle'); toast(e.message, 'bad'); }); }, 800);
    return () => clearTimeout(t);
  }, [s]);
  const up = (p: Partial<S>) => { dirty.current = true; setS((x) => ({ ...x, ...p })); };
  const setA = (p: Partial<Assumptions>) => up({ assumptions: { ...s.assumptions, ...p } }), n = s.notify;
  const test = async (channel: string) => { if (dirty.current) await attempt(api('/settings', s, 'PUT')); dirty.current = false; await attempt(api('/settings/test', { channel }), 'Test sent. Check that it arrived.'); };
  const [mail, setMail] = useState<{ subject: string; html: string } | null>(null), e = n.email, setE = (p: Partial<typeof e>) => up({ notify: { ...n, email: { ...e, ...p } } }), known = mailServer(e.user);
  const pickTheme = (t: string) => { setTheme(t); if (t === 'auto') { localStorage.removeItem('theme'); delete document.documentElement.dataset.theme; } else { localStorage.setItem('theme', t); document.documentElement.dataset.theme = t; } };
  const setTime = (i: number, v: string) => { if (v) up({ schedule: { ...s.schedule, times: s.schedule.times.map((t, x) => (x === i ? v : t)).sort() } }); };
  const nav: [string, string][] = [boot.cloud ? ['github', 'Scraping'] : ['schedule', 'Schedule'], ['money', 'Money'], ['rehab', 'Rehab costs'], ['alerts', 'Alerts'], ['data', 'Data and look']];

  return <div className="page setpage"><header className="head"><div><h1>Settings</h1><p>Changes save on their own{state === 'saving' ? '. Saving…' : state === 'saved' ? '. Saved.' : '.'}</p></div></header>
    <nav className="setnav" aria-label="Settings sections">{nav.map(([k, l]) => <a key={k} href={`#${k}`}>{l}</a>)}</nav>

    {boot.cloud ? <Scraper /> : <Sec id="schedule" title="Schedule" note={<>HouseScout has to be running on this computer at these times. If it was off or asleep, it can catch up afterwards. {s.schedule.enabled && boot.nextRun && `Next run ${soon(boot.nextRun)}.`}</>}>
      <Check checked={s.schedule.enabled} onChange={(enabled) => up({ schedule: { ...s.schedule, enabled } })}>Scrape automatically</Check>
      <div className="field"><span className="lab">At</span><div className="times">{s.schedule.times.map((t, i) => <span key={i}><input className="text" type="time" aria-label={`Run ${i + 1}`} value={t} onChange={(e) => setTime(i, e.target.value)} />{s.schedule.times.length > 1 && <Btn small kind="ghost" icon="x" label="Remove this time" onClick={() => up({ schedule: { ...s.schedule, times: s.schedule.times.filter((_, x) => x !== i) } })} />}</span>)}{s.schedule.times.length < 6 && <Btn small icon="plus" onClick={() => up({ schedule: { ...s.schedule, times: [...s.schedule.times, '12:00'].sort() } })}>Add a time</Btn>}</div></div>
      <div className="field"><span className="lab">On</span><div className="chips">{DAYS.map((d, i) => <button key={d} type="button" className="chip" aria-pressed={s.schedule.days.includes(i)} onClick={() => up({ schedule: { ...s.schedule, days: s.schedule.days.includes(i) ? s.schedule.days.filter((x) => x !== i) : [...s.schedule.days, i].sort() } })}>{d}</button>)}</div></div>
      <Check checked={s.schedule.catchUp} onChange={(catchUp) => up({ schedule: { ...s.schedule, catchUp } })}>Catch up when a run was missed</Check></Sec>}

    <Sec id="depth" title="How hard to look">
      <details className="part"><summary><span>Limits for each run</span></summary><div className="part-in agrid">
        {([['maxPages', 'Most result pages per site, per run', ''], ['maxMinutes', 'Most minutes per site, per run', 'Areas that miss out go first next time'], ['maxDetails', 'Most listing pages opened per run', 'These hold the remarks, taxes and parcel number'], ['compHeadroom', 'Look for comps up to this many times your price limit', 'Finished homes cost more than fixers'], ['staleDays', 'Days unseen before a listing counts as gone', '']] as const).map(([k, l, h]) => <label key={k}><span>{l}{h && <small>{h}</small>}</span><Num label={l} min={1} value={s.scrape[k]} onChange={(v) => v && up({ scrape: { ...s.scrape, [k]: v } })} /></label>)}</div></details></Sec>

    <Sec id="money" title="Money" note="These drive every profit, cash flow and max offer. Any house can override them on its own page."><div className="assumes">{GROUPS.map((g) => <AssumeGroup key={g.id} g={g} a={s.assumptions} set={setA} base={DEFAULT_ASSUMPTIONS} />)}</div><Btn small onClick={() => setA(DEFAULT_ASSUMPTIONS)}>Reset to the starting numbers</Btn></Sec>

    <Sec id="rehab" title="Rehab costs" note="The quick estimate multiplies square feet by a rate for the condition. The itemised plan on each house uses the cost book.">
      <h3>Quick rates per square foot</h3><div className="agrid six">{(Object.keys(GRADE) as Grade[]).map((g) => <label key={g}><span>{GRADE[g]}</span><Num pre="$" label={GRADE[g]} value={s.rehabRates[g]} onChange={(v) => up({ rehabRates: { ...s.rehabRates, [g]: v ?? 0 } })} /></label>)}</div>
      <details className="part"><summary><span>Cost book</span><b>{s.costBook.length}</b></summary><div className="part-in"><p className="sub">Quantities can be a number or a sum using sqft, beds, baths, stories, units, footprint and perimeter. The last column prices a 1,500 sq ft, 3 bed, 2 bath house.</p>
        <div className="scroll"><table className="grid book"><thead><tr><th className="l">Item</th><th className="l">Group</th><th>Cost</th><th className="l">Per</th><th className="l">Quantity</th><th>Example</th><th /></tr></thead><tbody>{s.costBook.map((c, i) => { const set = (p: Partial<typeof c>) => up({ costBook: s.costBook.map((x, y) => (y === i ? { ...x, ...p } : x)) }); return <tr key={c.key}><td className="l"><input className="text" aria-label="Item" value={c.label} onChange={(e) => set({ label: e.target.value })} /></td><td className="l"><input className="text" aria-label="Group" value={c.group} onChange={(e) => set({ group: e.target.value })} /></td><td><Num pre="$" label={`${c.label} cost`} value={c.cost} onChange={(v) => set({ cost: v ?? 0 })} /></td><td className="l"><input className="text tiny" aria-label="Unit" value={c.unit} onChange={(e) => set({ unit: e.target.value })} /></td><td className="l"><input className="text" aria-label="Quantity" value={c.qty} onChange={(e) => set({ qty: e.target.value })} /></td><td>${num(evalQty(c.qty, example) * c.cost)}</td><td><Btn small kind="ghost" icon="trash" label={`Remove ${c.label}`} onClick={() => up({ costBook: s.costBook.filter((_, y) => y !== i) })} /></td></tr>; })}</tbody></table></div>
        <div className="acts"><Btn small icon="plus" onClick={() => up({ costBook: [...s.costBook, { key: `c${Date.now()}`, group: 'Interior', label: 'New item', unit: 'each', cost: 0, qty: '1' }] })}>Add an item</Btn><Btn small onClick={() => up({ costBook: DEFAULT_COST_BOOK, rehabRates: DEFAULT_REHAB_RATES })}>Reset rates and cost book</Btn></div></div></details></Sec>

    <Sec id="alerts" title="Alerts" note={`Alerts always show here. These reach you elsewhere, at most once per scrape.${boot.cloud ? ' Press Scrape now after a change, so the scraper hears about it.' : ''}`}>
      <div className="channel"><Check checked={e.enabled} onChange={(enabled) => setE({ enabled })} sub="The best new homes, price drops, changes to homes you watch, and auctions coming up.">Summary email</Check>{e.enabled && <>
        <div className="two"><Text label="Send to" type="email" value={e.to} placeholder={boot.cloud ? 'The address chosen in the setup' : e.user || 'you@example.com'} onChange={(to) => setE({ to })} /><div className="field"><label className="lab" htmlFor="mail-when">Send it</label><select id="mail-when" value={e.when} onChange={(x) => setE({ when: x.target.value as typeof e.when })}><option value="every">After every scrape</option><option value="scheduled">After scheduled scrapes only</option><option value="daily">Once a day</option></select></div></div>
        {boot.cloud ? <Mailbox /> : <><div className="two"><Text label="Send from" type="email" value={e.user} placeholder="you@gmail.com" onChange={(user) => setE({ user })} /><Text label="App password" type="password" value={e.pass} onChange={(pass) => setE({ pass })} /></div><p className="sub">Not your normal password. For Gmail, <a href="https://myaccount.google.com/apppasswords" target="_blank" rel="noreferrer">make an app password</a>; 2-Step Verification has to be on.</p>
          <details className="part" open={(!!e.user && !known) || !!e.host}><summary><span>Mail server</span><b>{e.host || known?.host || ''}</b></summary><div className="part-in three"><Text label="Server (if not found)" value={e.host} placeholder={known?.host ?? 'smtp.example.com'} onChange={(host) => setE({ host })} /><div className="field"><span className="lab">Port</span><Num label="Port" value={e.port} onChange={(port) => setE({ port: port ?? 587 })} /></div><Text label="From (if different)" value={e.from} onChange={(from) => setE({ from })} /></div></details></>}
        <div className="acts"><Btn onClick={async () => { const m = await attempt(api('/summary')); if (m) setMail(m); }}>See an example</Btn>{!boot.cloud && <Btn disabled={!e.user && !e.host} onClick={() => void test('email')}>Send one now</Btn>}</div></>}</div>
      {mail && <Modal title={mail.subject} wide onClose={() => setMail(null)}><iframe className="mailframe" title="Summary email" sandbox="" srcDoc={mail.html} /></Modal>}
      <div className="field inline"><span className="lab">For favorites, only tell me about drops of at least</span><Num label="Smallest drop" post="%" value={s.favoriteDropPct} onChange={(v) => up({ favoriteDropPct: v ?? 0 })} /></div>
      <Check checked={!n.onlyWhenNew} onChange={(v) => up({ notify: { ...n, onlyWhenNew: !v } })}>Also tell me when a scrape finds nothing new</Check>
      <div className="channel"><Check checked={n.ntfy.enabled} onChange={(enabled) => up({ notify: { ...n, ntfy: { ...n.ntfy, enabled } } })} sub="Install the free ntfy app and subscribe to the same topic. Topics are public, so pick a name nobody would guess.">Phone notifications with ntfy</Check>{n.ntfy.enabled && <div className="three"><Text label="Topic" value={n.ntfy.topic} placeholder="houses-k3v9q2" onChange={(topic) => up({ notify: { ...n, ntfy: { ...n.ntfy, topic } } })} /><Text label="Server" value={n.ntfy.server} onChange={(server) => up({ notify: { ...n, ntfy: { ...n.ntfy, server } } })} /><Btn disabled={!n.ntfy.topic} onClick={() => void test('ntfy')}>Send a test</Btn></div>}</div>
      <div className="channel"><Check checked={n.webhook.enabled} onChange={(enabled) => up({ notify: { ...n, webhook: { ...n.webhook, enabled } } })} sub="Works with Slack, Discord and automation tools.">Webhook</Check>{n.webhook.enabled && <div className="two"><Text label="Address" value={n.webhook.url} placeholder="https://" onChange={(url) => up({ notify: { ...n, webhook: { ...n.webhook, url } } })} />{!boot.cloud && <Btn disabled={!n.webhook.url} onClick={() => void test('webhook')}>Send a test</Btn>}</div>}</div></Sec>

    <Sec id="data" title="Data and look">
      <div className="field"><span className="lab">Appearance</span><Seg label="Appearance" options={[['auto', 'Match my computer'], ['light', 'Light'], ['dark', 'Dark']]} value={theme} onChange={pickTheme} /></div>
      {boot.cloud ? <Keep /> : <><Text label="RentCast key (optional)" type="password" value={s.rentcastKey} onChange={(rentcastKey) => up({ rentcastKey })} sub="Adds recorded sold prices and a second rent estimate, on request, from each house's Comps tab. RentCast is a separate paid service with its own limits." />
      <div className="field"><span className="lab">Backup</span><p className="sub">Everything HouseScout knows, in one file: listings, price history, favorites, notes and settings, including any mail password or key you've saved. Keep it somewhere private.</p><a className="btn plain" href="/api/backup"><Icon n="down" />Download a backup</a></div></>}</Sec>
  </div>;
}
