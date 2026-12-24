// One property: what it is, what it is worth, and every way to run the numbers.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { basisPrice, brrrr, flip, hoaOf, holdProjection, maxRentalPrice, rental, type DealInput } from '../../../shared/finance.ts';
import { planTotal } from '../../../shared/rehab.ts';
import type { Assumptions, Comp, Overrides, Property, RehabLine } from '../../../shared/types.ts';
import { ago, api, day, daysUntil, facts, full, go, GRADE, Link, num, pct, plural, priceWord, SALE, short, signed, STAGES, STATUS, town, TYPE, useApi, useApp, useLive, usd } from '../lib.tsx';
import { AssumeGroup, GROUPS } from '../assume.tsx';
import { SpotMap } from '../map.tsx';
import { Badge, Btn, DealBar, FavButton, Icon, Lines, Loading, Modal, Num, Photo, Problem, Score, Seg, StatusBadge, Text, useTrack, Words } from '../ui.tsx';

interface Listing { source: string; name: string; url: string; price: number | null; priceKind: string; status: string; agent: string | null; mlsId: string | null; firstSeen: string; lastSeen: string; active: number }
interface Note { id: number; at: string; kind: string; body: string; amount: number | null }
interface Detail {
  property: Property; listings: Listing[]; comps: Comp[]; rate: { rate: number; asOf: string | null }; notes: Note[]; suggestedPlan: RehabLine[];
  events: { at: string; type: string; old: string | null; new: string | null; source: string | null }[]; searches: { id: number; name: string; color: string }[];
  zip: { value: number | null; rent: number | null; value1y: number | null } | null;
}
type Tab = 'flip' | 'rent' | 'brrrr' | 'hold' | 'rehab' | 'comps';

export default function Home({ id }: { id: number }) {
  const { data, error, reload, set } = useApi<Detail>(`/properties/${id}`);
  useEffect(() => { void api(`/properties/${id}/seen`, {}).catch(() => {}); }, [id]);
  useLive((t, d) => { if (t === 'data' && !['seen', 'track'].includes(d.reason)) reload(); });
  if (error && !data) return <Problem msg={error} retry={reload} />;
  if (!data || data.property.id !== id) return <Loading what="this home" />;
  return <Sheet key={id} d={data} reload={reload} setProp={(property) => set({ ...data, property })} />;
}

