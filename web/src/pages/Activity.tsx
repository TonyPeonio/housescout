// Alerts, and the scraping activity page.
import { useState } from 'react';
import { ago, api, clock, go, Link, num, plural, soon, useApi, useApp, useLive, type RunState, type SourceInfo, type Step } from '../lib.tsx';
import { Ask, Badge, Btn, Check, CloudNote, Empty, Icon, Loading, Photo, Problem, RunBar, Seg } from '../ui.tsx';

interface Alert { id: number; at: string; type: string; property_id: number | null; search_id: number | null; title: string; body: string; read: number; search: string | null; color: string | null; photo: string | null }
const KIND: Record<string, string> = { match: 'New match', drop: 'Price drop', rise: 'Price rise', target: 'Target hit', status: 'Status', relisted: 'Back on market', gone: 'Gone' };

export function Alerts() {
  const [type, setType] = useState(''), { data, error, reload } = useApi<Alert[]>(`/alerts${type ? `?type=${type}` : ''}`), { attempt, boot, reload: boots } = useApp();
  useLive((t) => { if (t === 'alerts') reload(); });
  if (error) return <Problem msg={error} retry={reload} />;
  if (!data) return <Loading what="alerts" />;
  const days = Map.groupBy(data, (a) => new Date(a.at).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' }));
  const open = (a: Alert) => { if (!a.read) void api('/alerts/read', { id: a.id }).then(boots); go(a.property_id ? `/home/${a.property_id}` : a.search_id ? `/?search=${a.search_id}&new=1` : '/'); };
  return <div className="page narrow"><header className="head"><div><h1>Alerts</h1><p>{boot.unread ? `${num(boot.unread)} unread.` : 'All caught up.'} To get these by email or phone, set it up in <Link to="/settings#alerts">Settings</Link>.</p></div>{boot.unread > 0 && <Btn icon="check" onClick={async () => { await attempt(api('/alerts/read', {})); reload(); boots(); }}>Mark all read</Btn>}</header>
    <Seg label="Show" options={[['', 'All'], ['match', 'Matches'], ['drop', 'Price drops'], ['target', 'Targets'], ['relisted', 'Back on market']]} value={type} onChange={setType} />
    {!data.length && <Empty title="Nothing here yet"><p>New matches, price moves and status changes show up after each scrape.</p></Empty>}
    {[...days].map(([d, list]) => <section key={d}><h2 className="dayhead">{d}</h2><ul className="alerts">{list.map((a) => <li key={a.id} className={a.read ? 'read' : ''}><button type="button" onClick={() => open(a)}>{a.property_id ? <Photo src={a.photo} alt="" /> : <span className="nophoto" style={{ color: a.color ?? undefined }}><Icon n="search" size={22} /></span>}<span><Badge kind={`al-${a.type}`}>{KIND[a.type] ?? a.type}</Badge><b>{a.title}</b><small>{a.body}</small></span><time>{clock(a.at)}</time></button></li>)}</ul></section>)}</div>;
}

const STATE: Record<Step['status'], string> = { waiting: 'Waiting', running: 'Reading', done: 'Done', partial: 'Partly read', failed: 'Failed', skipped: 'Not needed' };
export function Steps({ steps, live }: { steps: Step[]; live?: boolean }) {
  return <table className="grid steps"><thead><tr><th className="l">Site</th><th className="l">Status</th><th>Areas</th><th>Pages</th><th>Listings</th><th>New homes</th><th>Changed</th><th>Time</th></tr></thead><tbody>{steps.map((s) => <tr key={s.source}><td className="l"><b>{s.name}</b>{(s.notes.length > 0 || (live && s.area)) && <small>{live && s.area ? `Now ${s.area}. ` : ''}{s.notes.join(' ')}</small>}</td><td className="l"><Badge kind={`st-${s.status}`}>{STATE[s.status]}</Badge></td><td>{s.status === 'skipped' ? '–' : `${num(s.done)} of ${num(s.total)}`}</td><td>{num(s.pages)}</td><td>{num(s.found)}</td><td>{num(s.added)}</td><td>{num(s.changed)}</td><td>{s.ms ? (s.ms < 90000 ? `${Math.round(s.ms / 1000)} s` : `${Math.round(s.ms / 60000)} min`) : '–'}</td></tr>)}</tbody></table>;
}

interface Past extends Omit<RunState, 'startedAt'> { started_at: string; finished_at: string | null; status: string; gone: number }
const RUN: Record<string, string> = { done: 'Done', partial: 'Some sites failed', failed: 'Failed', stopped: 'Stopped', running: 'Running' }, WHY: Record<string, string> = { schedule: 'On schedule', 'catch-up': 'Catching up', manual: 'You asked', favorite: 'Address lookup' };
const KINDS: Record<SourceInfo['kind'], string> = { mls: 'Broker listings', bank: 'Bank and government owned', auction: 'Auctions', owner: 'By owner' };

export function Runs() {
  const { boot, attempt, reload: boots } = useApp(), { data, error, reload } = useApi<Past[]>('/runs'), [open, setOpen] = useState<number | null>(null), [stopping, setStopping] = useState<number | null>(null), run = boot.run;
  useLive((t, d) => { if ((t === 'run' && !d) || (t === 'data' && d.reason === 'run')) reload(); });
  const past = (data ?? []).filter((r) => r.id !== run?.id);
  return <div className="page"><header className="head"><div><h1>Scraping</h1><p>{boot.nextRun ? <>Next run {soon(boot.nextRun)}. </> : 'The schedule is off. '}Scrape now looks for what's new and checks your favorites, usually in under 5 minutes. {boot.cloud ? 'Scheduled scrapes' : <Link to="/settings#schedule">Scheduled scrapes</Link>} read everything and take 10 to 40.</p></div>
      <div className="acts">{run ? (boot.cloud?.login === 'in' ? <Btn icon="stop" kind="bad" disabled={stopping === run.id} onClick={async () => { setStopping(run.id); if (!(await attempt(api('/cloud/stop', {}), 'Stopping. The listings you have stay as they are.'))) setStopping(null); }}>{stopping === run.id ? 'Stopping…' : 'Stop'}</Btn> : run.url ? <a className="btn plain" href={run.url} target="_blank" rel="noreferrer"><Icon n="out" />See it on GitHub</a> : <Btn icon="stop" kind="bad" onClick={() => void attempt(api('/runs/cancel', {}), 'Stopping. What was found so far is kept.')}>Stop</Btn>)
        : boot.cloud ? <><Ask full /><Ask /></> : <><Btn onClick={() => void attempt(api('/runs', { full: true }))}>Full scrape</Btn><Btn kind="main" icon="refresh" onClick={() => void attempt(api('/runs', {}))}>Scrape now</Btn></>}</div></header>
    <CloudNote bare />
    {run && <section className="panel live"><header><h2 aria-live="polite">{run.phase}</h2><span className="sub">{run.label}, started {ago(run.startedAt)}{run.queued ? `. ${plural(run.queued, 'more run')} waiting` : ''}</span></header><div className="bar"><RunBar run={run} /></div><p className="big"><b>{num(run.found)}</b> listings read, <b>{num(run.added)}</b> new homes{run.details.total > 0 && <>, <b>{num(run.details.done)}</b> of {num(run.details.total)} listing pages opened</>}{boot.cloud && '. New listings appear here once it has finished; you can close this page meanwhile.'}</p>{run.steps.length > 0 && <div className="scroll"><Steps steps={run.steps} live /></div>}</section>}
    <section><h2>Where listings come from</h2><p className="sub">Each site is read slowly, one page at a time, following its rules for automated visitors. Turn off any you don't want.</p>
      <div className="sources">{(['mls', 'bank', 'auction', 'owner'] as const).map((k) => <div key={k} className="panel"><h3>{KINDS[k]}</h3>{boot.sources.filter((s) => s.kind === k).map((s) => <div key={s.id} className="source"><Check checked={s.enabled} onChange={async (v) => { await attempt(api('/settings', { sources: { [s.id]: v } }, 'PUT'), `${s.name} ${v ? 'on' : 'off'}`); boots(); }} sub={s.about}>{s.name}</Check>{!boot.cloud && <Btn small kind="ghost" disabled={!!run || !s.enabled} onClick={() => void attempt(api('/runs', { sources: [s.id] }), `Scraping ${s.name}`)}>Scrape only this</Btn>}</div>)}</div>)}</div></section>
    <section><h2>Past runs</h2>{error && <Problem msg={error} retry={reload} />}{!data && !error && <Loading what="past runs" />}{data && !past.length && <p className="sub">None yet.</p>}
      <ul className="runs">{past.map((r) => <li key={r.id}><button type="button" aria-expanded={open === r.id} onClick={() => setOpen(open === r.id ? null : r.id)}><Badge kind={`st-${r.status === 'stopped' ? 'partial' : r.status}`}>{RUN[r.status] ?? r.status}</Badge><span><b>{r.label}</b><small>{WHY[r.trigger] ?? r.trigger}, {ago(r.started_at)} at {clock(r.started_at)}{r.finished_at && `, took ${Math.max(1, Math.round((+new Date(r.finished_at) - +new Date(r.started_at)) / 60000))} min`}</small></span><em>{num(r.found)} listings</em><em>{num(r.added)} new</em><em>{num(r.changed)} changed</em><em>{num(r.gone)} gone</em>{!boot.cloud && <em>{num(r.matched)} matched</em>}</button>{open === r.id && <div className="scroll"><Steps steps={r.steps} /></div>}</li>)}</ul></section></div>;
}
