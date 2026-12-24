import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

export const DATA_DIR = path.resolve(process.env.HOUSESCOUT_DATA ?? 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });
export const DB_PATH = path.join(DATA_DIR, 'housescout.db');

export const db = new DatabaseSync(DB_PATH);
db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;`);

db.exec(`
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS searches (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, strategy TEXT NOT NULL DEFAULT 'either', active INTEGER NOT NULL DEFAULT 1,
  color TEXT NOT NULL DEFAULT '#1f5fbf', criteria TEXT NOT NULL, notify TEXT NOT NULL,
  created_at TEXT NOT NULL, last_run_at TEXT
);

CREATE TABLE IF NOT EXISTS properties (
  id INTEGER PRIMARY KEY, addr_key TEXT NOT NULL UNIQUE,
  address TEXT NOT NULL, unit TEXT, city TEXT NOT NULL DEFAULT '', state TEXT NOT NULL DEFAULT '', zip TEXT NOT NULL DEFAULT '', county TEXT,
  lat REAL, lng REAL, type TEXT NOT NULL DEFAULT 'house', units INTEGER NOT NULL DEFAULT 1,
  beds REAL, baths REAL, sqft REAL, lot_acres REAL, year_built INTEGER, stories REAL, garage REAL, basement TEXT,
  hoa_monthly REAL, taxes_annual REAL, parcel TEXT,
  sale_type TEXT NOT NULL DEFAULT 'standard', status TEXT NOT NULL DEFAULT 'active',
  price REAL, price_kind TEXT NOT NULL DEFAULT 'list', orig_price REAL, price_source TEXT,
  list_date TEXT, dom_base INTEGER, dom_base_at TEXT, auction_date TEXT, occupancy TEXT,
  description TEXT, photos TEXT NOT NULL DEFAULT '[]', features TEXT NOT NULL DEFAULT '{}',
  first_seen TEXT NOT NULL, last_seen TEXT NOT NULL, detail_at TEXT,
  price_cuts INTEGER NOT NULL DEFAULT 0, last_price_change_at TEXT, last_price_delta REAL,
  grade TEXT, condition_score REAL, signals TEXT NOT NULL DEFAULT '[]', stated_rent REAL,
  metrics TEXT, flood TEXT, remarks TEXT
);
CREATE INDEX IF NOT EXISTS ix_prop_zip ON properties(zip);

CREATE TABLE IF NOT EXISTS listings (
  id INTEGER PRIMARY KEY, property_id INTEGER NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  source TEXT NOT NULL, source_id TEXT NOT NULL, url TEXT, price REAL, price_kind TEXT NOT NULL DEFAULT 'list', status TEXT NOT NULL,
  sale_type TEXT NOT NULL DEFAULT 'standard', agent TEXT, mls_id TEXT,
  first_seen TEXT NOT NULL, last_seen TEXT NOT NULL, missed INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1, scope TEXT,
  UNIQUE(source, source_id)
);
CREATE INDEX IF NOT EXISTS ix_list_prop ON listings(property_id);
CREATE INDEX IF NOT EXISTS ix_list_scope ON listings(source, scope);

CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY, property_id INTEGER NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  at TEXT NOT NULL, type TEXT NOT NULL, old TEXT, new TEXT, source TEXT
);
CREATE INDEX IF NOT EXISTS ix_event_prop ON events(property_id, at);

CREATE TABLE IF NOT EXISTS tracking (
  property_id INTEGER PRIMARY KEY REFERENCES properties(id) ON DELETE CASCADE,
  favorite INTEGER NOT NULL DEFAULT 0, favorited_at TEXT, favorite_price REAL, target_price REAL,
  stage TEXT, stage_at TEXT, rating INTEGER, hidden INTEGER NOT NULL DEFAULT 0, tags TEXT NOT NULL DEFAULT '[]', seen_at TEXT,
  overrides TEXT NOT NULL DEFAULT '{}', rehab_plan TEXT
);

CREATE TABLE IF NOT EXISTS matches (
  search_id INTEGER NOT NULL REFERENCES searches(id) ON DELETE CASCADE,
  property_id INTEGER NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  first_at TEXT NOT NULL, current INTEGER NOT NULL DEFAULT 1, PRIMARY KEY(search_id, property_id)
);

CREATE TABLE IF NOT EXISTS notes (
  id INTEGER PRIMARY KEY, property_id INTEGER NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  at TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'note', body TEXT NOT NULL, amount REAL
);

CREATE TABLE IF NOT EXISTS comps (
  id INTEGER PRIMARY KEY, property_id INTEGER REFERENCES properties(id) ON DELETE CASCADE,
  address TEXT NOT NULL, city TEXT, state TEXT, zip TEXT, lat REAL, lng REAL, price REAL NOT NULL, sqft REAL, beds REAL, baths REAL,
  year_built INTEGER, type TEXT, sold_date TEXT, source TEXT NOT NULL, note TEXT, UNIQUE(address, zip, sold_date, source)
);

CREATE TABLE IF NOT EXISTS alerts (
  id INTEGER PRIMARY KEY, at TEXT NOT NULL, type TEXT NOT NULL, property_id INTEGER REFERENCES properties(id) ON DELETE CASCADE,
  search_id INTEGER REFERENCES searches(id) ON DELETE SET NULL, title TEXT NOT NULL, body TEXT NOT NULL DEFAULT '', read INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS runs (
  id INTEGER PRIMARY KEY, trigger TEXT NOT NULL, label TEXT, started_at TEXT NOT NULL, finished_at TEXT, status TEXT NOT NULL,
  found INTEGER NOT NULL DEFAULT 0, added INTEGER NOT NULL DEFAULT 0, changed INTEGER NOT NULL DEFAULT 0, gone INTEGER NOT NULL DEFAULT 0, matched INTEGER NOT NULL DEFAULT 0,
  steps TEXT NOT NULL DEFAULT '[]'
);

CREATE TABLE IF NOT EXISTS zip_market (
  zip TEXT PRIMARY KEY, city TEXT, state TEXT, metro TEXT, county TEXT,
  value REAL, value_top REAL, value_1y REAL, value_3y REAL, value_5y REAL, rent REAL, rent_1y REAL, series TEXT, month TEXT
);
CREATE TABLE IF NOT EXISTS shapes (key TEXT PRIMARY KEY, geojson TEXT NOT NULL, at TEXT NOT NULL);
`);

// Added after the first release.
if (!db.prepare('PRAGMA table_info(properties)').all().some((c) => c.name === 'remarks')) db.exec('ALTER TABLE properties ADD COLUMN remarks TEXT');

const cache = new Map<string, ReturnType<typeof db.prepare>>();
const prep = (sql: string) => {
  let s = cache.get(sql);
  if (!s) cache.set(sql, (s = db.prepare(sql)));
  return s;
};
type P = SQLInputValue | undefined | boolean;
const clean = (ps: P[]): SQLInputValue[] => ps.map((p) => (p === undefined ? null : typeof p === 'boolean' ? Number(p) : p));

export const all = <T = any>(sql: string, ...ps: P[]) => prep(sql).all(...clean(ps)) as T[];
export const get = <T = any>(sql: string, ...ps: P[]) => prep(sql).get(...clean(ps)) as T | undefined;
export const run = (sql: string, ...ps: P[]) => prep(sql).run(...clean(ps));

export function tx<T>(fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
}

export const now = () => new Date().toISOString();
