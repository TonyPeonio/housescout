import { useState } from 'react';
import { ago, api, day, download, EMPTY, facts, full, go, Link, num, pct, plural, short, signed, STATUS, town, useApi, useApp, useLive, usd, type Row } from '../lib.tsx';
import { Badge, Btn, CloudNote, Empty, FavButton, Loading, Num, Photo, Problem, Score, Spark, useTrack } from '../ui.tsx';

type Fav = Row & { history: { at: string; type: string; old: string | null; new: string | null }[] };
interface Added { input: string; id?: number; found?: boolean; lookingUp?: boolean; error?: string }
const tone = (n: number | null | undefined) => ((n ?? 0) < 0 ? 'bad' : 'good');

export default function Favorites() {
  const { data, error, loading, reload } = useApi<Fav[]>('/favorites'), { attempt, boot } = useApp(), track = useTrack();
  const [input, setInput] = useState(''), [target, setTarget] = useState<number>(), [busy, setBusy] = useState(false), [out, setOut] = useState<Added[]>([]), [sel, setSel] = useState<number[]>([]);
  useLive((t) => { if (t === 'data') reload(); });
  const add = async () => {
    if (!input.trim()) return;
    setBusy(true);
    const r = await attempt(api<Added[]>('/favorites', { input, targetPrice: target }));
    setBusy(false);
    if (!r) return;
    setOut(r);
    setInput(r.filter((x) => x.error).map((x) => x.input).join('\n'));
    if (!r.some((x) => x.error)) setTarget(undefined);
    reload();
  };
  const toggle = (id: number) => setSel(sel.includes(id) ? sel.filter((x) => x !== id) : [...sel, id].slice(-4));
  const outcome = (o: Added, p?: Fav) => o.error ?? (p && p.status !== 'not_listed' && p.price ? `is ${STATUS[p.status].toLowerCase()} at ${usd(p.price)}.` : boot.cloud ? `isn't in the published listings. ${boot.cloud.connected ? "It's on your list, and the scraper is looking for it now." : "It's on your list in this browser. Connect GitHub in Settings so the scraper looks for it too."}` : boot.run ? "isn't on file yet. Checking its ZIP code now." : o.lookingUp ? "isn't for sale on any site HouseScout reads. It stays on your list, is checked on every scrape, and you'll hear if it's listed." : 'is saved.');
  return <div className="page wide"><header className="head"><div><h1>Favorites</h1><p>{boot.cloud && !boot.cloud.connected ? 'Kept in this browser. Prices update whenever new listings are published.' : 'Checked on every scrape, even when they fall outside your searches.'}</p></div>{!!data?.length && <div className="acts"><Btn disabled={sel.length < 2} title={sel.length < 2 ? 'Tick two to four homes first' : undefined} onClick={() => go(`/compare?ids=${sel.join(',')}`)}>Compare{sel.length ? ` ${sel.length}` : ''}</Btn><Btn icon="down" onClick={() => void attempt(download('/export', { criteria: EMPTY, favorites: true }, 'housescout-favorites.csv'), 'Spreadsheet saved to your downloads')}>Export</Btn></div>}</header>
    <form className="panel addfav" onSubmit={(e) => { e.preventDefault(); void add(); }}>
      <div className="field grow"><label className="lab" htmlFor="addr">Add a house by address</label><textarea id="addr" className="text" rows={input.includes('\n') ? Math.min(8, input.split('\n').length + 1) : 1} value={input} placeholder="1594 Victoria Ave, Lakewood, OH 44107" onChange={(e) => setInput(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void add(); } }} /><small className="sub">Zillow, Redfin and Realtor.com links work too. Paste several, one per line, to add them together.</small></div>
      <div className="field"><label className="lab" htmlFor="tgt">Alert me at or below</label><Num id="tgt" pre="$" placeholder="Optional" value={target} onChange={setTarget} /></div>
      <Btn kind="main" type="submit" disabled={busy || !input.trim()}>{busy ? 'Looking up…' : 'Add'}</Btn>
    </form>
    <CloudNote />
    {out.length > 0 && <ul className="added" aria-live="polite">{out.map((o) => { const p = data?.find((x) => x.id === o.id); return <li key={o.input} className={o.error ? 'bad' : ''}><b>{p ? full(p) : o.input}</b> {outcome(o, p)}</li>; })}</ul>}
    {error && <Problem msg={error} retry={reload} />}{loading && !data && <Loading what="favorites" />}
    {data && !data.length && <Empty title="No favorites yet"><p>Add an address above, or press the star on any home. Each one gets its own price history, and you'll be told when the price moves.</p></Empty>}
    {!!data?.length && <div className="scroll"><table className="grid favs"><thead><tr><th aria-label="Compare" /><th className="l">Home</th><th>Price now</th><th>When added</th><th>Change</th><th className="l">Price history</th><th>Target</th><th>Score</th><th>Flip profit</th><th>Cash flow</th><th className="l">Last move</th><th aria-label="Remove" /></tr></thead><tbody>
      {data.map((p) => {
        const d = p.price != null && p.favoritePrice != null ? p.price - p.favoritePrice : null, vals = p.history.filter((h) => h.new).map((h) => Number(h.new)), hit = p.targetPrice && p.price && p.price <= p.targetPrice;
        if (p.price && vals.length && vals.at(-1) !== p.price) vals.push(p.price);
        return <tr key={p.id}><td><input type="checkbox" aria-label={`Compare ${full(p)}`} checked={sel.includes(p.id)} onChange={() => toggle(p.id)} /></td>
          <td className="l"><div className="favhome"><Link to={`/home/${p.id}`} tabIndex={-1} aria-hidden="true"><Photo src={p.photo} alt="" /></Link><span className="cell-addr"><Link to={`/home/${p.id}`}>{full(p)}</Link><small>{town(p)}</small><small>{facts(p)}</small>{p.status !== 'active' && <Badge kind={p.status}>{STATUS[p.status]}</Badge>}</span></div></td>
          <td><b>{usd(p.price)}</b></td><td>{usd(p.favoritePrice)}<small>{day(p.favoritedAt)}</small></td><td>{d == null ? '–' : <b className={d < 0 ? 'good' : d > 0 ? 'bad' : 'same'}>{signed(d)}{d !== 0 && <small>{pct((d / p.favoritePrice!) * 100)}</small>}</b>}</td>
          <td className="l"><Spark step values={vals} label={vals.length > 1 ? `${plural(vals.length, 'price')}: ${vals.map((v) => short(v)).join(' to ')}` : 'No price changes yet'} /></td>
          <td className="tight"><Num pre="$" label={`Target price for ${full(p)}`} placeholder="Set" value={p.targetPrice} onChange={(v) => void track(p, { targetPrice: v ?? null })} />{hit && <Badge kind="new">Hit</Badge>}</td>
          <td><Score v={p.metrics?.score} /></td><td className={tone(p.metrics?.flipProfit)}>{short(p.metrics?.flipProfit)}</td><td className={tone(p.metrics?.cashFlow)}>{short(p.metrics?.cashFlow)}</td>
          <td className="l">{p.lastPriceChangeAt ? <>{signed(p.lastPriceDelta)}<small>{ago(p.lastPriceChangeAt)}</small></> : <small>{p.dom != null ? `${num(p.dom)} days listed` : 'None seen'}</small>}</td><td><FavButton p={p} small /></td></tr>;
      })}</tbody></table></div>}
  </div>;
}
