import { DEFAULT_ASSUMPTIONS, DEFAULT_REHAB_RATES } from '../../shared/finance.ts';
import { DEFAULT_COST_BOOK } from '../../shared/rehab.ts';
import type { Assumptions, CostItem, RehabRates } from '../../shared/types.ts';
import { get, run } from './db.ts';

export interface Settings {
  schedule: { enabled: boolean; times: string[]; days: number[]; catchUp: boolean };
  sources: Record<string, boolean>;
  scrape: { maxPages: number; maxDetails: number; maxMinutes: number; compHeadroom: number; staleDays: number };
  assumptions: Assumptions;
  rehabRates: RehabRates;
  costBook: CostItem[];
  notify: {
    email: { enabled: boolean; host: string; port: number; user: string; pass: string; from: string; to: string; /** Which scrapes send the summary. */ when: 'every' | 'scheduled' | 'daily' };
    ntfy: { enabled: boolean; server: string; topic: string };
    webhook: { enabled: boolean; url: string };
    onlyWhenNew: boolean;
  };
  rentcastKey: string;
  favoriteDropPct: number;
}

export const DEFAULTS: Settings = {
  schedule: { enabled: true, times: ['06:30', '17:30'], days: [0, 1, 2, 3, 4, 5, 6], catchUp: true },
  sources: {},
  // compHeadroom: search up to 2.5x the max price so renovated neighbours are on file as comps.
  scrape: { maxPages: 300, maxDetails: 200, maxMinutes: 25, compHeadroom: 2.5, staleDays: 8 },
  assumptions: DEFAULT_ASSUMPTIONS,
  rehabRates: DEFAULT_REHAB_RATES,
  costBook: DEFAULT_COST_BOOK,
  notify: {
    email: { enabled: false, host: '', port: 587, user: '', pass: '', from: '', to: '', when: 'every' },
    ntfy: { enabled: false, server: 'https://ntfy.sh', topic: '' },
    webhook: { enabled: false, url: '' },
    onlyWhenNew: true,
  },
  rentcastKey: '',
  favoriteDropPct: 0,
};

const plain = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
function merge<T>(base: T, over: any): T {
  if (!plain(base) || !plain(over)) return over === undefined ? base : over;
  const out: any = { ...base };
  for (const k of Object.keys(over)) if (over[k] !== undefined) out[k] = merge(out[k], over[k]);
  return out;
}

let cached: Settings | null = null;
export function settings(): Settings {
  if (!cached) cached = merge(DEFAULTS, JSON.parse(get<{ value: string }>('SELECT value FROM settings WHERE key = ?', 'app')?.value ?? '{}'));
  return cached;
}
export function saveSettings(patch: any): Settings {
  const next = merge(settings(), patch);
  run('INSERT OR REPLACE INTO settings(key, value) VALUES (?, ?)', 'app', JSON.stringify(next));
  return (cached = next);
}

const SECRET = '••••••••';
/** Secrets never leave the server; the browser sees only whether one is set. */
export function publicSettings(): Settings {
  const s = structuredClone(settings());
  if (s.notify.email.pass) s.notify.email.pass = SECRET;
  if (s.rentcastKey) s.rentcastKey = SECRET;
  return s;
}
export function acceptSettings(patch: any): Settings {
  if (patch?.notify?.email?.pass === SECRET) delete patch.notify.email.pass;
  if (patch?.rentcastKey === SECRET) delete patch.rentcastKey;
  return saveSettings(patch);
}

export const kv = {
  get: <T>(key: string): T | null => { const r = get<{ value: string }>('SELECT value FROM settings WHERE key = ?', key); return r ? JSON.parse(r.value) : null; },
  set: (key: string, v: unknown) => { run('INSERT OR REPLACE INTO settings(key, value) VALUES (?, ?)', key, JSON.stringify(v)); },
};