function Sheet({ d, reload, setProp }: { d: Detail; reload: () => void; setProp: (p: Property) => void }) {
  const { boot, attempt, toast } = useApp(), track = useTrack(), p = d.property, m = p.metrics;
  const [o, setO] = useState<Overrides>(p.overrides), [plan, setPlan] = useState<RehabLine[] | null>(p.rehabPlan), [tab, setTab] = useState<Tab>('flip'), [fix, setFix] = useState(false), [saved, setSaved] = useState<'idle' | 'saving' | 'saved'>('idle'), [busy, setBusy] = useState(false);
  const touched = useRef(false), base = boot.settings.assumptions;
  const a: Assumptions = useMemo(() => ({ ...base, ...o.assumptions }), [base, o.assumptions]);

  // Edits recalculate at once and are saved a moment later.
  useEffect(() => {
    if (!touched.current) return;
    setSaved('saving');
    const t = setTimeout(() => { api<Property>(`/properties/${p.id}/track`, { overrides: o, rehabPlan: plan }, 'PATCH').then((n) => { touched.current = false; setProp(n); setSaved('saved'); reload(); }, (e) => { setSaved('idle'); toast(e.message, 'bad'); }); }, 700);
    return () => clearTimeout(t);
  }, [JSON.stringify(o), JSON.stringify(plan)]);
  const edit = (x: Partial<Overrides>) => { touched.current = true; setO((c) => { const n: any = { ...c, ...x }; for (const k of Object.keys(n)) if (n[k] === undefined) delete n[k]; return n; }); };
  const editPlan = (x: RehabLine[] | null) => { touched.current = true; setPlan(x); if (o.rehab != null) edit({ rehab: undefined }); };
  const editA = (x: Partial<Assumptions>) => { const n: any = { ...o.assumptions, ...x }; for (const k of Object.keys(n)) if (n[k] === (base as any)[k]) delete n[k]; edit({ assumptions: Object.keys(n).length ? n : undefined }); };

  const rate = d.rate.rate, auto = basisPrice(p.price, p.priceKind, a), rehab = o.rehab ?? (plan ? planTotal(plan, a) : m?.rehab ?? 0);
  const deal: DealInput = { price: o.price ?? auto ?? 0, arv: o.arv ?? m?.arv ?? null, rent: o.rent ?? m?.rent ?? null, rehab, units: o.units ?? p.units, taxesAnnual: o.taxes ?? p.taxesAnnual, hoaMonthly: hoaOf({ ...p, overrides: o }, a).hoa, insuranceAnnual: o.insurance ?? null };
  const f = useMemo(() => flip(deal, a), [JSON.stringify(deal), a]), r = useMemo(() => rental(deal, a, rate), [JSON.stringify(deal), a, rate]);
  const mine = Object.keys(o).filter((k) => k !== 'excludedComps').length > 0 || !!plan, left = daysUntil(p.auctionDate), priced = deal.price > 0;
  const q = encodeURIComponent(`${full(p)}, ${p.city}, ${p.state} ${p.zip}`), at = p.lat != null ? `${p.lat},${p.lng}` : null;

  return <div className="home">
    <div className="home-nav"><button className="back" onClick={() => (history.length > 1 ? history.back() : go('/'))}><Icon n="left" size={16} />Back</button><span className="acts">
      {!boot.cloud && <Btn small icon="refresh" disabled={busy} onClick={async () => { setBusy(true); const x = await attempt(api<{ queued: boolean; gone?: boolean }>(`/properties/${p.id}/refresh`, {})); setBusy(false); if (x) toast(x.queued ? `Checking every listing in ${p.zip}. This page updates when it's done.` : x.gone ? 'That listing page is gone. The next scrape will confirm.' : 'Up to date'); reload(); }}>{busy ? 'Checking…' : 'Check price now'}</Btn>}
      <Btn small icon="print" onClick={() => print()}>Print</Btn><Btn small icon="hide" onClick={() => void track(p, { hidden: !p.hidden }, p.hidden ? 'Back in your results' : 'Hidden from results').then((n) => n && setProp(n))}>{p.hidden ? 'Unhide' : 'Hide'}</Btn></span></div>
    <header className="home-head"><div><h1>{full(p)}</h1><p>{town(p)}{p.county && ` · ${/count|parish/i.test(p.county) ? p.county : `${p.county} County`}`}</p></div>
      <div className="acts"><label className="stage">Stage <select value={p.stage ?? ''} onChange={(e) => void track(p, { stage: e.target.value || null }, e.target.value ? `Moved to ${STAGES.find(([k]) => k === e.target.value)![1]}` : 'Taken off the pipeline').then((n) => n && setProp(n))}><option value="">Not in pipeline</option>{STAGES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label><FavButton p={p} /></div></header>

    <div className="home-top"><Gallery photos={p.photos} name={full(p)} />
      <section className="panel summary"><div className="card-price"><strong>{p.price ? usd(p.price) : 'No price yet'}</strong>{priceWord(p.priceKind) && <em>{priceWord(p.priceKind)}</em>}<Score v={m?.score} big /></div>
        <p className="badges"><Badge kind={p.status}>{STATUS[p.status]}</Badge>{p.saleType !== 'standard' && <Badge kind="sale">{SALE[p.saleType]}</Badge>}{p.grade && <Badge kind={`g-${p.grade}`}>{GRADE[p.grade]}</Badge>}{p.priceCutPct >= 1 && <Badge kind="cut">Cut {pct(p.priceCutPct, 0)} from {short(p.origPrice)}</Badge>}{left != null && left >= 0 && <Badge kind="cut">Auction {day(p.auctionDate)}</Badge>}</p>
        <p className="card-facts">{facts(p)} · {TYPE[p.type]}{p.yearBuilt && ` · built ${p.yearBuilt}`}</p>
        {f && priced ? <DealBar big price={deal.price} rehab={deal.rehab} arv={deal.arv} profit={f.profit} mao={f.mao} /> : <p className="note">{!priced ? 'Enter a price below to run the numbers.' : 'No resale value could be worked out. Enter one below.'}</p>}
        {m && <ul className="parts">{m.scoreParts.map((s) => <li key={s.label}><span>{s.label}<small>{s.note}</small></span><b>{s.points > 0 ? '+' : s.points < 0 ? '−' : ''}{Math.abs(Math.round(s.points))}</b></li>)}</ul>}
      </section></div>

    <section className="panel dealsheet"><header><h2>Run the numbers</h2><span className="sub" aria-live="polite">{saved === 'saving' ? 'Saving…' : mine ? 'Using your numbers' : 'Using estimates'}</span>{mine && <Btn small kind="ghost" onClick={() => { touched.current = true; setO(o.excludedComps ? { excludedComps: o.excludedComps } : {}); setPlan(null); }}>Back to estimates</Btn>}</header>
      <div className="inputs">
        <In label="Purchase price" v={o.price ?? auto} on={(v) => edit({ price: v })} mine={o.price != null} note={p.priceKind.endsWith('bid') && o.price == null ? `${short(p.price)} bid, marked up ${a.auctionBidUpPct}% plus a ${a.buyersPremiumPct}% premium` : p.price ? `Asking ${usd(p.price)}` : 'Your price'} />
        <In label="Resale value (ARV)" v={o.arv ?? m?.arv} on={(v) => edit({ arv: v })} mine={o.arv != null} note={m ? `${m.arvMethod}${m.arvConfidence !== 'none' && o.arv == null ? `. ${m.arvConfidence[0].toUpperCase() + m.arvConfidence.slice(1)} confidence, ${short(m.arvLow)} to ${short(m.arvHigh)}` : ''}` : ''} />
        <In label="Rehab" v={rehab} on={(v) => edit({ rehab: v })} mine={o.rehab != null || !!plan} note={o.rehab != null ? 'Your number' : plan ? 'Your itemised plan' : m?.rehabMethod ?? ''} />
        <In label="Rent a month" v={o.rent ?? m?.rent} on={(v) => edit({ rent: v })} mine={o.rent != null} note={`${m?.rentMethod ?? ''}${p.statedRent && o.rent == null ? `. The listing says ${usd(p.statedRent)}` : ''}`} />
        <In label="Taxes a year" v={o.taxes ?? p.taxesAnnual} on={(v) => edit({ taxes: v })} mine={o.taxes != null} note={p.taxesAnnual ? 'From the listing. May reset after a sale.' : `Unknown, using ${a.taxPctFallback}% of price`} />
        <In label="Insurance a year" v={o.insurance} on={(v) => edit({ insurance: v })} mine={o.insurance != null} note="Blank uses your percentages" />
        <In label="HOA a month" v={hoaOf({ ...p, overrides: o }, a).hoa} on={(v) => edit({ hoa: v })} mine={o.hoa != null} note={p.hoaMonthly ? 'From the listing' : hoaOf(p, a).assumed ? 'Not listed, so this is a guess' : 'None listed'} />
      </div>
      <Seg label="Calculator" options={[['flip', 'Flip'], ['rent', 'Rent'], ['brrrr', 'BRRRR'], ['hold', 'Long hold'], ['rehab', 'Rehab plan'], ['comps', `Comps (${d.comps.length})`]]} value={tab} onChange={setTab} />
      <div className={`tabpanel${tab === 'flip' ? '' : ' off'} prints`}><FlipView d={deal} a={a} /></div>
      <div className={`tabpanel${tab === 'rent' ? '' : ' off'} prints`}><RentView d={deal} a={a} rate={rate} r={r} /></div>
      {tab === 'brrrr' && <div className="tabpanel"><BrrrrView d={deal} a={a} rate={rate} /></div>}
      {tab === 'hold' && <div className="tabpanel"><HoldView d={deal} a={a} rate={rate} /></div>}
      {tab === 'rehab' && <div className="tabpanel"><RehabView plan={plan} suggested={d.suggestedPlan} set={editPlan} a={a} current={m?.rehabMethod ?? ''} /></div>}
      {tab === 'comps' && <div className="tabpanel"><CompsView d={d} o={o} edit={edit} reload={reload} /></div>}
      <details className="part"><summary><span>Change the assumptions for this house</span>{o.assumptions && <b>{Object.keys(o.assumptions).length}</b>}</summary><div className="part-in">{o.assumptions && <Btn small onClick={() => edit({ assumptions: undefined })}>Use my defaults</Btn>}<div className="assumes">{GROUPS.map((g) => <AssumeGroup key={g.id} g={g} a={a} base={base} set={editA} />)}</div></div></details>
    </section>

    <div className="cols"><div>
      <section className="panel"><h2>What the listing says</h2>{p.description ? <Remarks text={p.description} /> : p.remarks ? <p className="sub">{p.signals.some((s) => s.hit) ? 'What stood out in the remarks. The full text is on the listing page.' : 'Nothing in the remarks stood out. The full text is on the listing page.'}</p> : boot.cloud ? <p className="sub">The remarks haven't been read yet. The scraper opens the most promising listings first.</p> : <p className="sub">No description yet. It's read when the listing page is opened during a scrape, or press Check price now.</p>}
        {p.signals.length > 0 && <ul className="signals">{p.signals.map((s) => <li key={s.key}><Badge kind={`sig-${s.group}`}>{s.label}</Badge>{s.hit && <q>{s.hit}</q>}</li>)}</ul>}</section>
      <Notes d={d} reload={reload} />
      <History d={d} />
    </div><div>
      <section className="panel"><header><h2>Facts</h2><Btn small kind="ghost" onClick={() => setFix(true)}>Correct them</Btn></header><Facts p={p} /></section>
      <section className="panel"><h2>Where it is</h2>{p.lat != null && p.lng != null ? <SpotMap lat={p.lat} lng={p.lng} others={d.comps.filter((c) => c.lat != null && !c.excluded).slice(0, 20).map((c) => ({ lat: c.lat!, lng: c.lng!, label: `${c.address}: ${usd(c.price)}` }))} /> : <p className="sub">No map position for this address.</p>}<Flood p={p} /></section>
      <section className="panel"><h2>Look it up</h2><ul className="links">
        {d.listings.filter((l) => l.url).map((l) => <li key={l.source + l.url}><a href={l.url} target="_blank" rel="noreferrer">{l.name}<Icon n="out" size={14} /></a><small>{l.active ? `${usd(l.price)}, checked ${ago(l.lastSeen)}` : `gone since ${day(l.lastSeen)}`}{l.agent && ` · ${l.agent}`}</small></li>)}
        <li><a href={`https://www.zillow.com/homes/${q}_rb/`} target="_blank" rel="noreferrer">Zillow<Icon n="out" size={14} /></a><small>Past sales and tax history</small></li>
        <li><a href={`https://www.google.com/search?q=${q}+sold`} target="_blank" rel="noreferrer">Google<Icon n="out" size={14} /></a><small>Redfin, Realtor.com and others</small></li>
        <li><a href={`https://www.google.com/search?q=${encodeURIComponent(`${p.county ?? p.city} ${p.state} county auditor property search ${p.parcel ?? ''}`)}`} target="_blank" rel="noreferrer">County records<Icon n="out" size={14} /></a><small>{p.parcel ? `Parcel ${p.parcel}` : 'Owner, liens, last sale'}</small></li>
        {at && <li><a href={`https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${at}`} target="_blank" rel="noreferrer">Street View<Icon n="out" size={14} /></a><small>See the block</small></li>}
      </ul></section>
      <section className="panel"><h2>Tags</h2><Words label="Your own labels" value={p.tags} placeholder="needs partner, call Tuesday" onChange={(tags) => void track(p, { tags: tags ?? [] }).then((n) => n && setProp(n))} />{d.searches.length > 0 && <p className="sub">Matches {d.searches.map((s, i) => <span key={s.id}>{i > 0 && ', '}<Link to={`/?search=${s.id}`}>{s.name}</Link></span>)}.</p>}</section>
    </div></div>
    {fix && <FixFacts p={p} onClose={() => setFix(false)} onDone={(n) => { setProp(n); setFix(false); reload(); }} />}
  </div>;
}

const In = ({ label, v, on, mine, note }: { label: string; v: number | null | undefined; on: (v: number | undefined) => void; mine: boolean; note: string }) => <div className={`in${mine ? ' mine' : ''}`}><span className="lab">{label}{mine && <button type="button" onClick={() => on(undefined)}>Undo</button>}</span><Num pre="$" label={label} value={v} onChange={on} placeholder="Unknown" /><small>{note}</small></div>;
const Row = ({ l, v, k, note }: { l: ReactNode; v: ReactNode; k?: string; note?: string }) => <tr className={k}><th scope="row">{l}{note && <small>{note}</small>}</th><td>{v}</td></tr>;
const Tile = ({ l, v, s, bad }: { l: string; v: string; s?: string; bad?: boolean }) => <div className="tile"><span>{l}</span><b className={bad ? 'bad' : ''}>{v}</b>{s && <small>{s}</small>}</div>;
const need = (what: string) => <p className="note">Enter {what} above to see this.</p>;

/** Outcomes for a grid of what-ifs. Color shows sign; the number is always printed. */
function Grid({ title, rows, cols, cell, corner, good }: { title: string; rows: [string, number][]; cols: [string, number][]; cell: (r: number, c: number) => number | null; corner: string; good: number }) {
  return <div className="sens"><h3>{title}</h3><div className="scroll"><table><thead><tr><th>{corner}</th>{cols.map(([l]) => <th key={l}>{l}</th>)}</tr></thead><tbody>{rows.map(([l, r]) => <tr key={l}><th>{l}</th>{cols.map(([cl, c]) => { const v = cell(r, c); return <td key={cl} className={`${v == null ? '' : v < 0 ? 'neg' : v >= good ? 'pos' : 'mid'}${r === 0 && c === 0 ? ' here' : ''}`}>{short(v)}</td>; })}</tr>)}</tbody></table></div></div>;
}
const step = (list: number[], unit = '%'): [string, number][] => list.map((n) => [n === 0 ? 'As is' : `${n > 0 ? '+' : '−'}${Math.abs(n)}${unit}`, n]);

function FlipView({ d, a }: { d: DealInput; a: Assumptions }) {
  const f = d.price > 0 ? flip(d, a) : null;
  if (!f) return need(d.price > 0 ? 'a resale value' : 'a purchase price');
  const target = Math.max(a.minProfit, (f.arv * a.minProfitPctArv) / 100);
  return <><div className="tiles"><Tile l="Profit" v={usd(f.profit)} bad={f.profit < 0} s={`${pct(f.marginPct)} of resale value`} /><Tile l="Return on cash" v={pct(f.roi, 0)} bad={f.profit < 0} s={`${pct(f.annualRoi, 0)} a year`} /><Tile l="Cash needed" v={usd(f.cashIn)} s={a.flipFinancing === 'cash' ? 'No loan' : `Plus a ${short(f.loan)} loan`} /><Tile l="Max offer" v={usd(f.mao)} s={`Leaves ${short(target)} profit`} bad={d.price > f.mao} /><Tile l={`${a.maoRulePct}% rule`} v={usd(f.mao70)} s="Resale share, less rehab" /><Tile l="Break-even sale" v={usd(f.breakEvenArv)} s={`${pct((f.breakEvenArv / f.arv - 1) * 100)} from resale value`} /></div>
    <div className="two calc"><table className="ledger"><caption>Costs over {num(f.holdMonths, 1)} months</caption><tbody>
      <Row l="Purchase price" v={usd(f.price)} /><Row l="Closing and inspection" v={usd(f.buyClosing)} /><Row l="Rehab" v={usd(f.rehab)} /><Row l="Contingency" v={usd(f.contingency)} />{a.flipFinancing !== 'cash' && <><Row l="Loan points" v={usd(f.points)} /><Row l="Loan interest" v={usd(f.interest)} /></>}
      <Row l="Taxes, insurance, utilities" v={usd(f.taxes + f.insurance + f.utilities + f.hoa)} /><Row l="Agent, closing and staging" v={usd(f.selling)} /><Row k="sum" l="Total cost" v={usd(f.totalCost)} /><Row l="Sells for" v={usd(f.arv)} /><Row k="sum" l="Profit" v={<b className={f.profit < 0 ? 'bad' : 'good'}>{usd(f.profit)}</b>} /></tbody></table>
      <Grid title="Profit if the sale price or rehab moves" corner="Sale price" rows={step([10, 5, 0, -5, -10])} cols={step([-10, 0, 10, 25, 50]).map(([l, n]) => [n === 0 ? 'Rehab as is' : l, n])} good={target} cell={(r, c) => flip({ ...d, arv: d.arv! * (1 + r / 100), rehab: d.rehab * (1 + c / 100) }, a)?.profit ?? null} /></div></>;
}

function RentView({ d, a, rate, r }: { d: DealInput; a: Assumptions; rate: number; r: ReturnType<typeof rental> }) {
  if (!r) return need(d.price > 0 ? 'a monthly rent' : 'a purchase price');
  const mo = (n: number) => usd(n / 12), max = [8, 10, 12].map((t) => [t, maxRentalPrice(d, a, rate, t)] as const);
  return <><div className="tiles"><Tile l="Cash flow" v={`${usd(r.cashFlowMonthly)}/mo`} bad={r.cashFlowMonthly < 0} s={`${usd(r.cashFlowMonthly * 12)} a year`} /><Tile l="Cap rate" v={pct(r.capRate, 2)} s="On full cost" /><Tile l="Cash-on-cash" v={pct(r.coc)} bad={(r.coc ?? 0) < 0} s={`${usd(r.cashIn)} in`} /><Tile l="Debt coverage" v={num(r.dscr, 2)} bad={(r.dscr ?? 9) < 1} s="Lenders like 1.20 or more" /><Tile l="Rent to cost" v={pct(r.rentToPrice, 2)} s="1% rule" /><Tile l="Break-even occupancy" v={pct(r.breakEvenOccupancy, 0)} bad={r.breakEvenOccupancy > 100} s={`Expenses run ${pct(r.expenseRatio, 0)}`} /></div>
    <div className="two calc"><table className="ledger"><caption>A typical month</caption><tbody>
      <Row l="Rent and other income" v={mo(r.grossRent)} /><Row l="Vacancy" v={mo(-r.vacancy)} /><Row l="Taxes" v={mo(-r.taxes)} /><Row l="Insurance" v={mo(-r.insurance)} /><Row l="Management" v={mo(-r.mgmt)} /><Row l="Maintenance" v={mo(-r.maintenance)} /><Row l="Big repairs set aside" v={mo(-r.capex)} />{r.hoa > 0 && <Row l="HOA" v={mo(-r.hoa)} />}{r.utilities > 0 && <Row l="Utilities" v={mo(-r.utilities)} />}
      <Row k="sum" l="Net operating income" v={mo(r.noi)} /><Row l="Loan payment" note={`${usd(r.loan)} at ${pct(r.rate, 2)}`} v={mo(-r.debtService)} /><Row k="sum" l="Cash flow" v={<b className={r.cashFlowMonthly < 0 ? 'bad' : 'good'}>{usd(r.cashFlowMonthly)}</b>} /></tbody></table>
      <div><Grid title="Monthly cash flow if rent or the loan rate moves" corner="Rent" rows={step([10, 5, 0, -5, -10])} cols={step([-1, -0.5, 0, 0.5, 1], ' pt').map(([l, n]) => [n === 0 ? pct(r.rate, 2) : l, n])} good={200} cell={(x, c) => rental({ ...d, rent: d.rent! * (1 + x / 100) }, { ...a, mortgageRate: r.rate + c }, rate)?.cashFlowMonthly ?? null} />
        <table className="ledger"><caption>Most to pay for a cash-on-cash return of</caption><tbody>{max.map(([t, v]) => <Row key={t} l={`${t}%`} v={v ? usd(v) : 'Not at any price'} />)}</tbody></table></div></div></>;
}

function BrrrrView({ d, a, rate }: { d: DealInput; a: Assumptions; rate: number }) {
  const b = brrrr(d, a, rate);
  if (!b) return need('a price, resale value and rent');
  return <><div className="tiles"><Tile l="Cash left in" v={b.infinite ? '$0' : usd(b.cashLeft)} s={b.infinite ? `${usd(-b.cashLeft)} back in your pocket` : 'After the refinance'} /><Tile l="Cash flow" v={`${usd(b.cashFlowMonthly)}/mo`} bad={b.cashFlowMonthly < 0} s="After the refinance" /><Tile l="Cash-on-cash" v={b.infinite ? (b.cashFlowMonthly > 0 ? 'No cash left in' : '–') : pct(b.coc)} bad={(b.coc ?? 0) < 0} /><Tile l="Debt coverage" v={num(b.dscr, 2)} bad={(b.dscr ?? 9) < 1} /><Tile l="Equity kept" v={usd(b.equity)} s={`${pct(100 - a.refiLtvPct, 0)} of resale value`} /></div>
    <table className="ledger narrow"><caption>Buy, rehab, rent, refinance</caption><tbody><Row l="Purchase price" v={usd(d.price)} /><Row l="Rehab with contingency" v={usd(d.rehab * (1 + a.contingencyPct / 100))} /><Row l={`Carrying costs, ${num(a.refiMonths)} months`} v={usd(b.carry)} /><Row k="sum" l="All in" note="with closing costs" v={usd(b.allIn)} /><Row l="New loan" note={`${pct(a.refiLtvPct, 0)} of ${usd(d.arv)} at ${pct(b.rate, 2)}`} v={usd(b.refiLoan)} /><Row l="Refinance costs" v={usd(-b.refiCosts)} /><Row k="sum" l={b.cashLeft > 0 ? 'Cash left in the deal' : 'Cash out beyond your cost'} v={usd(Math.abs(b.cashLeft))} /></tbody></table></>;
}

function HoldView({ d, a, rate }: { d: DealInput; a: Assumptions; rate: number }) {
  const h = holdProjection(d, a, rate);
  if (!h) return need('a price and rent');
  const last = h.years.at(-1)!;
  return <><div className="tiles"><Tile l="Annual return (IRR)" v={pct(h.irr)} bad={(h.irr ?? 0) < 0} s={`Sold after ${plural(h.years.length, 'year')}`} /><Tile l="Money multiple" v={`${num(h.multiple, 2)}×`} bad={h.multiple < 1} /><Tile l="Total profit" v={usd(h.profit)} bad={h.profit < 0} /><Tile l="Equity at the end" v={usd(last.equity)} /></div>
    <h3>Value against what you still owe</h3><Lines label="Home value and loan balance by year" x={h.years.map((y) => `Year ${y.year}`)} series={[{ name: 'Home value', color: 'var(--s1)', values: h.years.map((y) => y.value) }, { name: 'Loan balance', color: 'var(--s2)', values: h.years.map((y) => y.balance) }]} />
    <div className="scroll"><table className="grid"><thead><tr><th className="l">Year</th><th>Value</th><th>Loan</th><th>Equity</th><th>Net income</th><th>Cash flow</th><th>Cash flow to date</th></tr></thead><tbody>{h.years.map((y) => <tr key={y.year}><td className="l">{y.year}</td><td>{usd(y.value)}</td><td>{usd(y.balance)}</td><td>{usd(y.equity)}</td><td>{usd(y.noi)}</td><td className={y.cashFlow < 0 ? 'bad' : ''}>{usd(y.cashFlow)}</td><td className={y.cumulative < 0 ? 'bad' : ''}>{usd(y.cumulative)}</td></tr>)}</tbody></table></div></>;
}

function RehabView({ plan, suggested, set, a, current }: { plan: RehabLine[] | null; suggested: RehabLine[]; set: (p: RehabLine[] | null) => void; a: Assumptions; current: string }) {
  const lines = plan ?? suggested, [name, setName] = useState(''), [cost, setCost] = useState<number>();
  const up = (key: string, x: Partial<RehabLine>) => set(lines.map((l) => (l.key === key ? { ...l, ...x } : l)));
  const groups = [...new Set(lines.map((l) => l.group))], total = planTotal(lines, a);
  return <><div className="rehab-top"><p>{plan ? <>This plan sets the rehab figure: <b>{usd(total)}</b>{a.selfPerformDiscountPct > 0 && ` after ${a.selfPerformDiscountPct}% off for your own crew`}.</> : <>Now using a quick estimate ({current.charAt(0).toLowerCase() + current.slice(1)}). The itemised version below, picked from the listing's condition, comes to <b>{usd(total)}</b>.</>}</p>{plan ? <Btn small onClick={() => set(null)}>Go back to the quick estimate</Btn> : <Btn small kind="main" onClick={() => set(suggested)}>Use this plan</Btn>}</div>
    {groups.map((g) => <table key={g} className="ledger rehab"><caption>{g}<span>{usd(lines.filter((l) => l.group === g && l.on).reduce((s, l) => s + l.qty * l.unitCost, 0))}</span></caption><tbody>{lines.filter((l) => l.group === g).map((l) => <tr key={l.key} className={l.on ? '' : 'off'}><th scope="row"><label><input type="checkbox" checked={l.on} onChange={(e) => up(l.key, { on: e.target.checked })} />{l.label}</label></th>
      <td><Num label={`${l.label}, quantity`} value={l.qty} onChange={(v) => up(l.key, { qty: v ?? 0, on: true })} /><small>{l.unit}</small></td><td><Num pre="$" label={`${l.label}, cost each`} value={l.unitCost} onChange={(v) => up(l.key, { unitCost: v ?? 0, on: true })} /></td><td><b>{l.on ? usd(l.qty * l.unitCost) : '–'}</b></td></tr>)}</tbody></table>)}
    <form className="addline" onSubmit={(e) => { e.preventDefault(); if (!name.trim() || !cost) return; set([...lines, { key: `x${Date.now()}`, label: name.trim(), group: 'Added by you', unit: 'job', qty: 1, unitCost: cost, on: true }]); setName(''); setCost(undefined); }}><input className="text" aria-label="Item" placeholder="Something else, such as a retaining wall" value={name} onChange={(e) => setName(e.target.value)} /><Num pre="$" label="Cost" placeholder="Cost" value={cost} onChange={setCost} /><Btn type="submit" disabled={!name.trim() || !cost}>Add line</Btn></form>
    <p className="sub">Prices come from your cost book in <Link to="/settings#rehab">Settings</Link>.</p></>;
}

function CompsView({ d, o, edit, reload }: { d: Detail; o: Overrides; edit: (x: Partial<Overrides>) => void; reload: () => void }) {
  const { boot, attempt } = useApp(), p = d.property, ex = new Set(o.excludedComps ?? []), [add, setAdd] = useState(false), [all, setAll] = useState(false), [busy, setBusy] = useState(false), keyed = !!boot.settings.rentcastKey;
  const flipOne = (k: string) => { const n = new Set(ex); if (n.has(k)) n.delete(k); else n.add(k); edit({ excludedComps: n.size ? [...n] : undefined }); };
  const rc = async (what: 'sold' | 'rent') => { setBusy(true); await attempt(api<{ added?: number; rent?: number }>(`/properties/${p.id}/rentcast`, { what }).then((r) => { reload(); return r; }), what === 'sold' ? 'Sold prices added' : 'Rent updated'); setBusy(false); };
  const sold = d.comps.filter((c) => c.kind === 'sold').length;
  return <><div className="rehab-top"><p>{d.comps.length ? <>{plural(d.comps.length, 'similar home')} nearby, {sold ? `${sold} with a real sold price` : 'none with a recorded sold price yet'}. Untick any that don't compare. Renovated homes count most.</> : 'No similar homes on file nearby. Widen the comp distance in the assumptions below, or add sales you know about.'}</p><span className="acts">{keyed && <><Btn small disabled={busy} onClick={() => void rc('sold')}>Get sold prices</Btn><Btn small disabled={busy} onClick={() => void rc('rent')}>Get rent estimate</Btn></>}<Btn small icon="plus" onClick={() => setAdd(true)}>Add a sale</Btn></span></div>
    {!sold && !keyed && <p className="note">Resale values lean on asking prices of finished homes nearby, trimmed to what homes usually sell for. For recorded sales, add ones you know, {boot.cloud ? 'from county records or your agent' : <>or connect RentCast in <Link to="/settings#data">Settings</Link></>}.</p>}
    {d.comps.length > 0 && <div className="scroll"><table className="grid comps"><thead><tr><th>Use</th><th className="l">Home</th><th>Price</th><th>$/sq ft</th><th>Sq ft</th><th>Bd / ba</th><th>Built</th><th>Miles</th><th className="l">Condition</th><th className="l">Kind</th><th>Weight</th><th /></tr></thead><tbody>{d.comps.slice(0, all ? 40 : 12).map((c) => <tr key={c.key} className={ex.has(c.key) ? 'off' : ''}><td><input type="checkbox" aria-label={`Use ${c.address}`} checked={!ex.has(c.key)} onChange={() => flipOne(c.key)} /></td><td className="l">{c.id ? <Link to={`/home/${c.id}`}>{c.address}</Link> : c.address}</td><td><b>{usd(c.price)}</b></td><td>{c.ppsf ? `$${num(c.ppsf)}` : '–'}</td><td>{num(c.sqft)}</td><td>{num(c.beds)} / {num(c.baths, 1)}</td><td>{c.yearBuilt ?? '–'}</td><td>{num(c.distance, 2)}</td><td className="l">{c.grade ? GRADE[c.grade] : '–'}</td><td className="l">{c.kind === 'sold' ? `Sold ${day(c.date)}` : c.kind === 'pending' ? 'Pending' : 'Asking'}</td><td>{pct(Math.min(1, c.weight) * 100, 0)}</td><td>{c.source === 'manual' && c.key.startsWith('s') && <Btn small kind="ghost" icon="trash" label={`Delete ${c.address}`} onClick={async () => { await attempt(api(`/comps/${c.key.slice(1)}`, undefined, 'DELETE'), 'Sale removed'); reload(); }} />}</td></tr>)}</tbody></table></div>}
    {d.comps.length > 12 && !all && <Btn small onClick={() => setAll(true)}>Show all {d.comps.length}</Btn>}
    {add && <AddComp id={p.id} onClose={() => setAdd(false)} onDone={() => { setAdd(false); reload(); }} />}</>;
}
function AddComp({ id, onClose, onDone }: { id: number; onClose: () => void; onDone: () => void }) {
  const { attempt } = useApp(), [c, setC] = useState<{ address: string; price?: number; sqft?: number; beds?: number; baths?: number; soldDate: string }>({ address: '', soldDate: new Date().toISOString().slice(0, 10) });
  return <Modal title="Add a sale you know about" onClose={onClose} foot={<><Btn onClick={onClose}>Cancel</Btn><Btn kind="main" disabled={!c.address.trim() || !c.price} onClick={async () => { if (await attempt(api(`/properties/${id}/comps`, c), 'Sale added')) onDone(); }}>Add sale</Btn></>}>
    <Text label="Address" value={c.address} onChange={(address) => setC({ ...c, address })} placeholder="1587 Newman Ave" /><div className="two"><div className="field"><span className="lab">Sold for</span><Num pre="$" label="Sold for" value={c.price} onChange={(price) => setC({ ...c, price })} /></div><Text label="Date sold" type="date" value={c.soldDate} onChange={(soldDate) => setC({ ...c, soldDate })} /></div>
    <div className="three"><div className="field"><span className="lab">Sq ft</span><Num label="Square feet" value={c.sqft} onChange={(sqft) => setC({ ...c, sqft })} /></div><div className="field"><span className="lab">Beds</span><Num label="Beds" value={c.beds} onChange={(beds) => setC({ ...c, beds })} /></div><div className="field"><span className="lab">Baths</span><Num label="Baths" value={c.baths} onChange={(baths) => setC({ ...c, baths })} /></div></div></Modal>;
}

function Gallery({ photos, name }: { photos: string[]; name: string }) {
  const [i, setI] = useState(0), [big, setBig] = useState(false), n = photos.length, mv = (d: number) => setI((x) => (x + d + n) % n);
  useEffect(() => { if (!big) return; const k = (e: KeyboardEvent) => { if (e.key === 'ArrowRight') mv(1); if (e.key === 'ArrowLeft') mv(-1); }; addEventListener('keydown', k); return () => removeEventListener('keydown', k); }, [big, n]);
  return <div className="gallery"><button type="button" className="shot" disabled={!n} aria-label="Enlarge photo" onClick={() => setBig(true)}><Photo src={photos[i] ?? null} alt={`${name}, photo ${i + 1}`} /></button>
    {n > 1 && <><Btn className="prev" icon="left" label="Previous photo" onClick={() => mv(-1)} /><Btn className="next" icon="right" label="Next photo" onClick={() => mv(1)} /><span className="count">{i + 1} of {n}</span></>}
    {big && <Modal wide title={`${name}, photo ${i + 1} of ${n}`} onClose={() => setBig(false)}><div className="lightbox"><Photo src={photos[i]} alt={`${name}, photo ${i + 1}`} />{n > 1 && <><Btn className="prev" icon="left" label="Previous photo" onClick={() => mv(-1)} /><Btn className="next" icon="right" label="Next photo" onClick={() => mv(1)} /></>}</div></Modal>}</div>;
}
function Remarks({ text }: { text: string }) {
  const [more, setMore] = useState(false), long = text.length > 700;
  return <><p className="remarks">{long && !more ? text.slice(0, 640).replace(/\s\S*$/, '') + '…' : text}</p>{long && <Btn small kind="ghost" onClick={() => setMore(!more)}>{more ? 'Show less' : 'Read it all'}</Btn>}</>;
}
function Facts({ p }: { p: Property }) {
  const rows: [string, ReactNode][] = [['Type', TYPE[p.type] + (p.units > 1 ? `, ${p.units} units` : '')], ['Beds and baths', p.beds != null || p.baths != null ? `${num(p.beds)} and ${num(p.baths, 1)}` : null], ['Size', p.sqft && `${num(p.sqft)} sq ft${p.price ? ` at ${usd(p.price / p.sqft)}/sq ft` : ''}`], ['Lot', p.lotAcres && (p.lotAcres < 1 ? `${num(p.lotAcres * 43560)} sq ft` : `${num(p.lotAcres, 2)} acres`)], ['Year built', p.yearBuilt], ['Stories', p.stories], ['Garage', p.garage && plural(p.garage, 'space')], ['Basement', p.basement], ['Taxes', p.taxesAnnual && `${usd(p.taxesAnnual)} a year`], ['HOA', p.hoaMonthly && `${usd(p.hoaMonthly)} a month`], ['Parcel', p.parcel], ['Occupancy', p.occupancy && p.occupancy[0].toUpperCase() + p.occupancy.slice(1)], ['Listed', p.listDate && `${day(p.listDate)}${p.dom != null ? `, ${plural(p.dom, 'day')} ago` : ''}`], ['Auction', p.auctionDate && day(p.auctionDate)], ...Object.entries(p.features)];
  return <dl className="facts">{rows.filter(([, v]) => v != null && v !== '' && v !== 0).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>;
}
function Flood({ p }: { p: Property }) {
  const { data, error } = useApi<{ zone: string; subtype: string; high: boolean } | null>(p.lat != null ? `/properties/${p.id}/flood` : null);
  if (p.lat == null) return null;
  return <p className={`flood${data?.high ? ' bad' : ''}`}><Icon n="pin" size={16} />{error ? "FEMA's flood map didn't answer. Try again later." : !data ? 'Checking the FEMA flood map…' : data.zone === 'Unmapped' ? 'FEMA has no flood map for this spot.' : data.high ? `FEMA flood zone ${data.zone}. A lender will require flood insurance.` : `FEMA zone ${data.zone}, outside the high-risk flood area.`}</p>;
}

const KINDS: [string, string][] = [['note', 'Note'], ['call', 'Call'], ['visit', 'Visit'], ['offer', 'Offer']];
function Notes({ d, reload }: { d: Detail; reload: () => void }) {
  const { attempt } = useApp(), [body, setBody] = useState(''), [kind, setKind] = useState('note'), [amount, setAmount] = useState<number>();
  const add = async () => { if (await attempt(api(`/properties/${d.property.id}/notes`, { body, kind, amount: kind === 'offer' ? amount : null }))) { setBody(''); setAmount(undefined); reload(); } };
  return <section className="panel"><h2>Notes and offers</h2><form className="noteform" onSubmit={(e) => { e.preventDefault(); void add(); }}><Seg label="Kind" options={KINDS} value={kind} onChange={setKind} />{kind === 'offer' && <Num pre="$" label="Offer amount" placeholder="Offer amount" value={amount} onChange={setAmount} />}<textarea className="text" rows={2} aria-label="Note" placeholder={kind === 'offer' ? 'Terms, deadline, who you sent it to' : kind === 'visit' ? 'What you saw' : 'Write a note'} value={body} onChange={(e) => setBody(e.target.value)} /><Btn type="submit" disabled={!body.trim() && !amount}>Add</Btn></form>
    <ul className="notes">{d.notes.map((n) => <li key={n.id}><span><b>{KINDS.find(([k]) => k === n.kind)?.[1] ?? 'Note'}{n.amount ? `: ${usd(n.amount)}` : ''}</b><time>{day(n.at)}</time><Btn small kind="ghost" icon="x" label="Delete note" onClick={async () => { await attempt(api(`/notes/${n.id}`, undefined, 'DELETE'), 'Deleted'); reload(); }} /></span>{n.body && <p>{n.body}</p>}</li>)}</ul></section>;
}
function History({ d }: { d: Detail }) {
  const pts = d.events.filter((e) => (e.type === 'price' || e.type === 'listed') && e.new), name = (s: string | null) => d.listings.find((l) => l.source === s)?.name ?? '';
  const x = pts.map((e) => day(e.at)), v = pts.map((e) => Number(e.new));
  if (v.length > 1) { x.push('Now'); v.push(d.property.price ?? v.at(-1)!); }
  return <section className="panel"><h2>Price history</h2>{v.length > 1 && <Lines step height={170} label="Asking price over time" x={x} series={[{ name: 'Price', color: 'var(--s1)', values: v }]} />}
    <ul className="events">{[...d.events].reverse().map((e, i) => <li key={i}><time>{day(e.at)}</time><span>{e.type === 'listed' ? <>Listed{e.new ? ` at ${usd(Number(e.new))}` : ''}</> : e.type === 'price' ? <>{usd(Number(e.old))} to {usd(Number(e.new))} <b className={Number(e.new) < Number(e.old) ? 'good' : 'bad'}>{signed(Number(e.new) - Number(e.old))}</b></> : <>{STATUS[e.old as keyof typeof STATUS] ?? e.old} to {(STATUS[e.new as keyof typeof STATUS] ?? e.new ?? '').toLowerCase()}</>}<small>{name(e.source)}</small></span></li>)}</ul>
    <p className="sub">HouseScout first saw this home {day(d.property.firstSeen)}. Earlier price changes aren't recorded.</p></section>;
}
function FixFacts({ p, onClose, onDone }: { p: Property; onClose: () => void; onDone: (p: Property) => void }) {
  const { attempt } = useApp(), [f, setF] = useState<Record<string, any>>({}), v = (k: keyof Property) => (k in f ? f[k] : p[k]) as number | null, n = (k: keyof Property, label: string, pre?: string) => <div className="field"><span className="lab">{label}</span><Num pre={pre} label={label} value={v(k)} onChange={(x) => setF({ ...f, [k]: x ?? null })} /></div>;
  return <Modal title="Correct the facts" onClose={onClose} foot={<><Btn onClick={onClose}>Cancel</Btn><Btn kind="main" disabled={!Object.keys(f).length} onClick={async () => { const r = await attempt(api<Property>(`/properties/${p.id}/facts`, f, 'PATCH'), 'Facts updated'); if (r) onDone(r); }}>Save</Btn></>}>
    <div className="field"><label className="lab" htmlFor="ft">Type</label><select id="ft" value={f.type ?? p.type} onChange={(e) => setF({ ...f, type: e.target.value })}>{Object.entries(TYPE).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></div>
    <div className="three">{n('beds', 'Beds')}{n('baths', 'Baths')}{n('sqft', 'Sq ft')}{n('units', 'Units')}{n('yearBuilt', 'Year built')}{n('lotAcres', 'Lot, acres')}{n('taxesAnnual', 'Taxes a year', '$')}{n('hoaMonthly', 'HOA a month', '$')}{n('price', 'Price', '$')}</div>
    <p className="sub">A price you enter is used until a listing site shows its own.</p></Modal>;
}
