// Stands in for the handful of Node modules and packages the server code imports. Reading listing pages and sending mail only ever
// happen on GitHub, so those parts say so if something calls them here.
import { files } from './files.ts';

const notHere = (): never => { throw new Error('This only runs on the scraper'); };
export const setTimeout = (ms: number) => new Promise<void>((r) => { globalThis.setTimeout(r, ms); });
export const load = notHere;
export const Readable = { fromWeb: notHere };

export default {
  // fs
  mkdirSync() {}, rm() {}, readFileSync: () => files.geo,
  // zlib: the file was unpacked as it was downloaded
  gunzipSync: (s: string) => s,
  // path
  resolve: (...p: string[]) => p.join('/'), join: (...p: string[]) => p.join('/'),
  // readline, nodemailer
  createInterface: notHere, createTransport: notHere,
};
