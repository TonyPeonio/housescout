// The site's line to GitHub: public files, and the searches sealed for the scraper. account.ts starts scrapes for people who know the
// site's password. On a site without one, Scrape now links to a ready-made issue instead, for someone signed in to GitHub.
import { PLAN_KEY } from '../../../shared/key.ts';
import { SLOT, type Live, type Plan } from '../../../shared/plan.ts';
import { seal } from '../../../shared/seal.ts';

export const repo: string = import.meta.env.VITE_REPO || `${location.hostname.split('.')[0]}/${import.meta.env.BASE_URL.replaceAll('/', '')}`;
export const workflowUrl = `https://github.com/${repo}/actions/workflows/scrape.yml`;
export const raw = (ref: string, file: string) => `https://raw.githubusercontent.com/${repo}/${ref}/${file}`;

/** Longer links than this get refused on the way. */
const LONGEST = 7000;
/** The sealed searches, and the link behind Scrape now for sites without a password. If the searches don't fit in a link, `paste` is what to put on the clipboard instead. */
export async function ask(plan: Plan): Promise<{ box: string; link: string; paste: string | null }> {
  const box = await seal(JSON.stringify(plan), PLAN_KEY);
  const link = (body: string) => `https://github.com/${repo}/issues/new?title=${encodeURIComponent('Scrape now')}&body=${encodeURIComponent(body)}`;
  const full = link(`Press **Create** to start. Then go back to HouseScout to watch it run.\n\nBelow are your searches and favorites, encrypted so that only the scraper can read them.\n\n\`\`\`\n${box}\n\`\`\``);
  return full.length <= LONGEST ? { box, link: full, paste: null } : { box, link: link('Paste here (HouseScout has already copied your searches, encrypted), then press Create.\n\n'), paste: box };
}

/** The progress of the scrape running now, `null` if none is, or an error if GitHub can't be reached. */
export async function live(at = Date.now()): Promise<Live | null> {
  const r = await fetch(raw('progress', `${Math.floor(at / 1000 / SLOT)}.json`), { cache: 'no-store', signal: AbortSignal.timeout(15_000) });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`GitHub answered ${r.status}`);
  return r.json();
}
