// Preload that swaps in the same files the GitHub Pages build does, so the browser half can be tested in Node.
import { registerHooks } from 'node:module';

const root = new URL('../', import.meta.url), cloud = (f) => new URL(`web/src/cloud/${f}`, root).href;
const packages = { 'node:sqlite': 'sqlite.ts', express: 'express.ts' };
for (const m of ['node:fs', 'node:path', 'node:zlib', 'node:stream', 'node:readline', 'node:timers/promises', 'cheerio', 'nodemailer']) packages[m] = 'node.ts';
// Tests seal with a key of their own, so they can open the box again.
const testKey = 'data:text/javascript,export const PLAN_KEY = process.env.TEST_PLAN_KEY ?? "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"';
const testLogin = 'data:text/javascript,export const LOGIN = JSON.parse(process.env.TEST_LOGIN ?? "null")';
const own = new Map(['http', 'runner', 'scheduler', 'bus'].map((m) => [new URL(`server/lib/${m}.ts`, root).href, cloud(`${m}.ts`)]));
const ours = (u) => u?.startsWith(root.href) && !u.includes('/node_modules/') && !u.includes('/test/');

registerHooks({
  resolve(spec, ctx, next) {
    if (packages[spec] && ours(ctx.parentURL)) return { url: cloud(packages[spec]), shortCircuit: true };
    if (spec.endsWith('/shared/login.ts')) return { url: testLogin, shortCircuit: true };
    if (spec.endsWith('/shared/key.ts')) return { url: testKey, shortCircuit: true };
    const r = next(spec, ctx);
    return own.has(r.url) ? { ...r, url: own.get(r.url) } : r;
  },
  load(url, ctx, next) {
    const r = next(url, ctx);
    return ours(url) && url.includes('/cloud/') && url.endsWith('.ts') ? { ...r, source: String(r.source).replaceAll('import.meta.env', '({ BASE_URL: "/site/", VITE_REPO: "owner/site" })') } : r;
  },
});
