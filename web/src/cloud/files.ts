// Bytes the server code expects to find on disk. They are downloaded before any of that code loads.
/** Where newer listings can be found before the site itself has them: `{ sha, at }`, kept in the browser. */
export const FRESH = 'housescout.fresh';
export const files: { sqlite3: any; db: Uint8Array | null; geo: string } = { sqlite3: null, db: null, geo: '' };
