// The one filter editor, used by the Deals page and by saved searches.
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import type { Criteria, LocationSpec, Signal } from '../../shared/types.ts';
import { api, GRADE, SALE, STATUS, TYPE, useApp, useDebounced } from './lib.tsx';
import { DrawArea } from './map.tsx';
import { Btn, Check, Chips, Icon, Range, Words } from './ui.tsx';

interface Suggestion { label: string; sub: string; spec: LocationSpec }
export const placeName = (s: LocationSpec): string => (s.kind === 'zip' ? s.zip : s.kind === 'state' ? `All of ${s.state}` : s.kind === 'city' || s.kind === 'county' ? `${s.name}, ${s.state}` : s.label);

export function PlacePicker({ label, value, onChange, hint, autoFocus }: { label: string; value: LocationSpec[]; onChange: (v: LocationSpec[]) => void; hint?: ReactNode; autoFocus?: boolean }) {
  const [q, setQ] = useState(''), [list, setList] = useState<Suggestion[]>([]), [hi, setHi] = useState(0), [draw, setDraw] = useState(false), [open, setOpen] = useState(false);
  const dq = useDebounced(q, 130), id = useId(), turn = useRef(0);
  useEffect(() => {
    const n = ++turn.current;
    if (dq.trim().length < 2) { setList([]); return; }
    void api<Suggestion[]>(`/geo/suggest?q=${encodeURIComponent(dq)}`).then((r) => { if (n === turn.current) { setList(r); setHi(0); setOpen(true); } }, () => {});
  }, [dq]);
  const add = (s: LocationSpec) => { if (!value.some((v) => JSON.stringify(v) === JSON.stringify(s))) onChange([...value, s]); setQ(''); setList([]); };
  const bulk = async (text: string) => {
    // Pasting a column of ZIP codes adds them all at once.
    const z = [...new Set(text.match(/\b\d{5}\b/g) ?? [])], out: LocationSpec[] = [];
    for (const zip of z) { const [s] = await api<Suggestion[]>(`/geo/suggest?q=${zip}`); if (s && s.spec.kind === 'zip' && s.spec.zip === zip) out.push(s.spec); }
    onChange([...value, ...out.filter((s) => !value.some((v) => JSON.stringify(v) === JSON.stringify(s)))]);
    setQ('');
  };
  return <div className="field places"><label className="lab" htmlFor={id}>{label}</label>
    <div className="words">{value.map((s, i) => <span className="tag place" key={i}>{s.kind === 'radius' || s.kind === 'polygon' ? <Icon n="draw" size={13} /> : null}{placeName(s)}<button type="button" aria-label={`Remove ${placeName(s)}`} onClick={() => onChange(value.filter((_, x) => x !== i))}><Icon n="x" size={12} /></button></span>)}
      <input id={id} role="combobox" aria-expanded={open && !!list.length} aria-controls={id + 'l'} aria-activedescendant={list[hi] ? `${id}o${hi}` : undefined} autoComplete="off" autoFocus={autoFocus} value={q} placeholder={value.length ? 'Add another' : 'City, county, ZIP or state'}
        onChange={(e) => setQ(e.target.value)} onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 150)}
        onPaste={(e) => { const t = e.clipboardData.getData('text'); if ((t.match(/\b\d{5}\b/g) ?? []).length > 1) { e.preventDefault(); void bulk(t); } }}
        onKeyDown={(e) => { if (e.key === 'ArrowDown') { e.preventDefault(); setHi((h) => Math.min(h + 1, list.length - 1)); } else if (e.key === 'ArrowUp') { e.preventDefault(); setHi((h) => Math.max(0, h - 1)); } else if (e.key === 'Enter' && list[hi]) { e.preventDefault(); add(list[hi].spec); } else if (e.key === 'Backspace' && !q && value.length) onChange(value.slice(0, -1)); }} />
      <Btn small kind="ghost" icon="draw" onClick={() => setDraw(true)}>Draw</Btn>
    </div>
    {open && list.length > 0 && <ul className="suggest" role="listbox" id={id + 'l'}>{list.map((s, i) => <li key={s.label + s.sub} id={`${id}o${i}`} role="option" aria-selected={i === hi} onMouseDown={(e) => { e.preventDefault(); add(s.spec); }} onMouseEnter={() => setHi(i)}><b>{s.label}</b><span>{s.sub}</span></li>)}</ul>}
    {hint && <small className="sub">{hint}</small>}
    {draw && <DrawArea near={value} onClose={() => setDraw(false)} onDone={(s) => { add(s); setDraw(false); }} />}
  </div>;
}

const GROUPS: [Signal['group'], string][] = [['distress', 'Needs work'], ['motivation', 'Motivated'], ['upside', 'Upside'], ['updated', 'Already done'], ['risk', 'Risk']];

function Part({ title, count, children, open }: { title: string; count: number; children: ReactNode; open?: boolean }) {
  return <details className="part" open={open || count > 0}><summary><span>{title}</span>{count > 0 && <b>{count}</b>}</summary><div className="part-in">{children}</div></details>;
}

