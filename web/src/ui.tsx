import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { Property } from '../../shared/types.ts';
import { api, day, Link, short, STATUS, useApp, usd, type Row, type RunState } from './lib.tsx';

// ---------------------------------------------------------------- icons (24px stroke set)
const PATHS: Record<string, string> = {
  deals: 'M4 11 12 4l8 7M6 10v10h12V10M10 20v-6h4v6', search: 'M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13ZM15.5 15.5 21 21', star: 'm12 3.5 2.6 5.5 6 .8-4.4 4.1 1.1 6L12 17l-5.3 2.9 1.1-6L3.4 9.8l6-.8Z',
  board: 'M4 4h4.5v16H4zM9.8 4h4.5v10H9.8zM15.5 4H20v13h-4.5z', chart: 'M4 20V4M4 20h16M8 16l4-5 3 3 5-7', bell: 'M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15zM10 21h4', refresh: 'M20 5v5h-5M4 19v-5h5M5.5 9A7 7 0 0 1 18 7l2 3M18.5 15A7 7 0 0 1 6 17l-2-3',
  gear: 'M12 15.2a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4ZM12 3v2.5M12 18.500v2.500M3 12h2.500M18.500 12H21M5.600 5.600l1.800 1.800M16.600 16.600l1.800 1.800M5.600 18.400l1.800-1.800M16.600 7.400l1.800-1.800', x: 'M6 6l12 12M18 6 6 18', plus: 'M12 5v14M5 12h14', eye: 'M2.500 12S6 5.500 12 5.500 21.500 12 21.500 12 18 18.500 12 18.500 2.500 12 2.500 12ZM12 14.500a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5Z',
  hide: 'M4 4l16 16M9.500 5.900A9.500 9.500 0 0 1 12 5.500c6 0 9.500 6.500 9.500 6.500a17 17 0 0 1-3 3.700M6 7.600A16 16 0 0 0 2.500 12S6 18.500 12 18.500a9 9 0 0 0 4-.9', filter: 'M4 6h16M7 12h10M10 18h4', grid: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z', table: 'M4 5h16v14H4zM4 10h16M4 14.500h16M10 5v14',
  map: 'm3 6 6-2 6 2 6-2v14l-6 2-6-2-6 2ZM9 4v14M15 6v14', down: 'M12 4v12M7 11l5 5 5-5M5 20h14', out: 'M14 4h6v6M20 4l-9 9M18 14v6H4V6h6', check: 'm5 12.500 4.500 4.500L19 7', left: 'M15 5l-7 7 7 7', right: 'm9 5 7 7-7 7', print: 'M7 8V4h10v4M7 17H4V8h16v9h-3M7 14h10v6H7z', pin: 'M12 21s7-6.500 7-11.500a7 7 0 0 0-14 0C5 14.500 12 21 12 21ZM12 12a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5Z', trash: 'M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13', draw: 'M5 8 13 4l6 7-4 8-9-3Z', moon: 'M19 14.500A8 8 0 0 1 9.500 5a7.500 7.500 0 1 0 9.500 9.500Z', stop: 'M7 7h10v10H7z',
};
export const Icon = ({ n, size = 18, fill }: { n: string; size?: number; fill?: boolean }) => <svg className="icon" width={size} height={size} viewBox="0 0 24 24" fill={fill ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={PATHS[n]} /></svg>;

export function Btn({ icon, children, kind = 'plain', small, label, ...p }: { icon?: string; children?: ReactNode; kind?: 'plain' | 'main' | 'ghost' | 'bad'; small?: boolean; label?: string } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type="button" {...p} title={label ?? p.title} aria-label={label} className={`btn ${kind}${small ? ' small' : ''}${children ? '' : ' only'} ${p.className ?? ''}`}>{icon && <Icon n={icon} size={small ? 15 : 17} />}{children}</button>;
}

// ---------------------------------------------------------------- form controls
interface NumProps { value: number | null | undefined; onChange: (v: number | undefined) => void; pre?: string; post?: string; placeholder?: string; label?: string; min?: number; max?: number; className?: string; id?: string }
/** Accepts 250000, 250,000, $250k or 1.2m, and tidies the display when focus leaves. */
export function Num({ value, onChange, pre, post, placeholder, label, min, max, className, id }: NumProps) {
  const show = (v: number | null | undefined) => (v == null ? '' : pre === '$' || Math.abs(v) >= 10000 ? v.toLocaleString('en-US', { maximumFractionDigits: 2 }) : String(+v.toFixed(3)));
  const [txt, setTxt] = useState(show(value)), focus = useRef(false);
  useEffect(() => { if (!focus.current) setTxt(show(value)); }, [value]);
  const parse = (s: string) => {
    const m = s.replace(/[$,%\s]/g, '').match(/^(-?\d*\.?\d+)([km])?$/i);
    if (!m) return undefined;
    let n = Number(m[1]) * (m[2]?.toLowerCase() === 'k' ? 1e3 : m[2] ? 1e6 : 1);
    if (min != null) n = Math.max(min, n);
    if (max != null) n = Math.min(max, n);
    return n;
  };
  return <span className={`num ${className ?? ''}`}>{pre && <i>{pre}</i>}<input id={id} inputMode="decimal" aria-label={label} placeholder={placeholder} value={txt}
    onFocus={(e) => { focus.current = true; e.target.select(); }} onBlur={() => { focus.current = false; setTxt(show(value)); }}
    onChange={(e) => { setTxt(e.target.value); const v = parse(e.target.value); if (v !== undefined || !e.target.value.trim()) onChange(v); }} />{post && <i>{post}</i>}</span>;
}
export function Range({ label, lo, hi, onLo, onHi, pre, post, only }: { label: string; lo?: number; hi?: number; onLo?: (v?: number) => void; onHi?: (v?: number) => void; pre?: string; post?: string; only?: 'min' | 'max' }) {
  return <div className="field"><span className="lab">{label}</span><div className="range">
    {only !== 'max' && <Num label={`${label}, minimum`} value={lo} onChange={onLo!} pre={pre} post={post} placeholder={only ? 'At least' : 'Min'} />}
    {!only && <em>to</em>}
    {only !== 'min' && <Num label={`${label}, maximum`} value={hi} onChange={onHi!} pre={pre} post={post} placeholder={only ? 'At most' : 'Max'} />}
  </div></div>;
}
export function Chips<T extends string>({ label, options, value, onChange, hint }: { label?: string; options: [T, string][]; value: T[] | undefined; onChange: (v: T[] | undefined) => void; hint?: string }) {
  const v = value ?? [];
  return <div className="field" role="group" aria-label={label}>{label && <span className="lab">{label}{hint && <small>{hint}</small>}</span>}<div className="chips">{options.map(([k, l]) => <button type="button" key={k} className="chip" aria-pressed={v.includes(k)} onClick={() => { const n = v.includes(k) ? v.filter((x) => x !== k) : [...v, k]; onChange(n.length ? n : undefined); }}>{l}</button>)}</div></div>;
}
export function Seg<T extends string>({ options, value, onChange, label }: { options: [T, string, string?][]; value: T; onChange: (v: T) => void; label: string }) {
  return <div className="seg" role="group" aria-label={label}>{options.map(([k, l, ic]) => <button type="button" key={k} aria-pressed={k === value} onClick={() => onChange(k)} title={l}>{ic && <Icon n={ic} size={16} />}<span>{l}</span></button>)}</div>;
}
export function Check({ checked, onChange, children, sub }: { checked: boolean; onChange: (v: boolean) => void; children: ReactNode; sub?: ReactNode }) {
  return <label className="check"><input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} /><span>{children}{sub && <small>{sub}</small>}</span></label>;
}
export function Text({ label, value, onChange, type = 'text', placeholder, sub }: { label: string; value: string; onChange: (v: string) => void; type?: string; placeholder?: string; sub?: string }) {
  const id = useId();
  return <div className="field"><label className="lab" htmlFor={id}>{label}</label><input id={id} className="text" type={type} value={value} placeholder={placeholder} autoComplete="off" onChange={(e) => onChange(e.target.value)} />{sub && <small className="sub">{sub}</small>}</div>;
}
/** Comma-separated words that turn into chips. */
export function Words({ label, value, onChange, placeholder }: { label: string; value: string[] | undefined; onChange: (v: string[] | undefined) => void; placeholder: string }) {
  const [t, setT] = useState(''), id = useId();
  const add = () => { const w = t.split(',').map((s) => s.trim()).filter(Boolean); if (w.length) onChange([...new Set([...(value ?? []), ...w])]); setT(''); };
  return <div className="field"><label className="lab" htmlFor={id}>{label}</label><div className="words">{value?.map((w) => <span key={w} className="tag">{w}<button type="button" aria-label={`Remove ${w}`} onClick={() => { const n = value.filter((x) => x !== w); onChange(n.length ? n : undefined); }}><Icon n="x" size={12} /></button></span>)}
    <input id={id} value={t} placeholder={value?.length ? '' : placeholder} onChange={(e) => setT(e.target.value)} onBlur={add} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); add(); } else if (e.key === 'Backspace' && !t && value?.length) onChange(value.length > 1 ? value.slice(0, -1) : undefined); }} /></div></div>;
}

