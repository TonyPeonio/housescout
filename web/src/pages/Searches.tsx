import { useEffect, useState } from 'react';
import type { SavedSearch } from '../../../shared/types.ts';
import { ago, api, EMPTY, filterCount, go, Link, num, plural, useApi, useApp, useDebounced, useLive } from '../lib.tsx';
import { Filters, placeName } from '../filters.tsx';
import { Badge, Btn, Check, CloudNote, Empty, Icon, Seg, Text } from '../ui.tsx';
import { COLORS } from './Deals.tsx';

const WORD = { flip: 'Flip', rent: 'Rent out', either: 'Flip or rent' };

export function SearchList() {
  const { boot, attempt, reload } = useApp();
  return <div className="page"><header className="head"><div><h1>Searches</h1><p>Every active search is scraped {boot.cloud ? 'twice a day' : 'on your schedule'}. Areas that overlap are only read once.</p></div><Btn kind="main" icon="plus" onClick={() => go('/searches/new')}>New search</Btn></header>
    <CloudNote />
    {!boot.searches.length && <Empty title="No searches yet"><p>A search is a set of places plus any filters you like: price, size, condition, profit, cap rate and more.</p></Empty>}
    <div className="stack">{boot.searches.map((s) => <article key={s.id} className={`srow${s.active ? '' : ' off'}`} style={{ '--c': s.color } as React.CSSProperties}>
      <div className="srow-main"><h2><Link to={`/searches/${s.id}`}>{s.name}</Link>{!s.active && <Badge kind="off">Paused</Badge>}</h2>
        <p>{WORD[s.strategy]} · {s.criteria.locations.length ? s.criteria.locations.slice(0, 4).map(placeName).join('; ') + (s.criteria.locations.length > 4 ? ` and ${s.criteria.locations.length - 4} more` : '') : 'no area set'}{filterCount(s.criteria) > 0 && ` · ${plural(filterCount(s.criteria), 'filter')}`}</p><small>{s.lastRunAt ? `Last scraped ${ago(s.lastRunAt)}` : 'Not scraped yet'}</small></div>
      <Link className="srow-n" to={`/?search=${s.id}`}><b>{num(s.matchCount)}</b> {s.matchCount === 1 ? 'match' : 'matches'}{!!s.newCount && <Badge kind="new">{s.newCount} new</Badge>}</Link>
      <div className="srow-act">{!boot.cloud && <Btn small icon="refresh" disabled={!!boot.run || !s.criteria.locations.length} onClick={() => void attempt(api('/runs', { searchId: s.id }), `Scraping ${s.name}`)}>Scrape now</Btn>}<Btn small onClick={() => go(`/searches/${s.id}`)}>Edit</Btn>
        <Btn small kind="ghost" onClick={async () => { await attempt(api(`/searches/${s.id}`, { active: !s.active, criteria: s.criteria }, 'PUT')); reload(); }}>{s.active ? 'Pause' : 'Resume'}</Btn></div></article>)}</div></div>;
}

type Draft = Omit<SavedSearch, 'id' | 'createdAt' | 'lastRunAt'>;

export function SearchEdit({ id }: { id: number | null }) {
  const { boot, attempt, reload } = useApp(), cur = boot.searches.find((s) => s.id === id);
  const blank: Draft = { name: '', strategy: 'either', active: true, color: COLORS[boot.searches.length % COLORS.length], criteria: EMPTY, notify: { newMatch: true, priceDrop: true, statusChange: false, backOnMarket: true, push: true } };
  const [d, setD] = useState<Draft>(cur ?? blank), [sure, setSure] = useState(false), [busy, setBusy] = useState(false);
  const count = useApi<{ count: number }>('/searches/preview', { criteria: useDebounced(d.criteria, 300) });
  useLive((t) => { if (t === 'data') count.reload(); });
  useEffect(() => { if (id && !cur) go('/searches', true); }, []);
  const save = async (scrape: boolean) => {
    setBusy(true);
    const s = await attempt(api<SavedSearch>(id ? `/searches/${id}` : '/searches', { ...d, name: d.name.trim() || (d.criteria.locations[0] ? placeName(d.criteria.locations[0]) : 'New search') }, id ? 'PUT' : 'POST'), scrape ? undefined : 'Search saved');
    setBusy(false);
    if (!s) return;
    if (scrape) await attempt(api('/runs', { searchId: s.id }), `Saved. Scraping ${s.name} now.`);
    reload();
    go(`/?search=${s.id}`);
  };
  const setN = (k: keyof Draft['notify']) => (v: boolean) => setD({ ...d, notify: { ...d.notify, [k]: v } });
  return <div className="page narrow"><Link className="back" to="/searches"><Icon n="left" size={16} />Searches</Link><header className="head"><h1>{id ? cur?.name : 'New search'}</h1></header>
    <section className="panel"><div className="two"><Text label="Name" value={d.name} onChange={(name) => setD({ ...d, name })} placeholder="West side flips" />
      <div className="field"><span className="lab">You want to</span><Seg label="Strategy" options={[['flip', 'Flip'], ['rent', 'Rent out'], ['either', 'Either']]} value={d.strategy} onChange={(strategy) => setD({ ...d, strategy })} /></div></div>
      <div className="field"><span className="lab">Color</span><div className="swatches">{COLORS.map((c, i) => <button key={c} type="button" aria-label={`Color ${i + 1}`} aria-pressed={d.color === c} style={{ background: c }} onClick={() => setD({ ...d, color: c })} />)}</div></div></section>
    <Filters c={d.criteria} set={(criteria) => setD({ ...d, criteria })} />
    <section className="panel"><h2>Tell me about</h2><div className="checks"><Check checked={d.notify.newMatch} onChange={setN('newMatch')}>New matches</Check><Check checked={d.notify.priceDrop} onChange={setN('priceDrop')}>Price drops</Check><Check checked={d.notify.backOnMarket} onChange={setN('backOnMarket')}>Back on the market</Check><Check checked={d.notify.statusChange} onChange={setN('statusChange')}>Pending or gone</Check><Check checked={d.notify.push} onChange={setN('push')} sub={<>Uses the channels set up in <Link to="/settings#alerts">Settings</Link>.</>}>{boot.cloud ? 'Send to my phone too' : 'Send to my email or phone too'}</Check></div></section>
    <div className="savebar"><span>{count.data ? <><b>{num(count.data.count)}</b> on file {count.data.count === 1 ? 'matches' : 'match'} now</> : ' '}</span>
      {id && (sure ? <><span>Delete this search? Its homes stay on file.</span><Btn small onClick={() => setSure(false)}>Keep</Btn><Btn small kind="bad" onClick={async () => { await attempt(api(`/searches/${id}`, undefined, 'DELETE'), 'Search deleted'); reload(); go('/searches'); }}>Delete</Btn></> : <Btn kind="ghost" icon="trash" label="Delete search" onClick={() => setSure(true)} />)}
      <Btn disabled={busy} onClick={() => void save(false)}>Save</Btn>{(!boot.cloud || boot.cloud.connected) && <Btn kind="main" disabled={busy || !d.criteria.locations.length || (!!boot.cloud && !!boot.run)} onClick={() => void save(true)}>Save and scrape now</Btn>}</div></div>;
}
