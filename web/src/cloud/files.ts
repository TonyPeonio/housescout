// Bytes the server code expects to find on disk. They are downloaded before any of that code loads.
export const files: { sqlite3: any; db: Uint8Array | null; geo: string } = { sqlite3: null, db: null, geo: '' };
