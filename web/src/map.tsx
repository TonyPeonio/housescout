import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { useEffect, useRef, useState } from 'react';
import type { LocationSpec } from '../../shared/types.ts';
import { api, short } from './lib.tsx';
import { Btn, Modal, Seg } from './ui.tsx';

export interface Pin { id: number; lat: number; lng: number; price: number | null; score: number; status: string; fav: boolean; bid: boolean }
type Ring = [number, number][];

const LAYERS = {
  streets: () => L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' }),
  aerial: () => L.tileLayer('https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryTopo/MapServer/tile/{z}/{y}/{x}', { maxZoom: 19, maxNativeZoom: 16, attribution: 'Imagery: U.S. Geological Survey' }),
};
const boundary = (spec: LocationSpec) => api<Ring[] | null>('/geo/boundary', { spec }).catch(() => null);
const css = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

function useMap(el: React.RefObject<HTMLDivElement | null>, layer: 'streets' | 'aerial') {
  const map = useRef<L.Map | null>(null), tiles = useRef<L.TileLayer | null>(null);
  useEffect(() => {
    const m = (map.current = L.map(el.current!, { preferCanvas: true, zoomControl: true }).setView([39.5, -96], 4));
    const o = new ResizeObserver(() => m.invalidateSize());
    o.observe(el.current!);
    return () => { o.disconnect(); m.remove(); map.current = null; };
  }, []);
  useEffect(() => { tiles.current?.remove(); tiles.current = LAYERS[layer]().addTo(map.current!); tiles.current.bringToBack(); }, [layer]);
  return map;
}

/** Results map. Shows price labels when few homes are in view and plain dots when there are many. */
export function ResultsMap({ pins, areas, active, onPick }: { pins: Pin[]; areas: LocationSpec[]; active: number | null; onPick: (id: number) => void }) {
  const el = useRef<HTMLDivElement>(null), [layer, setLayer] = useState<'streets' | 'aerial'>('streets');
  const map = useMap(el, layer), group = useRef<L.LayerGroup | null>(null), shapes = useRef<L.LayerGroup | null>(null), pick = useRef(onPick), fitted = useRef('');
  pick.current = onPick;
  const draw = () => {
    const m = map.current;
    if (!m) return;
    group.current?.remove();
    const g = (group.current = L.layerGroup()), b = m.getBounds().pad(0.1), inView = pins.filter((p) => b.contains([p.lat, p.lng]));
    const band = (s: number) => (s >= 65 ? 4 : s >= 45 ? 3 : s >= 25 ? 2 : 1);
    if (inView.length <= 160) for (const p of inView) {
      const html = `<span class="pin s${band(p.score)}${p.fav ? ' fav' : ''}${p.id === active ? ' on' : ''}${p.status === 'pending' ? ' pend' : ''}">${p.price ? short(p.price) + (p.bid ? '*' : '') : 'No price'}</span>`;
      L.marker([p.lat, p.lng], { icon: L.divIcon({ className: 'pinbox', html, iconSize: [0, 0] }), zIndexOffset: p.score * 10 + (p.id === active ? 5000 : 0), title: `Score ${p.score}`, alt: `Home at ${short(p.price)}, score ${p.score}`, keyboard: true }).on('click', () => pick.current(p.id)).on('keypress', (e: any) => { if (e.originalEvent.key === 'Enter') pick.current(p.id); }).addTo(g);
    } else for (const p of [...inView].sort((a, b2) => a.score - b2.score))
      L.circleMarker([p.lat, p.lng], { radius: p.id === active ? 8 : 5, weight: 1.500, color: css('--surface'), fillColor: css(`--score-${band(p.score)}`), fillOpacity: 0.95 }).on('click', () => pick.current(p.id)).addTo(g);
    g.addTo(m);
  };
  useEffect(() => { const m = map.current!; draw(); m.on('moveend', draw); return () => { m.off('moveend', draw); }; }, [pins, active]);
  useEffect(() => {
    const m = map.current!, key = JSON.stringify(areas) + (pins.length ? 1 : 0);
    if (fitted.current === key) return;
    let alive = true;
    void Promise.all(areas.filter((a) => a.kind !== 'state').map(boundary)).then((all) => {
      if (!alive || !map.current) return;
      fitted.current = key;
      shapes.current?.remove();
      const g = (shapes.current = L.featureGroup());
      for (const rings of all) if (rings) L.polygon(rings.map((r) => r.map(([x, y]) => [y, x] as [number, number])), { color: css('--blue'), weight: 2, fillOpacity: 0.04, interactive: false }).addTo(g);
      g.addTo(m);
      const b = pins.length > 2 || (pins.length && !g.getLayers().length) ? L.latLngBounds(pins.map((p) => [p.lat, p.lng])) : g.getLayers().length ? (g as L.FeatureGroup).getBounds() : null;
      if (b?.isValid()) m.fitBounds(b, { padding: [24, 24], maxZoom: 15, animate: false });
    });
    return () => { alive = false; };
  }, [JSON.stringify(areas), pins.length > 0]);
  return <div className="mapwrap"><div ref={el} className="map" /><div className="maptool"><Seg label="Map style" options={[['streets', 'Streets'], ['aerial', 'Aerial']]} value={layer} onChange={setLayer} /></div>
    <ul className="mapkey" aria-label="Score colors">{[['1', 'Under 25'], ['2', '25 to 44'], ['3', '45 to 64'], ['4', '65 and up']].map(([k, l]) => <li key={k}><b className={`s${k}`} />{l}</li>)}</ul></div>;
}

