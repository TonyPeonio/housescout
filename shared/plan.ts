// What the website hands to the scraper on GitHub, and what the scraper tells the website. The repository is public, so the plan is
// sealed (see seal.ts) and the rest says nothing about what the owner saved.
import type { Assumptions, RehabRates, SavedSearch } from './types.ts';

/** When .github/workflows/scrape.yml runs. A test keeps the two in step. */
export const TIMES_UTC = ['01:23', '14:23'];

export interface Watched {
  key: string; address: string; unit: string | null; city: string; state: string; zip: string;
  favorite: boolean; stage: string | null; targetPrice: number | null;
}
export interface Plan {
  v: 1;
  /** Random. The scraper repeats it, so the site knows which version of the searches it has. */
  id?: string;
  searches: Pick<SavedSearch, 'name' | 'strategy' | 'active' | 'color' | 'criteria' | 'notify'>[];
  watch: Watched[];
  settings: {
    sources?: Record<string, boolean>; favoriteDropPct?: number; assumptions?: Assumptions; rehabRates?: RehabRates;
    scrape?: Record<string, number>;
    notify?: { ntfy?: { enabled: boolean; server: string; topic: string }; webhook?: { enabled: boolean; url: string }; email?: { enabled: boolean; to: string; when: 'every' | 'scheduled' | 'daily' }; onlyWhenNew?: boolean };
  };
}

/** Published beside the listings. Everyone can read it, so it holds nothing about what the owner saved. */
export interface Meta {
  at: string; status: string; homes: number; bytes: number;
  /** Areas the last scrape covered, so the site can say which places are still to come. */
  areas: string[];
  /** Fingerprint of the money settings behind the published numbers. */
  numbers: string;
  /** Id of the plan behind this scrape. */
  plan?: string;
  /** How the summary email went, if one is wanted: 'sent', 'no mailbox', 'refused' and so on. */
  email?: string;
}

/** Each stretch of this many seconds has its own progress file. */
export const SLOT = 20;
/** How a scrape on GitHub is going. */
export interface Live {
  run: number; url: string; state: 'running' | 'done' | 'failed' | 'stopped'; trigger: string; fast: boolean; startedAt: string; phase: string;
  /** Percent, and seconds left. */
  pct: number; left: number | null; plan: string | null;
  steps: { source: string; name: string; status: 'waiting' | 'running' | 'done' | 'partial' | 'failed' | 'skipped'; done: number; total: number; found: number; added: number; changed: number; pages: number; ms: number }[];
  found: number; added: number; changed: number; details: { done: number; total: number };
  /** Where the new listings are, once saved. */
  data?: { sha: string; at: string };
}

export function fingerprint(v: unknown): string {
  const s = JSON.stringify(v, (_k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x));
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(36);
}
