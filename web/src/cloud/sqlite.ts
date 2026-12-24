// Stands in for node:sqlite: the same few calls, answered by SQLite's official WebAssembly build with the listings held in memory.
import { files } from './files.ts';

export type SQLInputValue = null | number | bigint | string | Uint8Array;

export class DatabaseSync {
  private db: any;
  constructor() {
    const s = files.sqlite3, b = files.db;
    this.db = new s.oo1.DB(':memory:', 'c');
    if (!b) return;
    const at = s.wasm.allocFromTypedArray(b), { SQLITE_DESERIALIZE_FREEONCLOSE: free, SQLITE_DESERIALIZE_RESIZEABLE: grow } = s.capi;
    this.db.checkRc(s.capi.sqlite3_deserialize(this.db.pointer, 'main', at, b.length, b.length, free | grow));
    files.db = null; // SQLite has its own copy now
  }
  exec(sql: string) { this.db.exec(sql); }
  close() { this.db.close(); }
  prepare(sql: string) {
    const db = this.db, st = db.prepare(sql), names: string[] = st.columnCount ? st.getColumnNames() : [];
    const begin = (a: SQLInputValue[]) => { st.reset(true); if (a.length) st.bind(a); };
    const row = () => { const v = st.get([]), o: any = {}; for (let i = 0; i < names.length; i++) o[names[i]] = v[i]; return o; };
    return {
      all: (...a: SQLInputValue[]) => { begin(a); const out: any[] = []; while (st.step()) out.push(row()); st.reset(); return out; },
      get: (...a: SQLInputValue[]) => { begin(a); const r = st.step() ? row() : undefined; st.reset(); return r; },
      run: (...a: SQLInputValue[]) => { begin(a); while (st.step()); st.reset(); return { changes: db.changes(), lastInsertRowid: Number(files.sqlite3.capi.sqlite3_last_insert_rowid(db.pointer)) }; },
    };
  }
}
