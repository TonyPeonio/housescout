// Signing in with the site's password, and what that allows: starting and stopping scrapes. The browser keeps the opened key in a form
// that can sign requests but can't be copied out, so a visit after the first needs no password.
import { badge, signer, unlock, type Login } from '../../../shared/lock.ts';
import { LOGIN } from '../../../shared/login.ts';
import { repo } from './github.ts';

const login = LOGIN as Login | null, OVER = "This site's sign-in no longer works. Whoever set the site up needs to run the setup again.";
let key: CryptoKey | null = null, token = { value: '', until: 0 }, opening: Promise<void> | null = null;

/** One request to the browser's own storage. In a private window there may be none, and the sign-in then lasts until the page closes. */
const keep = <T>(f: (s: IDBObjectStore) => IDBRequest<T>) => new Promise<T | null>((ok) => {
  try {
    const o = indexedDB.open('housescout', 1);
    o.onupgradeneeded = () => o.result.createObjectStore('login');
    o.onerror = () => ok(null);
    o.onsuccess = () => {
      try { const r = f(o.result.transaction('login', 'readwrite').objectStore('login')); r.onsuccess = () => { ok(r.result); o.result.close(); }; r.onerror = () => ok(null); } catch { ok(null); }
    };
  } catch { ok(null); }
});

/** 'in' or 'out', or null if the site has no password. */
export async function state(): Promise<'in' | 'out' | null> {
  if (!login) return null;
  await (opening ??= keep<{ app: string; key: CryptoKey } | undefined>((s) => s.get('key')).then((k) => { if (k?.app === login.app) key = k.key; }));
  return key ? 'in' : 'out';
}
export async function signIn(password: string) {
  if (!login) throw new Error('This site has no password yet.');
  const opened = await unlock(login, password);
  if (!opened) throw new Error("That password isn't right.");
  key = await signer(opened);
  opening = Promise.resolve();
  await keep((s) => s.put({ app: login.app, key }, 'key'));
}
export async function signOut() {
  key = null;
  token = { value: '', until: 0 };
  await keep((s) => s.delete('key'));
}

async function call(path: string, auth: string, body: object): Promise<any> {
  let r: Response;
  try { r = await fetch(`https://api.github.com${path}`, { method: 'POST', headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${auth}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(20_000) }); }
  catch { throw new Error("GitHub can't be reached. Check your connection and try again."); }
  if (r.ok) return r.json().catch(() => null);
  if (r.status === 429 || r.status >= 500 || r.headers.get('x-ratelimit-remaining') === '0') throw new Error('GitHub is having trouble. Try again in a few minutes.');
  if (r.status === 409) throw new Error('That scrape has already finished.');
  throw new Error(r.status === 422 ? "GitHub didn't accept that. Reload the page and try again." : OVER);
}
/** GitHub turns away a badge made on a computer whose clock is off, so a clock that is gets corrected by the site's own. */
async function clock(): Promise<number> {
  const d = await fetch(`${import.meta.env.BASE_URL}data/meta.json?t=${Date.now()}`, { method: 'HEAD', cache: 'no-store' }).then((r) => Date.parse(r.headers.get('date') ?? '')).catch(() => NaN);
  return Math.abs(d - Date.now()) > 30_000 ? d : Date.now();
}
async function access(): Promise<string> {
  if (!login || (await state()) !== 'in') throw new Error('Sign in first.');
  if (token.until < Date.now()) {
    const t = await call(`/app/installations/${login.install}/access_tokens`, await badge(login.app, key!, await clock()), { repositories: [repo.split('/')[1]], permissions: { actions: 'write' } });
    // GitHub's last an hour.
    token = { value: t.token, until: Date.now() + 50 * 60_000 };
  }
  return token.value;
}

export async function start(sealed: string, fast: boolean) {
  if (sealed.length > 60_000) throw new Error('Your searches and favorites are too big to send. Remove some drawn areas or old favorites and try again.');
  await call(`/repos/${repo}/actions/workflows/scrape.yml/dispatches`, await access(), { ref: 'main', inputs: { fast: String(fast), searches: sealed } });
}
export const stop = async (run: number) => { await call(`/repos/${repo}/actions/runs/${run}/cancel`, await access(), {}); };
