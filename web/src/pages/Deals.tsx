import { useEffect, useMemo, useRef, useState } from 'react';
import type { Criteria, SavedSearch } from '../../../shared/types.ts';
import { ago, api, clock, day, daysUntil, download, EMPTY, facts, filterCount, full, GRADE, go, Link, num, pct, plural, priceWord, SALE, short, town, TYPE, useApi, useApp, useDebounced, useLive, useSticky, usd, type Row } from '../lib.tsx';
import { Filters, PlacePicker } from '../filters.tsx';
import { ResultsMap, type Pin } from '../map.tsx';
import { Badge, Btn, Check, DealBar, Empty, FavButton, Icon, Loading, Modal, Num, Photo, Problem, Score, Seg, StatusBadge, Text, useTrack } from '../ui.tsx';

interface Stats { total: number; medianPrice: number | null; medianProfit: number | null; medianCap: number | null; underMao: number; cuts: number; unseen: number }
interface Result { stats: Stats; rows: Row[] }
type Sort = { key: string; dir: 'asc' | 'desc' };
type Strategy = SavedSearch['strategy'];

const SORTS: [string, string, 'asc' | 'desc'][] = [
  ['score', 'Best deals', 'desc'], ['firstSeen', 'Newest', 'desc'], ['price', 'Lowest price', 'asc'], ['profit', 'Flip profit', 'desc'], ['roi', 'Flip return', 'desc'], ['mao', 'Most under max offer', 'desc'],
  ['capRate', 'Cap rate', 'desc'], ['cashFlow', 'Cash flow', 'desc'], ['cut', 'Biggest price cut', 'desc'], ['dom', 'Longest listed', 'desc'], ['ppsf', 'Price per sq ft', 'asc'], ['auction', 'Auction date', 'asc'],
];
const STRATEGY: [Strategy, string][] = [['flip', 'Flip'], ['rent', 'Rent out'], ['either', 'Either']];
export const COLORS = ['#257de0', '#e8590c', '#0b8a6a', '#8a5cd6', '#c2255c', '#946200', '#3b6b35', '#5c6b77'];
const PAGE = 48;
// Kept between visits so Back lands on the same list, at the same place, without a flash.
let last: { key: string; res: Result; count: number } | null = null;

