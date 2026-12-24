// Closes the plan in a box only the scraper can open (libsodium's sealed box). The site has the public half of the key; the other
// half is a repository secret. The box travels through a public GitHub issue, so it has to stand on its own.
import { blake2b } from 'blakejs';
import nacl from 'tweetnacl';

const MARK = 'HS1.';
const text = { to: (s: string) => new TextEncoder().encode(s), from: (b: Uint8Array) => new TextDecoder().decode(b) };
export const b64 = {
  to(b: Uint8Array) { let s = ''; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192)); return btoa(s).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, ''); },
  from: (s: string) => Uint8Array.from(atob(s.trim().replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0)),
};
const pipe = async (b: Uint8Array, by: CompressionStream | DecompressionStream) => new Uint8Array(await new Response(new Blob([b as BlobPart]).stream().pipeThrough(by as any)).arrayBuffer());
const nonce = (from: Uint8Array, to: Uint8Array) => { const both = new Uint8Array(64); both.set(from); both.set(to, 32); return blake2b(both, undefined, 24); };

export function newKey(): { open: string; seal: string } {
  const k = nacl.box.keyPair();
  return { open: b64.to(k.secretKey), seal: b64.to(k.publicKey) };
}
export async function seal(message: string, key: string): Promise<string> {
  const to = b64.from(key), once = nacl.box.keyPair(), box = nacl.box(await pipe(text.to(message), new CompressionStream('deflate-raw')), nonce(once.publicKey, to), to, once.secretKey);
  const out = new Uint8Array(32 + box.length);
  out.set(once.publicKey);
  out.set(box, 32);
  return MARK + b64.to(out);
}
/** The first sealed box in some text, such as the body of an issue. */
export const findSealed = (s: string | undefined): string | null => /HS1\.[\w-]{60,}/.exec(s ?? '')?.[0] ?? null;
export async function unseal(sealed: string, key: string): Promise<string | null> {
  try {
    const b = b64.from(sealed.slice(MARK.length)), mine = nacl.box.keyPair.fromSecretKey(b64.from(key)), from = b.subarray(0, 32);
    const plain = nacl.box.open(b.subarray(32), nonce(from, mine.publicKey), from, mine.secretKey);
    return plain && text.from(await pipe(plain, new DecompressionStream('deflate-raw')));
  } catch { return null; }
}
