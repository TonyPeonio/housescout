import type { LocationSpec, PropType } from '../../shared/types.ts';
import type { RawListing } from '../lib/normalize.ts';

/** One unit of work: everything a source has for one area. */
export interface Target {
  scope: string; label: string; spec: LocationSpec;
  priceMin?: number; priceMax?: number; types?: PropType[];
}
export interface Ctx { signal: AbortSignal; maxPages: number; /** Counts a page read, out of `of` for this area where the site says. */ page: (of?: number) => void }

/** `complete` is false when a cap or an odd page cut the sweep short, so absent listings must not be called gone. */
export interface SweepEnd { complete: boolean; note?: string }

export interface Source {
  id: string; name: string; kind: 'mls' | 'bank' | 'auction' | 'owner'; home: string; about: string;
  /** The site itself answers slowly. Listing pages are opened without waiting for it. */
  slow?: boolean;
  /** Results start with the newest, so meeting known homes means the rest are known too. */
  newestFirst?: boolean;
  /** Splits a location into this source's own units: a page per city, ZIP or state. */
  targets(spec: LocationSpec): Omit<Target, 'priceMin' | 'priceMax' | 'types'>[];
  sweep(t: Target, ctx: Ctx): AsyncGenerator<RawListing[], SweepEnd>;
  /** Reads one listing's own page. Returns null when the page is gone. */
  detail?(url: string, signal?: AbortSignal): Promise<RawListing | null>;
}