export default function Deals({ query }: { query: URLSearchParams }) {
  const { boot, attempt, toast, reload } = useApp();
  const [sid, setSid] = useSticky<number>('d.search', 0), [c, setC] = useSticky<Criteria>('d.criteria', EMPTY), [view, setView] = useSticky<'cards' | 'table' | 'map'>('d.view', 'cards');
  const [sort, setSort] = useSticky<Sort>('d.sort', { key: 'score', dir: 'desc' }), [unseen, setUnseen] = useSticky('d.unseen', false), [wantOpen, setWantOpen] = useSticky('d.open', false), phone = innerWidth <= 760;
  // On a phone the filters cover everything, so they open only when asked for.
  const [phoneOpen, setPhoneOpen] = useState(false), open = phone ? phoneOpen : wantOpen, setOpen = phone ? setPhoneOpen : setWantOpen;
  const [count, setCount] = useState(last?.count ?? PAGE), [saving, setSaving] = useState(false), [hidden, setHidden] = useState(false);
  const search = boot.searches.find((s) => s.id === sid), looking = !!boot.run && !(boot.cloud && boot.total);

  // Links such as /?zip=44107 or /?search=2 preset the page.
  useEffect(() => {
    const zip = query.get('zip'), s = boot.searches.find((x) => x.id === Number(query.get('search')));
    if (zip) { setSid(0); setC({ ...EMPTY, locations: [{ kind: 'zip', zip, state: query.get('state') ?? '' }] }); go('/', true); }
    else if (s) { setSid(s.id); setC(s.criteria); setUnseen(!!query.get('new')); go('/', true); }
  }, [query.toString(), boot.searches.length]); // a search saved a moment ago may not be on the list yet

  const dc = useDebounced(c, 300);
  const body = { criteria: dc, sort: sort.key, dir: sort.dir, unseen, showHidden: hidden, limit: count };
  const key = JSON.stringify({ ...body, limit: 0 });
  const live = useApi<Result>(view === 'map' ? null : '/properties/query', body), pinsApi = useApi<{ stats: Stats; pins: Pin[] }>(view === 'map' ? '/properties/query' : null, { ...body, map: true });
  if (live.data && !live.loading) last = { key, res: live.data, count };
  const res = live.data ?? (last?.key === key ? last.res : null), stats = (view === 'map' ? pinsApi.data?.stats : res?.stats) ?? null;
  const prevKey = useRef(key);
  useEffect(() => { if (prevKey.current !== key) { prevKey.current = key; setCount(PAGE); } }, [key]);
  useLive((t, d) => { if (t === 'data' && d.reason !== 'seen') { live.reload(); pinsApi.reload(); } });

  const pick = (s: SavedSearch | null) => { setSid(s?.id ?? 0); setC(s?.criteria ?? EMPTY); setUnseen(false); };
  const edited = search ? JSON.stringify(search.criteria) !== JSON.stringify(c) : filterCount(c) > 0 || c.locations.length > 0 || !!c.text;
  const update = async () => { if (search && await attempt(api(`/searches/${search.id}`, { criteria: c }, 'PUT'), `Saved changes to ${search.name}`)) reload(); };
  const failed = live.error || pinsApi.error;

  if (!boot.searches.length && !boot.total && !boot.run) return <Welcome />;
  return <div className="deals">
    <h1 className="sr">Deals</h1>
    <div className="tabs" role="group" aria-label="Saved searches">
      <button aria-pressed={!sid} onClick={() => pick(null)}>Everything<small>{num(boot.total)}</small></button>
      {boot.searches.map((s) => <button key={s.id} aria-pressed={sid === s.id} onClick={() => pick(s)}><i style={{ background: s.color }} />{s.name}<small>{num(s.matchCount)}</small>{!!s.newCount && <Badge kind="new">{s.newCount} new</Badge>}</button>)}
      <Link to="/searches/new" className="tab-add"><Icon n="plus" size={15} />New search</Link>
    </div>
    <div className={`split${open ? ' open' : ''}`}>
      {open && <aside className="drawer" aria-label="Filters"><header><h2>Filters</h2><Btn small kind="ghost" onClick={() => setC(search?.criteria ?? EMPTY)} disabled={!edited}>Reset</Btn><Btn small kind="ghost" icon="x" label="Close filters" onClick={() => setOpen(false)} /></header>
        <Filters c={c} set={setC} />
        <footer>{phone && <Btn kind="main" onClick={() => setOpen(false)}>Show {stats ? plural(stats.total, 'home') : 'homes'}</Btn>}{search && edited && <Btn kind="main" onClick={update}>Save to {search.name}</Btn>}<Btn disabled={!edited} onClick={() => setSaving(true)}>Save as new search</Btn></footer></aside>}
      <section className="results">
        <div className="bar">
          <Btn icon="filter" aria-expanded={open} onClick={() => setOpen(!open)}>Filters{filterCount(c) > 0 && <b className="count">{filterCount(c)}</b>}</Btn>
          <label className="find"><Icon n="search" size={16} /><input aria-label="Find in results" placeholder="Street, city, parcel or word" value={c.text ?? ''} onChange={(e) => setC({ ...c, text: e.target.value || undefined })} /></label>
          <label className="sort">Sort <select value={SORTS.some(([k]) => k === sort.key) ? sort.key : ''} onChange={(e) => { const s = SORTS.find(([k]) => k === e.target.value)!; setSort({ key: s[0], dir: s[2] }); }}>{!SORTS.some(([k]) => k === sort.key) && <option value="">By column</option>}{SORTS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
          <Seg label="View" options={[['cards', 'Cards', 'grid'], ['table', 'Table', 'table'], ['map', 'Map', 'map']]} value={view} onChange={setView} />
          <Btn icon="down" kind="ghost" label="Export to spreadsheet" onClick={() => void attempt(download('/export', { criteria: c, sort: sort.key, dir: sort.dir }, `housescout-${new Date().toISOString().slice(0, 10)}.csv`), 'Spreadsheet saved to your downloads')} />
        </div>
        {stats && <div className="statline"><span><b>{num(stats.total)}</b> {stats.total === 1 ? 'home' : 'homes'}</span>{stats.medianPrice != null && <span>Median price <b>{short(stats.medianPrice)}</b></span>}
          <button className="linkish" aria-pressed={!!c.underMaoOnly} disabled={!stats.underMao && !c.underMaoOnly} onClick={() => setC({ ...c, underMaoOnly: c.underMaoOnly ? undefined : true })}><b>{num(stats.underMao)}</b> at or under max offer</button>{stats.medianCap != null && <span>Median cap rate <b>{pct(stats.medianCap)}</b></span>}
          <button className="linkish" aria-pressed={!!c.priceCutsMin} disabled={!stats.cuts && !c.priceCutsMin} onClick={() => setC({ ...c, priceCutsMin: c.priceCutsMin ? undefined : 1 })}><b>{num(stats.cuts)}</b> with price cuts</button>
          <span className="right"><Check checked={unseen} onChange={setUnseen}>Only unseen ({num(stats.unseen)})</Check><Check checked={hidden} onChange={setHidden}>Show hidden</Check></span></div>}
        {failed ? <Problem msg={failed} retry={() => { live.reload(); pinsApi.reload(); }} />
          : view === 'map' ? (pinsApi.data ? <MapView pins={pinsApi.data.pins} c={pinsApi.asked.criteria} /> : <Loading what="the map" />)
          : !res ? <Loading what="homes" />
          : !res.rows.length && boot.cloud && search && !search.lastRunAt && boot.total ? <Empty title="Not scraped yet"><p>{boot.cloud.connected ? `The published listings don't cover this area yet. ${boot.run ? 'If the scrape running now started before you added it, the next one will read it.' : 'Press Scrape now, or wait for the next run.'}` : <>The published listings don't cover this area. <Link to="/settings#github">Connect the site to GitHub</Link> to have it scraped.</>}</p></Empty>
          : !res.rows.length ? <Empty title={looking ? 'Still looking' : 'Nothing matches'}><p>{looking ? (boot.cloud ? 'The first scrape is running on GitHub. Homes show up here once it finishes, usually 15 to 40 minutes after it starts.' : 'Homes appear here as each site is read.') : boot.total ? 'Loosen a filter, or widen the area. Deal-number filters hide homes whose value cannot be worked out.' : 'Run a scrape to bring in homes.'}</p>{!looking && (edited || unseen) && <Btn onClick={() => { setC(search?.criteria ?? EMPTY); setUnseen(false); }}>Reset filters</Btn>}</Empty>
          : view === 'cards' ? <div className="cards">{res.rows.map((p) => <Card key={p.id} p={p} strategy={search?.strategy ?? 'either'} onGone={live.reload} />)}</div>
          : <Table rows={res.rows} sort={sort} setSort={setSort} />}
        {view !== 'map' && res && res.rows.length > 0 && <div className="more">{res.stats.total > res.rows.length && res.rows.length < 300 && <Btn onClick={() => setCount(count + PAGE)} disabled={live.loading}>{live.loading ? 'Loading…' : `Show ${Math.min(PAGE, res.stats.total - res.rows.length)} more`}</Btn>}<span>{num(res.rows.length)} of {num(res.stats.total)}{res.rows.length >= 300 && res.stats.total > 300 && '. Add a filter to narrow the rest, or export them all.'}</span>
          {unseen && <Btn kind="ghost" onClick={async () => { await attempt(api('/properties/seen', { ids: res.rows.map((r) => r.id) }), 'Marked as seen'); live.reload(); reload(); }}>Mark these as seen</Btn>}</div>}
      </section>
    </div>
    {saving && <SaveSearch criteria={c} onClose={() => setSaving(false)} onSaved={(s) => { setSaving(false); reload(); setSid(s.id); toast(`Saved ${s.name}. It runs with every scrape.`); }} />}
  </div>;
}

export function Card({ p, strategy, onGone }: { p: Row; strategy: string; onGone?: () => void }) {
  const m = p.metrics, track = useTrack(), left = daysUntil(p.auctionDate), rentFirst = strategy === 'rent' || (strategy === 'either' && (m?.flipProfit ?? 0) <= 0 && (m?.cashFlow ?? 0) > 0);
  const flipBox = <dl key="f"><div><dt>Flip profit</dt><dd className={(m?.flipProfit ?? 0) < 0 ? 'bad' : 'good'}>{short(m?.flipProfit)}</dd></div><div><dt>Return</dt><dd>{pct(m?.flipRoi, 0)}</dd></div><div><dt>Max offer</dt><dd>{short(m?.mao)}</dd></div></dl>;
  const rentBox = <dl key="r"><div><dt>Cash flow</dt><dd className={(m?.cashFlow ?? 0) < 0 ? 'bad' : 'good'}>{m?.cashFlow == null ? '–' : `${short(m.cashFlow)}/mo`}</dd></div><div><dt>Cap rate</dt><dd>{pct(m?.capRate)}</dd></div><div><dt>Rent</dt><dd>{short(m?.rent)}</dd></div></dl>;
  return <article className={`card${p.seenAt ? ' seen' : ''}${p.hidden ? ' ishidden' : ''}`}>
    <Link to={`/home/${p.id}`} className="card-photo" tabIndex={-1} aria-hidden="true"><Photo src={p.photo} alt="" />
      <span className="card-badges">{!p.seenAt && <Badge kind="new">New</Badge>}{p.saleType !== 'standard' && <Badge kind="sale">{SALE[p.saleType]}</Badge>}<StatusBadge p={p} />{p.priceCutPct >= 1 && <Badge kind="cut">Cut {pct(p.priceCutPct, 0)}</Badge>}</span></Link>
    <div className="card-act"><FavButton p={p} /><button type="button" className="fav" aria-label={p.hidden ? 'Unhide' : 'Hide this home'} title={p.hidden ? 'Unhide' : 'Hide this home'} onClick={() => void track(p, { hidden: !p.hidden }, p.hidden ? 'Back in your results' : `Hid ${p.address}`, p.hidden ? undefined : { hidden: false }).then(onGone)}><Icon n="hide" /></button></div>
    <div className="card-main">
      <div className="card-price"><strong>{p.price ? usd(p.price) : 'No price yet'}</strong>{priceWord(p.priceKind) && <em>{priceWord(p.priceKind)}</em>}<Score v={m?.score} /></div>
      <h3><Link to={`/home/${p.id}`}>{full(p)}</Link></h3>
      <p className="card-town">{town(p)}</p>
      <p className="card-facts">{facts(p)}{p.type !== 'house' && facts(p) !== TYPE[p.type] && ` · ${TYPE[p.type]}${p.units > 2 ? `, ${p.units} units` : ''}`}{p.yearBuilt && ` · ${p.yearBuilt}`}</p>
      <DealBar price={p.price} rehab={m?.rehab} arv={m?.arv} profit={m?.flipProfit} mao={m?.mao} />
      {rentFirst ? [rentBox, flipBox] : [flipBox, rentBox]}
      <p className="card-foot">{p.grade ? <Badge kind={`g-${p.grade}`}>{GRADE[p.grade]}</Badge> : <Badge kind="g">Condition unknown</Badge>}{left != null && left >= 0 ? <span className="warn">{left === 0 ? 'Auction today' : `Auction in ${plural(left, 'day')}`}</span> : p.dom != null ? <span>{plural(p.dom, 'day')} listed</span> : <span>Found {ago(p.firstSeen)}</span>}</p>
    </div>
  </article>;
}

type Col = [string, string, (p: Row) => React.ReactNode, string?];
const tone = (n: number | null | undefined) => ((n ?? 0) < 0 ? 'bad' : 'good');
const COLS: Col[] = [
  ['score', 'Score', (p) => <Score v={p.metrics?.score} />], ['address', 'Address', (p) => <span className="cell-addr"><Link to={`/home/${p.id}`}>{full(p)}</Link><small>{town(p)}</small></span>, 'l'],
  ['price', 'Price', (p) => <>{usd(p.price)}{priceWord(p.priceKind) && <small>{priceWord(p.priceKind)}</small>}</>], ['cut', 'Cut', (p) => (p.priceCutPct >= 0.5 ? pct(p.priceCutPct, 0) : '–')], ['beds', 'Bd', (p) => num(p.beds)], ['baths', 'Ba', (p) => num(p.baths, 1)], ['sqft', 'Sq ft', (p) => num(p.sqft)], ['year', 'Built', (p) => p.yearBuilt ?? '–'],
  ['grade', 'Condition', (p) => (p.grade ? GRADE[p.grade] : '–'), 'l'], ['arv', 'ARV', (p) => <span className={`conf-${p.metrics?.arvConfidence}`} title={`${p.metrics?.arvConfidence} confidence`}>{short(p.metrics?.arv)}</span>], ['rehab', 'Rehab', (p) => short(p.metrics?.rehab)], ['mao', 'Max offer', (p) => short(p.metrics?.mao)],
  ['profit', 'Flip profit', (p) => <b className={tone(p.metrics?.flipProfit)}>{short(p.metrics?.flipProfit)}</b>], ['roi', 'Return', (p) => pct(p.metrics?.flipRoi, 0)], ['rent', 'Rent', (p) => short(p.metrics?.rent)], ['capRate', 'Cap', (p) => pct(p.metrics?.capRate)],
  ['cashFlow', 'Cash flow', (p) => <b className={tone(p.metrics?.cashFlow)}>{short(p.metrics?.cashFlow)}</b>], ['coc', 'CoC', (p) => pct(p.metrics?.coc)], ['dom', 'Days', (p) => num(p.dom)], ['firstSeen', 'Found', (p) => day(p.firstSeen)],
];
const ASC = new Set(['price', 'address', 'rehab']);
function Table({ rows, sort, setSort }: { rows: Row[]; sort: Sort; setSort: (s: Sort) => void }) {
  return <div className="scroll"><table className="grid"><thead><tr><th aria-label="Favorite" />{COLS.map(([k, l, , a]) => <th key={k} className={a} aria-sort={sort.key === k ? (sort.dir === 'asc' ? 'ascending' : 'descending') : undefined}><button onClick={() => setSort({ key: k, dir: sort.key === k ? (sort.dir === 'asc' ? 'desc' : 'asc') : ASC.has(k) ? 'asc' : 'desc' })}>{l}{sort.key === k && <i>{sort.dir === 'asc' ? '▲' : '▼'}</i>}</button></th>)}</tr></thead>
    <tbody>{rows.map((p) => <tr key={p.id} className={`go${p.seenAt ? ' seen' : ''}`} onClick={(e) => { if (!(e.target as HTMLElement).closest('a,button') && !getSelection()?.toString()) go(`/home/${p.id}`); }}><td><FavButton p={p} small /></td>{COLS.map(([k, , f, a]) => <td key={k} className={a}>{f(p)}</td>)}</tr>)}</tbody></table></div>;
}

function MapView({ pins, c }: { pins: Pin[]; c: Criteria }) {
  const [id, setId] = useState<number | null>(null), one = useApi<any[]>(id ? '/properties/many' : null, { ids: [id] });
  const p = one.data?.[0], row: Row | null = p ? { ...p, photo: p.photos[0] ?? null, photoCount: p.photos.length } : null;
  return <div className="mapview"><ResultsMap pins={pins} areas={c.locations} active={id} onPick={setId} />{row && id && <div className="mapcard"><Btn small icon="x" label="Close" onClick={() => setId(null)} /><Card p={row} strategy="either" /></div>}{!pins.length && <p className="mapnote">No homes with a map position match these filters.</p>}</div>;
}

export function SaveSearch({ criteria, onClose, onSaved }: { criteria: Criteria; onClose: () => void; onSaved: (s: SavedSearch) => void }) {
  const { attempt, boot } = useApp(), [name, setName] = useState(''), [strategy, setStrategy] = useState<Strategy>('either'), [busy, setBusy] = useState(false);
  const save = async () => { setBusy(true); const s = await attempt(api<SavedSearch>('/searches', { name: name.trim() || 'New search', strategy, criteria, color: COLORS[boot.searches.length % COLORS.length] })); setBusy(false); if (s) onSaved(s); };
  return <Modal title="Save this search" onClose={onClose} foot={<><Btn onClick={onClose}>Cancel</Btn><Btn kind="main" disabled={busy} onClick={save}>Save search</Btn></>}>
    <Text label="Name" value={name} onChange={setName} placeholder="West side flips" />
    <div className="field"><span className="lab">You want to</span><Seg label="Strategy" options={STRATEGY} value={strategy} onChange={setStrategy} /></div>
    {!criteria.locations.length && <p className="note">This search has no area yet, so it filters homes already on file but won't scrape anywhere new. Add a place to fix that.</p>}
  </Modal>;
}

function Welcome() {
  const { attempt, reload, boot } = useApp(), [c, setC] = useState<Criteria>(EMPTY), [strategy, setStrategy] = useState<Strategy>('either'), [busy, setBusy] = useState(false);
  const wide = useMemo(() => c.locations.length > 0 && c.locations.every((l) => l.kind === 'state'), [c]);
  const start = async () => {
    setBusy(true);
    const l = c.locations[0], place = l.kind === 'zip' ? l.zip : l.kind === 'state' ? l.state : l.kind === 'radius' || l.kind === 'polygon' ? l.label : l.name;
    const s = await attempt(api('/searches', { name: `${place} ${strategy === 'flip' ? 'flips' : strategy === 'rent' ? 'rentals' : 'deals'}`, strategy, criteria: c, color: COLORS[0] }));
    if (s && await attempt(api('/runs', {}))) reload();
    setBusy(false);
  };
  return <div className="welcome"><div><h1>Where do you buy?</h1><p>Name a few places and a ceiling price. HouseScout reads {boot.sources.length} listing sites now, then again every day at {boot.settings.schedule.times.map((t) => clock(`2024-01-01T${t}:00`)).join(' and ')}, and works out the flip and rental numbers on every home it finds.</p></div>
    <form onSubmit={(e) => { e.preventDefault(); void start(); }}>
      <PlacePicker autoFocus label="Places" value={c.locations} onChange={(locations) => setC({ ...c, locations })} hint={wide ? 'Whole states cover foreclosures, auctions and by-owner posts. Add cities, counties or ZIPs to include broker listings.' : 'Cities, counties, ZIP codes, or draw on the map.'} />
      <div className="two"><div className="field"><span className="lab">Most you'd pay</span><Num label="Most you'd pay" pre="$" placeholder="No limit" value={c.priceMax} onChange={(priceMax) => setC({ ...c, priceMax })} /></div>
        <div className="field"><span className="lab">You want to</span><Seg label="Strategy" options={STRATEGY} value={strategy} onChange={setStrategy} /></div></div>
      <Btn kind="main" type="submit" disabled={!c.locations.length || busy}>Find houses</Btn>
      <p className="sub">Every other filter can be set afterwards. Already have a house in mind? <Link to="/favorites">Add its address to favorites</Link>.</p>
    </form></div>;
}