/** One house with its comps around it. */
export function SpotMap({ lat, lng, others = [] }: { lat: number; lng: number; others?: { lat: number; lng: number; label: string }[] }) {
  const el = useRef<HTMLDivElement>(null), [layer, setLayer] = useState<'streets' | 'aerial'>('streets'), map = useMap(el, layer);
  useEffect(() => {
    const m = map.current!, g = L.layerGroup().addTo(m);
    m.setView([lat, lng], 15);
    for (const o of others) L.circleMarker([o.lat, o.lng], { radius: 5, color: css('--surface'), weight: 1.500, fillColor: css('--s1'), fillOpacity: 0.9 }).bindTooltip(o.label).addTo(g);
    L.circleMarker([lat, lng], { radius: 9, color: css('--surface'), weight: 3, fillColor: css('--orange'), fillOpacity: 1 }).addTo(g);
    return () => { g.remove(); };
  }, [lat, lng, others.length]);
  return <div className="mapwrap spot"><div ref={el} className="map" /><div className="maptool"><Seg label="Map style" options={[['streets', 'Streets'], ['aerial', 'Aerial']]} value={layer} onChange={setLayer} /></div></div>;
}

/** Draw a circle or a freehand outline to search inside. */
export function DrawArea({ near, onDone, onClose }: { near: LocationSpec[]; onDone: (s: LocationSpec) => void; onClose: () => void }) {
  const el = useRef<HTMLDivElement>(null), map = useMap(el, 'streets');
  const [mode, setMode] = useState<'circle' | 'outline'>('circle'), [center, setCenter] = useState<[number, number] | null>(null), [miles, setMiles] = useState(5), [pts, setPts] = useState<[number, number][]>([]), [name, setName] = useState('');
  const modeRef = useRef(mode), layer = useRef<L.LayerGroup | null>(null);
  modeRef.current = mode;
  useEffect(() => {
    const m = map.current!;
    m.on('click', (e) => { const p: [number, number] = [e.latlng.lat, e.latlng.lng]; if (modeRef.current === 'circle') setCenter(p); else setPts((x) => [...x, p]); });
    void Promise.all(near.slice(0, 6).map(boundary)).then((all) => {
      if (!map.current) return;
      const g = L.featureGroup();
      for (const rings of all) if (rings) L.polygon(rings.map((r) => r.map(([x, y]) => [y, x] as [number, number])), { color: css('--muted'), weight: 1.500, dashArray: '5 4', fillOpacity: 0.03, interactive: false }).addTo(g);
      if (g.getLayers().length) { g.addTo(m); m.fitBounds(g.getBounds(), { padding: [30, 30] }); }
    });
  }, []);
  useEffect(() => {
    layer.current?.remove();
    const g = (layer.current = L.layerGroup().addTo(map.current!)), style = { color: css('--orange'), weight: 2.500, fillOpacity: 0.12, interactive: false };
    if (mode === 'circle' && center) { L.circle(center, { ...style, radius: miles * 1609.34 }).addTo(g); L.circleMarker(center, { radius: 4, color: css('--orange'), fillOpacity: 1, interactive: false }).addTo(g); }
    if (mode === 'outline') { if (pts.length > 1) L.polygon(pts, style).addTo(g); for (const p of pts) L.circleMarker(p, { radius: 5, color: css('--orange'), fillColor: '#fff', fillOpacity: 1, interactive: false }).addTo(g); }
  }, [mode, center, miles, pts]);
  const ready = mode === 'circle' ? !!center : pts.length >= 3;
  const done = () => {
    const at = (n: number) => +n.toFixed(5);
    if (mode === 'circle') onDone({ kind: 'radius', lat: at(center![0]), lng: at(center![1]), miles, label: name || `${miles} mile circle` });
    else onDone({ kind: 'polygon', points: pts.map(([a, b]) => [at(a), at(b)]), label: name || 'Drawn area' });
  };
  return <Modal wide title="Draw a search area" onClose={onClose} foot={<><input className="text" aria-label="Name for this area" placeholder="Name this area (optional)" value={name} onChange={(e) => setName(e.target.value)} /><Btn onClick={onClose}>Cancel</Btn><Btn kind="main" disabled={!ready} onClick={done}>Use this area</Btn></>}>
    <div className="drawbar"><Seg label="Shape" options={[['circle', 'Circle'], ['outline', 'Outline']]} value={mode} onChange={setMode} />
      {mode === 'circle' ? <label className="slider">Radius <input type="range" min={0.500} max={40} step={0.500} value={miles} onChange={(e) => setMiles(+e.target.value)} /> <b>{miles} mi</b></label> : <Btn small disabled={!pts.length} onClick={() => setPts(pts.slice(0, -1))}>Undo last point</Btn>}
      <span className="hint">{mode === 'circle' ? (center ? 'Click elsewhere to move the center.' : 'Click the map to place the center.') : pts.length < 3 ? 'Click to place at least three corners.' : 'Keep clicking to refine the outline.'}</span></div>
    <div className="mapwrap draw"><div ref={el} className="map" /></div>
  </Modal>;
}
