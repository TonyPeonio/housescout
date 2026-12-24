// What the website hands to the scraper on GitHub. It travels as an encrypted repository secret, because the repository is public.
import type { Assumptions, RehabRates, SavedSearch } from './types.ts';

/** When .github/workflows/scrape.yml runs. A test keeps the two in step. */
export const TIMES_UTC = ['01:23', '14:23'];

export interface Watched {
  key: string; address: string; unit: string | null; city: string; state: string; zip: string;
  favorite: boolean; stage: string | null; targetPrice: number | null;
}
export interface Plan {
  v: 1;
  searches: Pick<SavedSearch, 'name' | 'strategy' | 'active' | 'color' | 'criteria' | 'notify'>[];
  watch: Watched[];
  settings: {
    sources?: Record<string, boolean>; favoriteDropPct?: number; assumptions?: Assumptions; rehabRates?: RehabRates;
    scrape?: Record<string, number>;
    notify?: { ntfy?: { enabled: boolean; server: string; topic: string }; webhook?: { enabled: boolean; url: string }; onlyWhenNew?: boolean };
  };
}

/** Published beside the listings. Everyone can read it, so it holds nothing about what the owner saved. */
export interface Meta {
  at: string; status: string; homes: number; bytes: number;
  /** Areas the last scrape covered, so the site can say which places are still to come. */
  areas: string[];
  /** Fingerprint of the money settings behind the published numbers. */
  numbers: string;
}

export function fingerprint(v: unknown): string {
  const s = JSON.stringify(v, (_k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x));
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(36);
}
