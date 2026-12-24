import { Component, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/ibm-plex-sans/400.css';
import '@fontsource/ibm-plex-sans/500.css';
import '@fontsource/ibm-plex-sans/600.css';
import '@fontsource/ibm-plex-sans-condensed/500.css';
import '@fontsource/ibm-plex-sans-condensed/600.css';
import './styles.css';
import { ago, api, AppCtx, connect, go, Link, num, openSite, soon, useLive, useLoc, type App, type Boot, type RunState } from './lib.tsx';
import { Btn, Icon, Problem } from './ui.tsx';
import Deals from './pages/Deals.tsx';
import { SearchEdit, SearchList } from './pages/Searches.tsx';
import Favorites from './pages/Favorites.tsx';
import { Compare, Markets, Pipeline } from './pages/Boards.tsx';
import Home from './pages/Home.tsx';
import { Alerts, Runs } from './pages/Activity.tsx';
import Settings from './pages/Settings.tsx';

const NAV: [string, string, string][] = [['/', 'Deals', 'deals'], ['/searches', 'Searches', 'search'], ['/favorites', 'Favorites', 'star'], ['/pipeline', 'Pipeline', 'board'], ['/markets', 'Markets', 'chart'], ['/alerts', 'Alerts', 'bell'], ['/scraping', 'Scraping', 'refresh'], ['/settings', 'Settings', 'gear']];

class Guard extends Component<{ children: ReactNode; at: string }, { err: Error | null; at: string }> {
  state = { err: null as Error | null, at: this.props.at };
  static getDerivedStateFromError(err: Error) { return { err }; }
  static getDerivedStateFromProps(p: { at: string }, s: { at: string }) { return p.at === s.at ? null : { err: null, at: p.at }; }
  render() { return this.state.err ? <Problem msg={this.state.err.message} retry={() => this.setState({ err: null })} /> : this.props.children; }
}

interface Toast { id: number; msg: string; kind: 'ok' | 'bad'; action?: { label: string; run: () => void } }

function Shell() {
  const [boot, setBoot] = useState<Boot | null>(null), [err, setErr] = useState<string | null>(null), [toasts, setToasts] = useState<Toast[]>([]), loc = useLoc(), n = useRef(0);
  const reload = useCallback(() => { api<Boot>('/bootstrap').then((b) => { setBoot(b); setErr(null); }, (e) => setErr(e.message)); }, []);
  const toast: App['toast'] = useCallback((msg, kind = 'ok', action) => { const id = ++n.current; setToasts((t) => [...t.slice(-2), { id, msg, kind, action }]); setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), kind === 'bad' ? 9000 : 5000); }, []);
  const attempt: App['attempt'] = useCallback(async (p, ok) => { try { const r = await p; if (ok) toast(ok); return r; } catch (e) { toast((e as Error).message, 'bad'); return null; } }, [toast]);
  useEffect(() => { openSite().then(() => { connect(); reload(); }, (e) => setErr(e.message)); }, []);
  useLive((t, d) => { if (t === 'run') { setBoot((b) => (b ? { ...b, run: d as RunState | null } : b)); if (!d) reload(); } else if (t === 'alerts' || (t === 'data' && d.reason !== 'seen')) reload(); });
  const ctx = useMemo<App | null>(() => boot && { boot, reload, toast, attempt }, [boot, reload, toast, attempt]);
  const [path, qs] = loc.split('?'), query = useMemo(() => new URLSearchParams(qs), [qs]), seg = path.split('/').filter(Boolean);
  const here = NAV.find(([to]) => (to === '/' ? path === '/' : path.startsWith(to)));
  useEffect(() => { document.title = here ? `${here[1]} | HouseScout` : 'HouseScout'; }, [here]);

  if (!ctx || !boot) return <main className="splash">{err ? <Problem msg={err} retry={__CLOUD__ ? () => location.reload() : reload} /> : <p className="loading">Opening HouseScout…</p>}</main>;
  const page = !seg.length ? <Deals query={query} /> : seg[0] === 'home' ? <Home key={seg[1]} id={Number(seg[1])} /> : seg[0] === 'searches' ? (seg[1] ? <SearchEdit key={seg[1]} id={seg[1] === 'new' ? null : Number(seg[1])} /> : <SearchList />)
    : seg[0] === 'favorites' ? <Favorites /> : seg[0] === 'pipeline' ? <Pipeline /> : seg[0] === 'compare' ? <Compare ids={(query.get('ids') ?? '').split(',').map(Number).filter(Boolean)} /> : seg[0] === 'markets' ? <Markets /> : seg[0] === 'alerts' ? <Alerts /> : seg[0] === 'scraping' ? <Runs /> : seg[0] === 'settings' ? <Settings />
    : <div className="empty"><h2>There's no page here</h2><Btn onClick={() => go('/')}>Go to deals</Btn></div>;
  const run = boot.run, cl = boot.cloud, ready = boot.searches.some((s) => s.active) || boot.total > 0;
  const done = run ? run.steps.filter((s) => !['waiting', 'running'].includes(s.status)).length : 0;
  return <AppCtx.Provider value={ctx}><a className="skip" href="#main">Skip to content</a>
    <div className="shell"><aside className="rail"><Link to="/" className="brand"><svg width="26" height="26" viewBox="0 0 32 32" aria-hidden="true"><path d="M5 15.500 16 6l11 9.500M8.500 13.500V26h15V13.500" fill="none" stroke="currentColor" strokeWidth="2.600" strokeLinejoin="round" strokeLinecap="round" /><path d="M13 26v-7h6v7" className="door" /></svg>HouseScout</Link>
      <nav aria-label="Main">{NAV.map(([to, l, ic]) => <Link key={to} to={to} aria-current={here?.[0] === to ? 'page' : undefined}><Icon n={ic} size={20} /><span>{l}</span>{to === '/alerts' && boot.unread > 0 && <b className="count">{boot.unread > 99 ? '99+' : boot.unread}</b>}</Link>)}</nav>
      <div className="runbox">{run && cl ? <Link to="/scraping"><b>{run.phase}</b><progress aria-label="Scraping" /><small>Started {ago(run.startedAt)}. Usually 15 to 40 minutes.</small></Link> : cl && !cl.connected ? <><a className="btn main" href={cl.url} target="_blank" rel="noreferrer"><Icon n="refresh" />Scrape now</a><small>Opens GitHub. <Link to="/settings#github">Connect it</Link> to scrape from here.</small></> : run ? <><Link to="/scraping"><b>{run.phase}</b><progress max={run.steps.length + 1} value={done + (run.details.total ? run.details.done / run.details.total : 0)} aria-label="Scrape progress" /><small>{num(run.found)} listings, {num(run.added)} new</small></Link></> : <><Btn kind="main" icon="refresh" disabled={!ready} onClick={() => void attempt(api('/runs', {}), cl ? 'Asked GitHub to scrape. It starts within a minute.' : 'Scraping now. Homes appear as each site is read.')}>Scrape now</Btn><small>Next run {soon(boot.nextRun)}</small></>}</div></aside>
      <main id="main" tabIndex={-1}>{err && <p className="offline" role="alert">{err}</p>}{cl?.waiting && <p className="offline fresh" role="status">New listings are in. <button type="button" onClick={() => location.reload()}>Show them</button></p>}{cl?.failed && <p className="offline" role="alert">The last scrape failed, so these are the listings from {ago(cl.at)}. <a href={cl.failed} target="_blank" rel="noreferrer">See why on GitHub</a></p>}<Guard at={path}>{page}</Guard></main></div>
    <div className="toasts" role="status" aria-live="polite">{toasts.map((t) => <div key={t.id} className={t.kind}>{t.msg}{t.action && <button type="button" onClick={() => { t.action!.run(); setToasts((x) => x.filter((y) => y.id !== t.id)); }}>{t.action.label}</button>}</div>)}</div></AppCtx.Provider>;
}

createRoot(document.getElementById('root')!).render(<Shell />);
