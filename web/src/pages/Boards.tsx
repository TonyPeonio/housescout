// Pipeline board, side-by-side comparison and ZIP code markets.
import { useMemo, useState, type ReactNode } from 'react';
import type { Property } from '../../../shared/types.ts';
import { ago, api, day, facts, full, go, GRADE, Link, num, pct, SALE, short, STAGES, STATUS, town, TYPE, useApi, useApp, useLive, usd, type Row } from '../lib.tsx';
import { Btn, Empty, Icon, Loading, Photo, Problem, Score, Spark, useTrack } from '../ui.tsx';

export function Pipeline() {
  const { data, error, reload, set } = useApi<Row[]>('/pipeline'), track = useTrack(), [over, setOver] = useState<string | null>(null);
  useLive((t, d) => { if (t === 'data' && d.reason !== 'seen') reload(); });
  if (error) return <Problem msg={error} retry={reload} />;
  if (!data) return <Loading what="your pipeline" />;
  const move = (id: number, stage: string | null) => {
    const p = data.find((x) => x.id === id);
    if (!p || p.stage === stage) return;
    set(stage ? data.map((x) => (x.id === id ? { ...x, stage, stageAt: new Date().toISOString() } : x)) : data.filter((x) => x.id !== id));
    void track(p, { stage });
  };
  const open = data.filter((p) => !['passed', 'owned'].includes(p.stage!)), sum = (f: (p: Row) => number | null | undefined) => open.reduce((s, p) => s + Math.max(0, f(p) ?? 0), 0);
  return <div className="page wide"><header className="head"><div><h1>Pipeline</h1><p>{data.length ? <>{num(open.length)} in play, {short(sum((p) => p.price))} of asking price, {short(sum((p) => p.metrics?.flipProfit))} of possible flip profit.</> : 'Move homes from first look to owned.'}</p></div></header>
    {!data.length ? <Empty title="Nothing in the pipeline"><p>Open any home and pick a stage, such as Researching or Offer out. It shows up here, and gets checked on every scrape like a favorite.</p></Empty>
      : <div className="board">{STAGES.map(([k, l]) => { const list = data.filter((p) => p.stage === k); return <section key={k} className={over === k ? 'over' : ''} onDragOver={(e) => { e.preventDefault(); setOver(k); }} onDragLeave={() => setOver(null)} onDrop={(e) => { e.preventDefault(); setOver(null); move(Number(e.dataTransfer.getData('text/plain')), k); }}>
        <h2>{l}<small>{list.length}</small></h2>{list.map((p) => <article key={p.id} draggable onDragStart={(e) => e.dataTransfer.setData('text/plain', String(p.id))}><Link to={`/home/${p.id}`} draggable={false} tabIndex={-1} aria-hidden="true"><Photo src={p.photo} alt="" /></Link><div><Link to={`/home/${p.id}`} draggable={false}>{full(p)}</Link><small>{town(p)}</small><p><b>{usd(p.price)}</b><Score v={p.metrics?.score} /></p><small>Moved here {ago(p.stageAt)}</small>
          <select aria-label={`Stage for ${full(p)}`} value={k} onChange={(e) => move(p.id, e.target.value || null)}>{STAGES.map(([a, b]) => <option key={a} value={a}>{b}</option>)}<option value="">Remove</option></select></div></article>)}</section>; })}</div>}
  </div>;
}

