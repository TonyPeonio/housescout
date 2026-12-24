import { coldwell, weichert } from './mls.ts';
import { homepath, homesteps, hubzu, servicelink, vrm, xome } from './distressed.ts';
import { craigslist } from './craigslist.ts';
import type { Source } from './types.ts';

export const SOURCES: Source[] = [coldwell, weichert, homepath, homesteps, vrm, xome, hubzu, servicelink, craigslist];
export const sourceById = new Map(SOURCES.map((s) => [s.id, s]));

/** When several sites list the same house, the price shown comes from the first of these that has it. */
export const PRICE_ORDER = ['coldwell', 'weichert', 'homepath', 'homesteps', 'vrm', 'hubzu', 'xome', 'servicelink', 'craigslist', 'manual'];