export function Filters({ c, set, places = true }: { c: Criteria; set: (c: Criteria) => void; places?: boolean }) {
  const { boot } = useApp();
  const up = (p: Partial<Criteria>) => { const n: any = { ...c, ...p }; for (const k of Object.keys(n)) if (n[k] === undefined) delete n[k]; set(n); };
  const n = (...keys: (keyof Criteria)[]) => keys.filter((k) => { const v = c[k]; return v !== undefined && v !== false && !(Array.isArray(v) && !v.length); }).length;
  const wideArea = c.locations.length > 0 && c.locations.every((l) => l.kind === 'state');
  return <div className="filters">
    {places && <Part title="Where" count={0} open>
      <PlacePicker label="Search in" value={c.locations} onChange={(locations) => up({ locations })} hint={wideArea ? 'Whole states cover foreclosures, auctions and by-owner posts. Add cities, counties or ZIPs to include broker listings.' : 'Paste a list of ZIP codes to add them all.'} />
      <PlacePicker label="Leave out" value={c.excludeLocations} onChange={(excludeLocations) => up({ excludeLocations })} />
    </Part>}
    <Part title="Price and size" count={n('priceMin', 'priceMax', 'ppsfMin', 'ppsfMax', 'bedsMin', 'bedsMax', 'bathsMin', 'bathsMax', 'sqftMin', 'sqftMax', 'lotMin', 'lotMax')} open>
      <Range label="Price" pre="$" lo={c.priceMin} hi={c.priceMax} onLo={(priceMin) => up({ priceMin })} onHi={(priceMax) => up({ priceMax })} />
      <Range label="Price per sq ft" pre="$" lo={c.ppsfMin} hi={c.ppsfMax} onLo={(ppsfMin) => up({ ppsfMin })} onHi={(ppsfMax) => up({ ppsfMax })} />
      <Range label="Beds" lo={c.bedsMin} hi={c.bedsMax} onLo={(bedsMin) => up({ bedsMin })} onHi={(bedsMax) => up({ bedsMax })} />
      <Range label="Baths" lo={c.bathsMin} hi={c.bathsMax} onLo={(bathsMin) => up({ bathsMin })} onHi={(bathsMax) => up({ bathsMax })} />
      <Range label="Square feet" lo={c.sqftMin} hi={c.sqftMax} onLo={(sqftMin) => up({ sqftMin })} onHi={(sqftMax) => up({ sqftMax })} />
      <Range label="Lot, acres" lo={c.lotMin} hi={c.lotMax} onLo={(lotMin) => up({ lotMin })} onHi={(lotMax) => up({ lotMax })} />
    </Part>
    <Part title="Type of house" count={n('types', 'unitsMin', 'yearMin', 'yearMax', 'storiesMin', 'storiesMax', 'garageMin', 'basement')} open>
      <Chips label="Type" options={Object.entries(TYPE) as any} value={c.types} onChange={(types) => up({ types })} />
      <Range label="Units" only="min" lo={c.unitsMin} onLo={(unitsMin) => up({ unitsMin })} />
      <Range label="Year built" lo={c.yearMin} hi={c.yearMax} onLo={(yearMin) => up({ yearMin })} onHi={(yearMax) => up({ yearMax })} />
      <Range label="Stories" lo={c.storiesMin} hi={c.storiesMax} onLo={(storiesMin) => up({ storiesMin })} onHi={(storiesMax) => up({ storiesMax })} />
      <Range label="Garage spaces" only="min" lo={c.garageMin} onLo={(garageMin) => up({ garageMin })} />
      <Chips label="Basement" options={[['yes', 'Has one'], ['no', 'None']]} value={c.basement ? [c.basement] : undefined} onChange={(v) => up({ basement: v?.at(-1) })} />
    </Part>
    <Part title="Condition" count={n('grades', 'keywordsAny', 'keywordsAll', 'keywordsNone', 'signalsAny', 'signalsNone')}>
      <Chips label="Condition" hint="read from the listing's own words" options={Object.entries(GRADE) as any} value={c.grades} onChange={(grades) => up({ grades })} />
      <Words label="Has any of these words" value={c.keywordsAny} onChange={(keywordsAny) => up({ keywordsAny })} placeholder="corner lot, brick, detached garage" />
      <Words label="Has all of these words" value={c.keywordsAll} onChange={(keywordsAll) => up({ keywordsAll })} placeholder="basement, driveway" />
      <Words label="Has none of these words" value={c.keywordsNone} onChange={(keywordsNone) => up({ keywordsNone })} placeholder="55+, land lease" />
      <SignalPick label="Must mention one of" value={c.signalsAny} onChange={(signalsAny) => up({ signalsAny })} all={boot.signals} />
      <SignalPick label="Skip if it mentions" value={c.signalsNone} onChange={(signalsNone) => up({ signalsNone })} all={boot.signals} />
    </Part>
    <Part title="Deal numbers" count={n('scoreMin', 'confidenceMin', 'underMaoOnly', 'profitMin', 'flipRoiMin', 'pctOfArvMax', 'rehabMax', 'capRateMin', 'cashFlowMin', 'cocMin', 'dscrMin', 'rentToPriceMin', 'brrrrCashLeftMax')} open>
      <Range label="Deal score, 0 to 100" only="min" lo={c.scoreMin} onLo={(scoreMin) => up({ scoreMin })} />
      <Check checked={!!c.underMaoOnly} onChange={(v) => up({ underMaoOnly: v || undefined })}>Priced at or below my max offer</Check>
      <Range label="Flip profit" pre="$" only="min" lo={c.profitMin} onLo={(profitMin) => up({ profitMin })} />
      <Range label="Flip return on cash" post="%" only="min" lo={c.flipRoiMin} onLo={(flipRoiMin) => up({ flipRoiMin })} />
      <Range label="Price plus rehab, share of ARV" post="%" only="max" hi={c.pctOfArvMax} onHi={(pctOfArvMax) => up({ pctOfArvMax })} />
      <Range label="Rehab budget" pre="$" only="max" hi={c.rehabMax} onHi={(rehabMax) => up({ rehabMax })} />
      <Range label="Cap rate" post="%" only="min" lo={c.capRateMin} onLo={(capRateMin) => up({ capRateMin })} />
      <Range label="Cash flow a month" pre="$" only="min" lo={c.cashFlowMin} onLo={(cashFlowMin) => up({ cashFlowMin })} />
      <Range label="Cash-on-cash" post="%" only="min" lo={c.cocMin} onLo={(cocMin) => up({ cocMin })} />
      <Range label="Debt coverage" only="min" lo={c.dscrMin} onLo={(dscrMin) => up({ dscrMin })} />
      <Range label="Rent to cost (1% rule)" post="%" only="min" lo={c.rentToPriceMin} onLo={(rentToPriceMin) => up({ rentToPriceMin })} />
      <Range label="BRRRR cash left in" pre="$" only="max" hi={c.brrrrCashLeftMax} onHi={(brrrrCashLeftMax) => up({ brrrrCashLeftMax })} />
      <Chips label="Confidence in the resale value" options={[['low', 'Any'], ['medium', 'Medium or better'], ['high', 'High']]} value={c.confidenceMin ? [c.confidenceMin] : undefined} onChange={(v) => up({ confidenceMin: v?.at(-1) })} />
    </Part>
    <Part title="Listing and seller" count={n('saleTypes', 'statuses', 'sources', 'domMin', 'domMax', 'newWithinDays', 'priceCutMinPct', 'priceCutsMin', 'photosMin', 'occupancy', 'hoa', 'hoaMax', 'taxMax', 'strictUnknown')}>
      <Chips label="Kind of sale" options={Object.entries(SALE) as any} value={c.saleTypes} onChange={(saleTypes) => up({ saleTypes })} />
      <Chips label="Status" hint="active and coming soon if none picked" options={Object.entries(STATUS).filter(([k]) => k !== 'not_listed') as any} value={c.statuses} onChange={(statuses) => up({ statuses })} />
      <Chips label="Found on" options={boot.sources.map((s) => [s.id, s.name])} value={c.sources} onChange={(sources) => up({ sources })} />
      <Range label="Days on market" lo={c.domMin} hi={c.domMax} onLo={(domMin) => up({ domMin })} onHi={(domMax) => up({ domMax })} />
      <Range label="First seen within, days" only="max" hi={c.newWithinDays} onHi={(newWithinDays) => up({ newWithinDays })} />
      <Range label="Price cut from original" post="%" only="min" lo={c.priceCutMinPct} onLo={(priceCutMinPct) => up({ priceCutMinPct })} />
      <Range label="Number of price cuts" only="min" lo={c.priceCutsMin} onLo={(priceCutsMin) => up({ priceCutsMin })} />
      <Range label="Photos" only="min" lo={c.photosMin} onLo={(photosMin) => up({ photosMin })} />
      <Chips label="Occupancy" options={[['vacant', 'Vacant'], ['occupied', 'Occupied']]} value={c.occupancy ? [c.occupancy] : undefined} onChange={(v) => up({ occupancy: v?.at(-1) })} />
      <Check checked={c.hoa === 'none'} onChange={(v) => up({ hoa: v ? 'none' : undefined })}>No HOA</Check>
      <Range label="HOA a month" pre="$" only="max" hi={c.hoaMax} onHi={(hoaMax) => up({ hoaMax })} />
      <Range label="Property tax a year" pre="$" only="max" hi={c.taxMax} onHi={(taxMax) => up({ taxMax })} />
      <Check checked={!!c.strictUnknown} onChange={(v) => up({ strictUnknown: v || undefined })} sub="Otherwise a home with no year built, for example, still shows up under a year filter.">Hide homes with missing facts</Check>
    </Part>
  </div>;
}

function SignalPick({ label, value, onChange, all }: { label: string; value: string[] | undefined; onChange: (v: string[] | undefined) => void; all: Pick<Signal, 'key' | 'label' | 'group'>[] }) {
  return <div className="field" role="group" aria-label={label}><span className="lab">{label}</span>{GROUPS.map(([g, l]) => <Chips key={g} label={undefined} options={all.filter((s) => s.group === g).map((s) => [s.key, s.label])} value={value} onChange={onChange} hint={l} />)}</div>;
}