type Line = [string, (p: Property) => string, ((p: Property) => number | null | undefined)?, ('hi' | 'lo')?];
const room = (p: Property) => (p.metrics?.mao != null && p.price ? p.metrics.mao - p.price : null), ppsf = (p: Property) => (p.price && p.sqft ? p.price / p.sqft : null);
const LINES: (Line | string)[] = [
  'The house', ['Facts', (p) => facts(p)], ['Type', (p) => TYPE[p.type]], ['Year built', (p) => String(p.yearBuilt ?? '–')], ['Lot', (p) => (p.lotAcres ? `${num(p.lotAcres, 2)} acres` : '–')], ['Condition', (p) => (p.grade ? GRADE[p.grade] : '–')], ['Sale', (p) => `${SALE[p.saleType]}, ${STATUS[p.status].toLowerCase()}`], ['Days listed', (p) => num(p.dom)],
  'Buying', ['Price', (p) => usd(p.price), (p) => p.price, 'lo'], ['Per sq ft', (p) => usd(ppsf(p)), ppsf, 'lo'], ['Taxes a year', (p) => usd(p.taxesAnnual), (p) => p.taxesAnnual, 'lo'],
  'Flip', ['Resale value', (p) => usd(p.metrics?.arv), (p) => p.metrics?.arv, 'hi'], ['Rehab', (p) => usd(p.metrics?.rehab), (p) => p.metrics?.rehab, 'lo'], ['Profit', (p) => usd(p.metrics?.flipProfit), (p) => p.metrics?.flipProfit, 'hi'], ['Return on cash', (p) => pct(p.metrics?.flipRoi, 0), (p) => p.metrics?.flipRoi, 'hi'], ['Max offer', (p) => usd(p.metrics?.mao)], ['Room under max offer', (p) => usd(room(p)), room, 'hi'],
  'Rent', ['Rent a month', (p) => usd(p.metrics?.rent), (p) => p.metrics?.rent, 'hi'], ['Cash flow a month', (p) => usd(p.metrics?.cashFlow), (p) => p.metrics?.cashFlow, 'hi'], ['Cap rate', (p) => pct(p.metrics?.capRate), (p) => p.metrics?.capRate, 'hi'], ['Cash-on-cash', (p) => pct(p.metrics?.coc), (p) => p.metrics?.coc, 'hi'], ['Debt coverage', (p) => num(p.metrics?.dscr, 2), (p) => p.metrics?.dscr, 'hi'], ['BRRRR cash left in', (p) => usd(p.metrics?.brrrrCashLeft), (p) => p.metrics?.brrrrCashLeft, 'lo'],
];
export function Compare({ ids }: { ids: number[] }) {
  const { data, error } = useApi<Property[]>('/properties/many', { ids });
  if (error) return <Problem msg={error} />;
  if (!data) return <Loading what="the comparison" />;
  if (!data.length) return <Empty title="Nothing to compare"><p>Tick two to four homes on the <Link to="/favorites">Favorites</Link> page, then press Compare.</p></Empty>;
  return <div className="page"><Link className="back" to="/favorites"><Icon n="left" size={16} />Favorites</Link><header className="head"><div><h1>Side by side</h1><p>The best figure in each row is in bold.</p></div></header>
    <div className="scroll"><table className="grid compare"><thead><tr><th />{data.map((p) => <th key={p.id}><Link to={`/home/${p.id}`} tabIndex={-1} aria-hidden="true"><Photo src={p.photos[0] ?? null} alt="" /></Link><Link to={`/home/${p.id}`}>{full(p)}</Link><small>{town(p)}</small><Score v={p.metrics?.score} /></th>)}</tr></thead>
      <tbody>{LINES.map((l) => {
        if (typeof l === 'string') return <tr key={l} className="group"><th colSpan={data.length + 1}>{l}</th></tr>;
        const [name, show, val, dir] = l, v = val ? data.map(val).filter((x): x is number => x != null) : [], best = v.length > 1 && new Set(v).size > 1 ? (dir === 'hi' ? Math.max(...v) : Math.min(...v)) : null;
        return <tr key={name}><th>{name}</th>{data.map((p) => <td key={p.id}>{best != null && val!(p) === best ? <b className="best">{show(p)}</b> : show(p)}</td>)}</tr>;
      })}</tbody></table></div></div>;
}