export function Modal({ title, onClose, children, wide, foot }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean; foot?: ReactNode }) {
  const r = useRef<HTMLDialogElement>(null);
  useEffect(() => { const d = r.current!; d.showModal(); return () => d.close(); }, []);
  return <dialog ref={r} className={`modal${wide ? ' wide' : ''}`} aria-label={title} onCancel={(e) => { e.preventDefault(); onClose(); }} onMouseDown={(e) => { if (e.target === r.current) onClose(); }}>
    <div className="modal-in"><header><h2>{title}</h2><Btn icon="x" kind="ghost" label="Close" onClick={onClose} /></header><div className="modal-body">{children}</div>{foot && <footer>{foot}</footer>}</div></dialog>;
}
export const Empty = ({ title, children }: { title: string; children?: ReactNode }) => <div className="empty"><h2>{title}</h2>{children}</div>;
export const Loading = ({ what }: { what: string }) => <p className="loading" role="status">Loading {what}…</p>;
export const Problem = ({ msg, retry }: { msg: string; retry?: () => void }) => <div className="empty"><h2>That didn't load</h2><p>{msg}</p>{retry && <Btn onClick={retry}>Try again</Btn>}</div>;

/** On GitHub Pages: asks for the site's password. */
export function SignIn({ onClose, then }: { onClose: () => void; then?: () => void }) {
  const [pw, setPw] = useState(''), [bad, setBad] = useState(''), [busy, setBusy] = useState(false), id = useId(), box = useRef<HTMLInputElement>(null);
  // An opening dialog puts the cursor on its close button.
  useEffect(() => box.current?.focus(), []);
  const go = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setBad('');
    try { await api('/cloud/login', { password: pw }); onClose(); then?.(); } catch (x) { setBad((x as Error).message); setBusy(false); }
  };
  return createPortal(<Modal title="Sign in" onClose={onClose}><form className="signin" onSubmit={go}><p>Anyone can look at the listings. Starting a scrape takes this site's password.</p>
    <input type="text" name="username" autoComplete="username" value="HouseScout" readOnly hidden />
    <div className="field"><label className="lab" htmlFor={id}>Password</label><input ref={box} id={id} className="text" type="password" name="password" autoComplete="current-password" autoCapitalize="none" required value={pw} onChange={(e) => setPw(e.target.value)} aria-invalid={!!bad} aria-describedby={`${id}-s`} /><small className="sub" id={`${id}-s`}>{bad ? <b role="alert">{bad}</b> : 'This browser stays signed in until you sign out in Settings.'}</small></div>
    <button type="submit" className="btn main" disabled={busy}>{busy ? 'Signing in…' : then ? 'Sign in and scrape' : 'Sign in'}</button></form></Modal>, document.body);
}
/** On GitHub Pages: starts a scrape, after the site's password if this browser hasn't given it yet. */
export function Ask({ small, full }: { small?: boolean; full?: boolean }) {
  const { boot, attempt } = useApp(), c = boot.cloud!, [open, setOpen] = useState(false), [busy, setBusy] = useState(false);
  if (!c.login) return full ? <a className="btn plain" href={c.url} target="_blank" rel="noreferrer" title="Opens GitHub. Press Run workflow there.">Full scrape</a> : <AskGitHub small={small} />;
  const start = async () => { setBusy(true); await attempt(api('/cloud/scrape', { full }), full ? 'Starting a full scrape.' : 'Starting the scrape.'); setBusy(false); }, going = busy || c.plan === 'asked';
  return <><Btn small={small} kind={full ? undefined : 'main'} icon={full ? undefined : 'refresh'} disabled={going} onClick={() => (c.login === 'in' ? void start() : setOpen(true))}>{full ? 'Full scrape' : going ? 'Starting…' : 'Scrape now'}</Btn>{open && <SignIn onClose={() => setOpen(false)} then={() => void start()} />}</>;
}
/** For a site without a password: opens GitHub with everything filled in. Pressing Create there starts the scrape. */
function AskGitHub({ small }: { small?: boolean }) {
  const { boot, toast } = useApp(), c = boot.cloud!;
  const go = () => { if (c.paste) navigator.clipboard.writeText(c.paste).then(() => toast('Copied. Paste it into the box on GitHub, then press Create.'), () => toast('Your browser blocked the copy. Remove some drawn areas or old favorites and try again.', 'bad')); void api('/cloud/asked', {}); };
  return <a className={`btn main${small ? ' small' : ''}`} href={c.link} target="_blank" rel="noreferrer" onClick={go}><Icon n="refresh" size={small ? 15 : 17} />Scrape now</a>;
}
/** On GitHub Pages: says when the scraper doesn't have the latest searches and favorites. `bare` where Scrape now is already close by. */
export function CloudNote({ bare }: { bare?: boolean }) {
  const { boot } = useApp(), c = boot.cloud;
  if (!c || c.plan === 'has') return null;
  if (c.plan === 'asked') return <p className="note">{c.login ? 'The scrape is starting. Its progress shows here in about 20 seconds.' : "Waiting for GitHub to start. If you haven't yet, press Create on the page that opened."}</p>;
  if (boot.run) return <p className="note">The scrape running now doesn't have your latest changes. Press Scrape now again when it's done.</p>;
  return <p className="note withbtn"><span>{c.plan === 'changed' ? "The scraper doesn't have your latest changes yet. Scrape now sends them." : "Changes here filter the listings already published. To have your own areas and favorites scraped, press Scrape now. This browser's searches then replace the ones the scraper uses."}</span>{!bare && <Ask small />}</p>;
}
/** How far along a scrape is. Updates from GitHub are 20 seconds apart, so it keeps moving at the expected pace in between. */
export function RunBar({ run }: { run: RunState }) {
  const [, tick] = useState(0), r = useRef({ id: -1, pct: 0, left: null as number | null, at: 0, shown: 0 }), s = r.current;
  useEffect(() => { const t = setInterval(() => tick((n) => n + 1), 1000); return () => clearInterval(t); }, []);
  if (s.id !== run.id) Object.assign(s, { id: run.id, shown: 0, pct: -1 });
  if (s.pct !== run.pct || s.left !== run.left) Object.assign(s, { pct: run.pct, left: run.left, at: Date.now() });
  const past = (Date.now() - s.at) / 1000, left = run.left == null ? null : Math.max(0, run.left - past);
  s.shown = Math.max(s.shown, Math.min(99, run.pct + (run.left ? (100 - run.pct) * Math.min(0.9, past / run.left) : 0)));
  return <><progress max={100} value={s.shown} aria-label="Scrape progress" /><small>{Math.floor(s.shown)}%{left == null ? '' : left < 50 ? ', less than a minute left' : `, about ${Math.round(left / 60)} min left`}</small></>;
}

