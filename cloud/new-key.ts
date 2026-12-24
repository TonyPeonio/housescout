// Makes the pair of keys the site and the scraper share. The public half goes into shared/key.ts. The private half is only printed, for
//   node cloud/new-key.ts | gh secret set HOUSESCOUT_KEY
// To replace both, run it again, push shared/key.ts, and press Scrape now so the scraper gets your searches again.
import fs from 'node:fs';
import path from 'node:path';
import { newKey } from '../shared/seal.ts';

if (process.stdout.isTTY) { console.error('Pipe this into "gh secret set HOUSESCOUT_KEY". The private half should not be shown on a screen.'); process.exit(1); }
const k = newKey();
fs.writeFileSync(path.join(import.meta.dirname, '../shared/key.ts'), `/** The site seals your searches with this. Only the scraper can open them. Made by cloud/new-key.ts. */\nexport const PLAN_KEY = '${k.seal}';\n`);
process.stdout.write(k.open);
