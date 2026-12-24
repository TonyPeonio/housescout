import express from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { api } from './api.ts';
import { analyze } from './lib/analyze.ts';
import { loadMarket, updateMarket, updateMortgage } from './lib/market.ts';
import { cleanUpRuns } from './lib/runner.ts';
import { startScheduler } from './lib/scheduler.ts';
import { loadStore, props } from './lib/store.ts';
import { emit } from './lib/bus.ts';

const PORT = Number(process.env.PORT ?? 4310), HOST = process.env.HOST ?? '127.0.0.1', PASSWORD = process.env.HOUSESCOUT_PASSWORD ?? '';
const local = HOST === '127.0.0.1' || HOST === 'localhost' || HOST === '::1';
if (!local && PASSWORD.length < 8) {
  console.error('To open HouseScout to other devices, set HOUSESCOUT_PASSWORD to at least 8 characters.');
  process.exit(1);
}

cleanUpRuns();
loadStore();
loadMarket();

const app = express();
app.disable('x-powered-by');
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  // Other websites open in the same browser must not be able to drive this one.
  const host = (req.headers.host ?? '').replace(/:\d+$/, '');
  if (local && !['localhost', '127.0.0.1', '[::1]'].includes(host)) { res.status(403).send('Forbidden'); return; }
  const origin = req.headers.origin;
  if (req.method !== 'GET' && req.method !== 'HEAD' && origin && new URL(origin).host !== req.headers.host && !(local && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin))) { res.status(403).json({ error: 'Blocked cross-site request' }); return; }
  if (PASSWORD) {
    const given = Buffer.from((req.headers.authorization ?? '').replace(/^Basic /, ''), 'base64').toString().split(':').slice(1).join(':');
    const hash = (s: string) => crypto.createHash('sha256').update(s).digest();
    if (!crypto.timingSafeEqual(hash(given), hash(PASSWORD))) { res.setHeader('WWW-Authenticate', 'Basic realm="HouseScout"'); res.status(401).send('Password required'); return; }
  }
  next();
});
app.use('/api', api);

const dist = path.resolve(import.meta.dirname, '../web/dist');
if (fs.existsSync(dist)) {
  app.use(express.static(dist, { index: false, maxAge: '1h' }));
  app.get(/.*/, (_req, res) => { res.setHeader('Cache-Control', 'no-cache'); res.sendFile(path.join(dist, 'index.html')); });
}

const server = app.listen(PORT, HOST, () => {
  console.log(`\n  HouseScout is running at http://localhost:${PORT}\n  Leave this window open so the twice-daily scrapes can run.\n`);
  startScheduler();
  void updateMortgage();
  // First start pulls neighbourhood values and rents in the background, then re-scores with them.
  void updateMarket().then(async () => { if (props().size) { await analyze(); emit('data', { reason: 'market' }); } });
});
server.on('error', (e: NodeJS.ErrnoException) => {
  console.error(e.code === 'EADDRINUSE' ? `Port ${PORT} is busy. HouseScout may already be running: open http://localhost:${PORT}` : e.message);
  process.exit(1);
});
