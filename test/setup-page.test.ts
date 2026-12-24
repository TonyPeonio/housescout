// The owner's one-time setup, walked through against a stand-in for GitHub.
import assert from 'node:assert/strict';
import { createPublicKey, generateKeyPairSync, verify } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, test } from 'node:test';
import { setup, type Mailbox, type Work } from '../cloud/setup.ts';
import { makePassword, unlock, type Login } from '../shared/lock.ts';

const open: http.Server[] = [];
after(() => open.forEach((s) => { s.close(); s.closeAllConnections(); }));
const listen = (s: http.Server) => new Promise<string>((ok) => { open.push(s); s.listen(0, '127.0.0.1', () => ok(`http://localhost:${(s.address() as AddressInfo).port}`)); });

const pem = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs1', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
const isApp = (auth = '') => { const [h, b, s] = auth.replace('Bearer ', '').split('.'); return !!s && verify('RSA-SHA256', Buffer.from(`${h}.${b}`), createPublicKey(pem.publicKey), Buffer.from(s, 'base64url')); };

async function start(over: Partial<Work> = {}) {
  const hub = { installed: false, repos: ['Owner/site', 'Owner/other'] }, saved: { login: Login | null; mail: Mailbox | null }[] = [];
  let done = 0;
  const api = await listen(http.createServer((req, res) => {
    const say = (v: unknown, status = 200) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(v)); };
    if (req.url === '/app-manifests/abc/conversions') return say({ client_id: 'Iv1.new', slug: 'housescout-1a2b3c', pem: pem.privateKey }, 201);
    if (req.url === '/installation/repositories') return say({ repositories: hub.repos.map((full_name) => ({ full_name })) });
    if (!isApp(req.headers.authorization)) return say({}, 401);
    if (req.url === '/app/installations') return say(hub.installed ? [{ id: 9, account: { login: 'Owner' }, repository_selection: 'selected' }] : []);
    return say({ token: 't' }, 201);
  }));
  const at = await listen(setup({ repo: 'Owner/site', web: 'https://hub.test', api, before: null, checkMail: async (m) => { if (m.password !== 'goodpass') throw Object.assign(new Error(), { code: 'EAUTH' }); }, save: async (login, mail) => { saved.push({ login, mail }); }, done: () => { done++; }, ...over }));
  const see = async (p: string, form?: Record<string, string>) => { const r = await fetch(at + p, { redirect: 'manual', ...(form && { method: 'POST', body: new URLSearchParams(form) }) }); return { status: r.status, html: await r.text(), to: r.headers.get('location') }; };
  const mark = /name="mark" value="(\w+)"/.exec((await see('/')).html)![1];
  return { at, hub, saved, see, mark, done: () => done };
}
const blank = { address: '', mailpass: '', to: '', host: '' };

test('the setup makes an app that can only start scrapes, and locks its key with the password', async () => {
  const s = await start(), suggested = /name="password"[^>]*value="([^"]+)"/.exec((await s.see('/')).html)![1];
  assert.match(suggested, /^([a-z]{4}-){3}[a-z]{4}$/);
  assert.notEqual(makePassword(), makePassword());

  const first = await s.see('/start', { ...blank, mark: s.mark, password: suggested, address: 'me@gmail.com', mailpass: 'good pass', to: 'kim@example.test' });
  const wants = JSON.parse(/name="manifest" value="([^"]+)"/.exec(first.html)![1].replaceAll('&#34;', '"').replaceAll('&#38;', '&'));
  assert.deepEqual([wants.default_permissions, wants.public, wants.hook_attributes.active, wants.redirect_url], [{ actions: 'write' }, false, false, `${s.at}/made`]);
  assert.ok(wants.name.length <= 34 && first.html.includes(`https://hub.test/settings/apps/new?state=${s.mark}`));

  assert.equal((await s.see('/made?code=abc&state=wrong')).status, 403);
  const made = await s.see(`/made?code=abc&state=${s.mark}`);
  assert.deepEqual([made.status, made.to], [303, 'https://hub.test/apps/housescout-1a2b3c/installations/new']);
  assert.match((await s.see('/wait')).html, /Now install it/);
  s.hub.installed = true;
  assert.match((await s.see('/wait')).html, /Only this repository/);
  assert.equal(s.saved.length, 0);
  s.hub.repos = ['Owner/site'];
  await s.see('/wait?installation_id=9');
  await new Promise((r) => { setTimeout(r, 50); });
  const end = (await s.see('/wait')).html;
  assert.ok(end.includes('All set') && end.includes(suggested));

  const [{ login, mail }] = s.saved;
  assert.deepEqual([login!.app, login!.install, login!.name], ['Iv1.new', 9, 'housescout-1a2b3c']);
  assert.deepEqual(mail, { address: 'me@gmail.com', password: 'goodpass', to: 'kim@example.test', host: '' });
  assert.ok(!JSON.stringify(login).includes(suggested));
  assert.equal(await unlock(login!, 'something else'), null);
  assert.equal((await unlock(login!, suggested))![0], 0x30, 'a key in the form browsers read');
});

test('the setup explains what is wrong and lets only its own page send the form', async () => {
  const s = await start(), send = async (x: object) => (await s.see('/start', { ...blank, mark: s.mark, password: 'long enough', ...x })).html;
  assert.match(await send({ password: 'short' }), /at least 10/);
  assert.match(await send({ address: 'me@gmail.com' }), /both its address/);
  assert.match(await send({ address: 'me@gmail.com', mailpass: 'wrong' }), /did not accept/);
  assert.match(await send({ address: 'me@unknown.test', mailpass: 'goodpass' }), /mail server/);
  assert.equal((await s.see('/start', { ...blank, mark: 'x', password: 'long enough' })).status, 403);
  // fetch won't send another host name, so this goes by hand.
  const other = await new Promise<number>((ok) => { http.get(s.at, { headers: { host: 'evil.test' } }, (r) => { r.resume(); ok(r.statusCode!); }); });
  assert.equal(other, 403);
  assert.equal(s.saved.length, 0);
});

test('the mailbox can be changed later without a new password', async () => {
  const s = await start({ before: { app: 'a', install: 1, name: 'old', salt: '', rounds: 1, iv: '', box: '' } });
  const r = await s.see('/start', { ...blank, mark: s.mark, password: '', address: 'me@yahoo.com', mailpass: 'goodpass' });
  assert.match(r.html, /All set/);
  assert.deepEqual([s.saved[0].login, s.saved[0].mail!.address], [null, 'me@yahoo.com']);
});
