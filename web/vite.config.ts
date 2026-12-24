import fs from 'node:fs';
import path from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig, normalizePath, type Plugin } from 'vite';

const here = import.meta.dirname, cloud = (f: string) => normalizePath(path.join(here, 'src/cloud', f));

/** For GitHub Pages: server code runs in the page, with these files in place of the parts that need a computer. */
function inBrowser(): Plugin {
  const packages: Record<string, string> = { 'node:sqlite': 'sqlite.ts', express: 'express.ts' };
  for (const m of ['node:fs', 'node:path', 'node:zlib', 'node:stream', 'node:readline', 'node:timers/promises', 'cheerio', 'nodemailer']) packages[m] = 'node.ts';
  const own = new Map(['http', 'runner', 'scheduler', 'bus'].map((m) => [normalizePath(path.join(here, `../server/lib/${m}.ts`)), cloud(`${m}.ts`)]));
  return {
    name: 'server-in-browser', enforce: 'pre',
    async resolveId(id, from, o) {
      if (packages[id]) return cloud(packages[id]);
      if (!id.endsWith('.ts') || !from) return;
      const r = await this.resolve(id, from, { ...o, skipSelf: true });
      return r && own.get(normalizePath(r.id));
    },
    transformIndexHtml: (html) => html.replace('<title>', '<meta name="robots" content="noindex">\n  <title>'),
    // Page addresses such as /favorites are not files. GitHub answers those with 404.html, which is the same app.
    closeBundle() { const d = path.join(here, 'dist-pages'); if (fs.existsSync(path.join(d, 'index.html'))) fs.copyFileSync(path.join(d, 'index.html'), path.join(d, '404.html')); },
  };
}

export default defineConfig(({ mode }) => {
  const pages = mode === 'pages';
  return {
    base: pages ? process.env.VITE_BASE ?? '/housescout/' : '/',
    plugins: [...(pages ? [inBrowser()] : []), react()],
    define: { __CLOUD__: String(pages), ...(pages && { 'process.env.HOUSESCOUT_DATA': 'undefined' }) },
    server: { port: 5173, proxy: { '/api': { target: `http://localhost:${process.env.API_PORT ?? 4310}`, changeOrigin: true } } },
    build: { outDir: pages ? 'dist-pages' : 'dist', emptyOutDir: true, chunkSizeWarningLimit: 900 },
  };
});