interface M { zip: string; city: string; state: string; count: number; active: number; pendingPct: number | null; medianAsk: number | null; ppsf: number | null; dom: number | null; cutPct: number | null; value: number | null; g1: number | null; g5: number | null; rent: number | null; rentG: number | null; yield: number | null; deals: number; series: number[] }
const COLS: [keyof M, string, (m: M) => ReactNode, string][] = [
  ['zip', 'ZIP', (m) => <span className="cell-addr"><Link to={`/?zip=${m.zip}&state=${m.state}`}>{m.zip}</Link><small>{m.city}, {m.state}</small></span>, 'ZIP code'], ['deals', 'Deals', (m) => <b>{m.deals}</b>, 'Homes scoring 60 or better'], ['count', 'For sale', (m) => num(m.count), 'Homes on file, active or pending'], ['medianAsk', 'Median ask', (m) => short(m.medianAsk), 'Middle asking price'], ['ppsf', '$/sq ft', (m) => (m.ppsf ? `$${num(m.ppsf)}` : '–'), 'Middle asking price per square foot'],
  ['value', 'Typical value', (m) => short(m.value), 'Zillow home value index'], ['g1', '1 yr', (m) => <span className={(m.g1 ?? 0) < 0 ? 'bad' : ''}>{pct(m.g1)}</span>, 'Change in value over a year'], ['g5', '5 yr', (m) => pct(m.g5, 0), 'Change in value over five years'], ['series', 'Trend', (m) => <Spark values={m.series} label={`Typical value in ${m.zip}, now ${short(m.value)}`} />, 'Home value over time'],
  ['rent', 'Rent', (m) => short(m.rent), 'Zillow rent index, all sizes'], ['rentG', 'Rent 1 yr', (m) => pct(m.rentG), 'Change in rent over a year'], ['yield', 'Gross yield', (m) => pct(m.yield), 'A year of rent over typical value'], ['pendingPct', 'Pending', (m) => pct(m.pendingPct, 0), 'Share of listings under contract. Higher means faster sales.'], ['dom', 'Days', (m) => num(m.dom), 'Middle days on market'], ['cutPct', 'Cut price', (m) => pct(m.cutPct, 0), 'Share of active listings with a price cut'],
];
export function Markets() {
  const [min, setMin] = useState(3), { data, error, reload } = useApi<{ rows: M[]; status: { updatedAt: string | null; loading: boolean; error: string | null } }>(`/markets?min=${min}`), { boot, attempt } = useApp(), [sort, setSort] = useState<{ k: keyof M; d: 1 | -1 }>({ k: 'deals', d: -1 });
  useLive((t, d) => { if (t === 'data' && d.reason !== 'seen') reload(); });
  const rows = useMemo(() => [...(data?.rows ?? [])].sort((a, b) => { const x = a[sort.k], y = b[sort.k]; return x == null ? 1 : y == null ? -1 : (x < y ? -1 : x > y ? 1 : 0) * sort.d; }), [data, sort]);
  if (error) return <Problem msg={error} retry={reload} />;
  if (!data) return <Loading what="markets" />;
  const left = (k: keyof M) => (k === 'zip' || k === 'series' ? 'l' : '');
  return <div className="page wide"><header className="head"><div><h1>Markets</h1><p>ZIP codes you have homes in. 30-year mortgages average {pct(boot.rate.rate, 2)}{boot.rate.asOf && ` as of ${boot.rate.asOf}`}.</p></div><div className="acts"><label className="sort">At least <select value={min} onChange={(e) => setMin(+e.target.value)}>{[1, 3, 10, 25].map((n) => <option key={n} value={n}>{n === 1 ? '1 home' : `${n} homes`}</option>)}</select></label>{!boot.cloud && <Btn icon="refresh" disabled={data.status.loading} onClick={() => void attempt(api('/markets/refresh', {}), 'Updating values and rents. This takes a minute or two.')}>Update values</Btn>}</div></header>
    {!rows.length ? <Empty title="No areas yet"><p>ZIP codes show up here once a scrape has found homes in them.</p></Empty> : <div className="scroll"><table className="grid"><thead><tr>{COLS.map(([k, l, , t]) => <th key={k} className={left(k)} title={t} aria-sort={sort.k === k ? (sort.d === 1 ? 'ascending' : 'descending') : undefined}>{k === 'series' ? l : <button onClick={() => setSort({ k, d: sort.k === k ? (sort.d === 1 ? -1 : 1) : k === 'zip' ? 1 : -1 })}>{l}{sort.k === k && <i>{sort.d === 1 ? '▲' : '▼'}</i>}</button>}</th>)}</tr></thead>
      <tbody>{rows.map((m) => <tr key={m.zip} className="go" onClick={(e) => { if (!(e.target as HTMLElement).closest('a')) go(`/?zip=${m.zip}&state=${m.state}`); }}>{COLS.map(([k, , f]) => <td key={k} className={left(k)}>{f(m)}</td>)}</tr>)}</tbody></table></div>}
    <p className="sub">Typical values and rents come from Zillow Research, updated monthly{data.status.updatedAt && ` (last loaded ${day(data.status.updatedAt)})`}. Everything else is counted from the listings on file.{data.status.error && ` The last update failed: ${data.status.error}`}</p></div>;
}