// ---------------------------------------------------------------- property bits
export const Score = ({ v, big }: { v: number | null | undefined; big?: boolean }) => { const s = v ?? 0; return <span className={`score s${s >= 65 ? 4 : s >= 45 ? 3 : s >= 25 ? 2 : 1}${big ? ' big' : ''}`} title={`Deal score ${s} of 100`}>{s}</span>; };
export const Badge = ({ kind, children }: { kind: string; children: ReactNode }) => <span className={`badge ${kind}`}>{children}</span>;
export function Photo({ src, alt }: { src: string | null; alt: string }) {
  const [bad, setBad] = useState(false);
  useEffect(() => setBad(false), [src]);
  return src && !bad ? <img src={src} alt={alt} loading="lazy" referrerPolicy="no-referrer" onError={() => setBad(true)} /> : <span className="nophoto"><Icon n="deals" size={30} /><small>No photo</small></span>;
}
export function StatusBadge({ p }: { p: Pick<Property, 'status' | 'saleType' | 'priceKind'> }) {
  return p.status !== 'active' ? <Badge kind={p.status}>{STATUS[p.status]}</Badge> : null;
}

/** Everything a finished house sells for, split into where the money goes. The tick is the most to pay. */
export function DealBar({ price, rehab, arv, profit, mao, big }: { price: number | null | undefined; rehab: number | null | undefined; arv: number | null | undefined; profit: number | null | undefined; mao?: number | null; big?: boolean }) {
  if (!price || !arv || profit == null) return big ? null : <div className="dealbar none" />;
  const r = rehab ?? 0, costs = Math.max(0, arv - profit - price - r), top = Math.max(arv, price + r + costs), w = (n: number) => `${(Math.max(0, n) / top) * 100}%`;
  const parts: [string, string, number][] = [['price', 'Price', price], ['rehab', 'Rehab', r], ['costs', 'Costs', costs], ...(profit > 0 ? [['profit', 'Profit', profit] as [string, string, number]] : [])];
  const text = `Of a ${usd(arv)} resale: ${parts.map(([, l, v]) => `${l.toLowerCase()} ${usd(v)}`).join(', ')}${profit < 0 ? `, a loss of ${usd(-profit)}` : ''}${mao ? `. Most to pay: ${usd(mao)}` : ''}`;
  return <div className={`dealwrap${big ? ' big' : ''}`} title={text}>
    <div className="dealbar" role="img" aria-label={text}>
      {parts.map(([k, , v]) => <span key={k} className={k} style={{ width: w(v) }} />)}
      {profit < 0 && <i className="arvline" style={{ left: w(arv) }} />}
      {!!mao && mao < top && <i className="mao" style={{ left: w(mao) }} />}
    </div>
    {big && <ul className="legend">{parts.map(([k, l, v]) => <li key={k}><b className={k} />{l}<strong>{usd(v)}</strong></li>)}{profit < 0 && <li><b className="loss" />Loss<strong>{usd(profit)}</strong></li>}{!!mao && <li><b className="maokey" />Most to pay<strong>{usd(mao)}</strong></li>}</ul>}
  </div>;
}

