// The site's line to GitHub: hands the scraper its instructions as an encrypted secret, starts and stops scrapes, and watches them run.
// The token is typed in by the owner, kept in this browser, and sent only to api.github.com.
import { blake2b } from 'blakejs';
import nacl from 'tweetnacl';
import type { Plan } from '../../../shared/plan.ts';

const KEY = 'housescout.token', WORKFLOW = 'scrape.yml';
export const repo: string = import.meta.env.VITE_REPO || `${location.hostname.split('.')[0]}/${import.meta.env.BASE_URL.replaceAll('/', '')}`;
export const workflowUrl = `https://github.com/${repo}/actions/workflows/${WORKFLOW}`;
export const connected = () => !!localStorage.getItem(KEY);
export const disconnect = () => localStorage.removeItem(KEY);

async function call(path: string, init: RequestInit = {}, token = localStorage.getItem(KEY)): Promise<any> {
  let r: Response;
  try { r = await fetch(`https://api.github.com/repos/${repo}${path}`, { ...init, cache: 'no-store', headers: { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', ...(token && { Authorization: `Bearer ${token}` }) }, signal: AbortSignal.timeout(20000) }); }
  catch { throw new Error('Could not reach GitHub. Check your connection.'); }
  if (r.ok) return r.status === 204 || r.status === 201 ? null : r.json();
  if (r.status === 401) throw new Error('GitHub no longer accepts the saved token. Make a new one in Settings.');
  if (r.status === 403 && r.headers.get('x-ratelimit-remaining') === '0') throw new Error('GitHub asked for a pause. Try again in an hour, or connect a token in Settings.');
  if (r.status === 403 || r.status === 404) throw new Error(`The token can't do this. It needs access to ${repo} with "Actions" and "Secrets" set to read and write.`);
  throw new Error(`GitHub answered ${r.status}`);
}

/** Saves the token once it has proved it can reach the repository's secrets. */
export async function connect(token: string) {
  const t = token.trim();
  if (!/^(github_pat_|gh[a-z]_)\w+$/.test(t)) throw new Error('That does not look like a GitHub token. It starts with github_pat_.');
  await call('/actions/secrets/public-key', {}, t);
  localStorage.setItem(KEY, t);
}

const b64 = { to: (b: Uint8Array) => btoa(String.fromCharCode(...b)), from: (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0)) };
/** GitHub's sealed box: only the repository's private key, which GitHub holds, can open it. */
export function seal(text: string, publicKey: string): string {
  const to = b64.from(publicKey), pair = nacl.box.keyPair(), both = new Uint8Array(64);
  both.set(pair.publicKey); both.set(to, 32);
  const box = nacl.box(new TextEncoder().encode(text), blake2b(both, undefined, 24), to, pair.secretKey), out = new Uint8Array(32 + box.length);
  out.set(pair.publicKey); out.set(box, 32);
  let s = '';
  for (let i = 0; i < out.length; i += 8192) s += String.fromCharCode(...out.subarray(i, i + 8192));
  return btoa(s);
}
export async function sendPlan(plan: Plan) {
  const text = JSON.stringify(plan);
  if (new TextEncoder().encode(text).length > 47_000) throw new Error('Your searches and favorites are too large to send to GitHub. Remove some drawn areas or old favorites.');
  const k = await call('/actions/secrets/public-key');
  await call('/actions/secrets/HOUSESCOUT_PLAN', { method: 'PUT', body: JSON.stringify({ encrypted_value: seal(text, k.key), key_id: k.key_id }) });
}

export const start = () => call(`/actions/workflows/${WORKFLOW}/dispatches`, { method: 'POST', body: JSON.stringify({ ref: 'main' }) });
export const stop = (id: number) => call(`/actions/runs/${id}/cancel`, { method: 'POST' });

export interface GitRun { id: number; status: string; conclusion: string | null; event: string; run_started_at: string; html_url: string }
/** The newest scrape. Rebuilds after a code change are left out. */
export async function latest(): Promise<GitRun | null> {
  const j = await call(`/actions/workflows/${WORKFLOW}/runs?per_page=12`);
  return j.workflow_runs.find((r: GitRun) => r.event !== 'push') ?? null;
}
