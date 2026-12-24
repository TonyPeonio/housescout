// The site's password. GitHub starts a scrape only for someone it knows, so the site has a small GitHub app of its own that may only
// run and stop this repository's scrapes. The app's key is published locked, and the password opens it in the browser.
import { b64 } from './seal.ts';

export interface Lock { salt: string; rounds: number; iv: string; box: string }
export interface Login extends Lock {
  /** The app's client id, its installation in this repository, and its name on GitHub. */
  app: string; install: number; name: string;
}
const bytes = (n: number) => crypto.getRandomValues(new Uint8Array(n));
/** Slow on purpose: anyone can download the lock and try passwords on it. */
async function opener(password: string, l: Pick<Lock, 'salt' | 'rounds'>) {
  const from = await crypto.subtle.importKey('raw', new TextEncoder().encode(password.trim().normalize('NFKC')), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: b64.from(l.salt), iterations: l.rounds }, from, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
export async function lock(key: Uint8Array<ArrayBuffer>, password: string, rounds = 1_000_000): Promise<Lock> {
  const salt = b64.to(bytes(16)), iv = bytes(12);
  return { salt, rounds, iv: b64.to(iv), box: b64.to(new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await opener(password, { salt, rounds }), key))) };
}
/** The key, or null if the password is wrong. */
export async function unlock(l: Lock, password: string): Promise<Uint8Array<ArrayBuffer> | null> {
  const k = await opener(password, l);
  try { return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64.from(l.iv) }, k, b64.from(l.box))); } catch { return null; }
}
/** A password nobody would guess that is still easy to read out and type, such as "bado-kiru-mesa-nolu". */
export function makePassword(): string {
  const pick = (s: string) => { for (;;) { const n = bytes(1)[0]; if (n < 256 - (256 % s.length)) return s[n % s.length]; } };
  return Array.from({ length: 4 }, () => pick('bdfgjkmnprstvz') + pick('aeiou') + pick('bdfgjkmnprstvz') + pick('aeiou')).join('-');
}

/** The key as something that can sign but can't be read back out. */
export const signer = (key: Uint8Array<ArrayBuffer>) => crypto.subtle.importKey('pkcs8', key, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
/** Says "I am the app" to GitHub, for the next few minutes. */
export async function badge(app: string, key: CryptoKey, at = Date.now()): Promise<string> {
  const part = (v: object) => b64.to(new TextEncoder().encode(JSON.stringify(v))), now = Math.floor(at / 1000);
  const said = `${part({ alg: 'RS256', typ: 'JWT' })}.${part({ iat: now - 60, exp: now + 480, iss: app })}`;
  return `${said}.${b64.to(new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(said))))}`;
}