// ---------------------------------------------------------------- charts
/** Tiny trend with no axes. The current value is always printed next to it. */
export function Spark({ values, step, w = 96, h = 26, label }: { values: number[]; step?: boolean; w?: number; h?: number; label: string }) {
  if (values.length < 2) return <span className="spark-flat" style={{ width: w }} title={label}>No changes yet</span>;
  const lo = Math.min(...values), hi = Math.max(...values), x = (i: number) => 4 + (i / (values.length - 1)) * (w - 8), y = (v: number) => (hi === lo ? h / 2 : h - 4 - ((v - lo) / (hi - lo)) * (h - 8));
  const d = values.map((v, i) => (i === 0 ? `M${x(0)},${y(v)}` : step ? `H${x(i)}V${y(v)}` : `L${x(i)},${y(v)}`)).join('');
  return <svg className="spark" width={w} height={h} role="img" aria-label={label}><title>{label}</title><path d={d} /><circle cx={x(values.length - 1)} cy={y(values.at(-1)!)} r="3" /></svg>;
}

export interface Series { name: string; color: string; values: number[] }
/** Line chart with one axis, a crosshair readout and direct end labels. */
export function Lines({ x, series, height = 220, fmt = short, step, label }: { x: string[]; series: Series[]; height?: number; fmt?: (n: number) => string; step?: boolean; label: string }) {
  const box = useRef<HTMLDivElement>(null), [w, setW] = useState(600), [at, setAt] = useState<number | null>(null);
  useEffect(() => { const o = new ResizeObserver(([e]) => setW(Math.max(260, e.contentRect.width))); o.observe(box.current!); return () => o.disconnect(); }, []);
  const all = series.flatMap((s) => s.values), hiRaw = Math.max(...all), loRaw = Math.min(...all), pad = (hiRaw - loRaw) * 0.08 || hiRaw * 0.05 || 1;
  const from0 = loRaw >= 0 && loRaw < hiRaw * 0.5, unit = (() => { const r = (hiRaw + pad - (from0 ? 0 : loRaw - pad)) / 4, p = 10 ** Math.floor(Math.log10(r)), m = r / p; return (m > 5 ? 10 : m > 2 ? 5 : m > 1 ? 2 : 1) * p; })();
  const lo = from0 ? 0 : Math.floor((loRaw - pad) / unit) * unit, hi = Math.ceil((hiRaw + pad * 0.3) / unit) * unit;
  const L = 52, R = 16, T = 12, B = 24, px = (i: number) => (x.length < 2 ? L : L + (i / (x.length - 1)) * (w - L - R)), py = (v: number) => T + (1 - (v - lo) / (hi - lo)) * (height - T - B);
  const ticks: number[] = []; for (let v = lo; v <= hi + unit / 100; v += unit) ticks.push(v);
  const every = Math.max(1, Math.ceil(x.length / Math.max(2, Math.floor((w - L) / 74))));
  return <div className="chart" ref={box}>
    {series.length > 1 && <ul className="legend">{series.map((s) => <li key={s.name}><b style={{ background: s.color }} />{s.name}</li>)}</ul>}
    <svg width={w} height={height} role="img" aria-label={label} onMouseLeave={() => setAt(null)} onPointerMove={(e) => { const r = e.currentTarget.getBoundingClientRect(); setAt(Math.max(0, Math.min(x.length - 1, Math.round(((e.clientX - r.left - L) / (w - L - R)) * (x.length - 1))))); }}>
      {ticks.map((t) => <g key={t}><line className="grid" x1={L} x2={w - R} y1={py(t)} y2={py(t)} /><text x={L - 8} y={py(t) + 4} textAnchor="end">{fmt(t)}</text></g>)}
      {x.map((l, i) => (i % every === 0 ? <text key={i} x={px(i)} y={height - 6} textAnchor={i === 0 ? 'start' : 'middle'}>{l}</text> : null))}
      {at != null && <line className="cross" x1={px(at)} x2={px(at)} y1={T} y2={height - B} />}
      {series.map((s) => <g key={s.name}><path d={s.values.map((v, i) => (i === 0 ? `M${px(0)},${py(v)}` : step ? `H${px(i)}V${py(v)}` : `L${px(i)},${py(v)}`)).join('')} fill="none" stroke={s.color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" /><circle className="ring" cx={px(at ?? s.values.length - 1)} cy={py(s.values[at ?? s.values.length - 1])} r="4.500" fill={s.color} /></g>)}
    </svg>
    {at != null && <div className="tip" style={{ left: Math.min(w - 170, Math.max(0, px(at) + 10)), top: series.length > 1 ? 34 : 8 }}><strong>{x[at]}</strong>{series.map((s) => <span key={s.name}><b style={{ background: s.color }} />{s.name}<em>{usd(s.values[at])}</em></span>)}</div>}
  </div>;
}

// ---------------------------------------------------------------- actions used on cards, rows and pages
export function useTrack() {
  const { attempt, toast } = useApp();
  return async (p: Pick<Row, 'id' | 'address'>, patch: Record<string, unknown>, done?: string, undo?: Record<string, unknown>) => {
    const r = await attempt(api<Property>(`/properties/${p.id}/track`, patch, 'PATCH'));
    if (r && done) toast(done, 'ok', undo ? { label: 'Undo', run: () => { void api(`/properties/${p.id}/track`, undo, 'PATCH'); } } : undefined);
    return r;
  };
}
export function FavButton({ p, small }: { p: Pick<Row, 'id' | 'address' | 'favorite'>; small?: boolean }) {
  const track = useTrack(), [on, setOn] = useState(p.favorite);
  useEffect(() => setOn(p.favorite), [p.favorite]);
  return <button type="button" className={`fav${on ? ' on' : ''}`} aria-pressed={on} aria-label={on ? 'Remove from favorites' : 'Add to favorites'} title={on ? 'Remove from favorites' : 'Add to favorites'} onClick={(e) => { e.preventDefault(); e.stopPropagation(); setOn(!on); void track(p, { favorite: !on }).then((r) => { if (!r) setOn(on); }); }}><Icon n="star" size={small ? 16 : 19} fill={on} /></button>;
}
export const When = ({ d }: { d: string | null }) => <time dateTime={d ?? undefined}>{day(d)}</time>;
