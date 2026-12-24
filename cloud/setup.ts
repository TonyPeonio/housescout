// Sets up the two things only the repository's owner can: the site's password, and the mailbox the summary emails come from.
//   node cloud/setup.ts
// Opens a page on this computer. What is typed there goes to GitHub's encrypted secrets, or is used here once and not kept.
import { spawn } from 'node:child_process';
import { createPrivateKey, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import nodemailer from 'nodemailer';
import { badge, lock, makePassword, signer, type Login } from '../shared/lock.ts';
import { mailServer } from '../shared/mail.ts';

export interface Mailbox { address: string; password: string; host: string; to: string }
export interface Work {
  /** owner/name on GitHub, and where GitHub is (somewhere else in tests). */
  repo: string; web: string; api: string;
  /** The app already in use, if this is not the first time. */
  before: Login | null;
  checkMail: (m: Mailbox, at: { host: string; port: number }) => Promise<void>;
  save: (login: Login | null, mail: Mailbox | null) => Promise<void>;
  done: () => void;
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const page = (title: string, body: string, again = false) => `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width">${again ? '<meta http-equiv="refresh" content="3">' : ''}<title>${esc(title)}</title><style>
:root{color-scheme:light dark}body{font:17px/1.5 system-ui,sans-serif;max-width:620px;margin:40px auto;padding:0 20px}h1{font-size:28px;line-height:1.2}h2{font-size:19px;margin:32px 0 4px}label{display:block;font-weight:600;margin-top:14px}input{font:inherit;width:100%;box-sizing:border-box;padding:9px 11px;margin-top:4px;border:1px solid #7a8791;border-radius:6px}button,.go{display:inline-block;font:inherit;font-weight:600;margin-top:24px;padding:11px 20px;border:0;border-radius:6px;background:#1c5fa8;color:#fff;text-decoration:none;cursor:pointer}small{display:block;opacity:.8;margin-top:4px}.bad{border-left:4px solid #c0392b;padding:8px 14px}code{font-size:16px;font-weight:600}li{margin:8px 0}</style><h1>${esc(title)}</h1>${body}</html>`;

export function setup(w: Work): http.Server {
  const mark = randomBytes(16).toString('hex'), site = `https://${w.repo.split('/')[0].toLowerCase()}.github.io/${w.repo.split('/')[1]}/`;
  let password = '', mail: Mailbox | null = null, app: { id: string; name: string; key: Uint8Array<ArrayBuffer> } | null = null, saving: Promise<void> | null = null, failed = '', finished = false;

  const form = (bad = '', kept: Partial<Mailbox> = {}) => page('Set up HouseScout', `${bad && `<p class="bad" role="alert">${esc(bad)}</p>`}
<form method="post" action="/start"><input type="hidden" name="mark" value="${mark}">
<h2>Password for the site</h2><p>Whoever uses the site types this once per device. After that, Scrape now works for them without a GitHub account.</p>
<label for="p">Password</label><input id="p" name="password" autocomplete="off" spellcheck="false" value="${esc(password || (w.before ? '' : makePassword()))}"><small>${w.before ? 'Leave this empty to keep the current one. A new one signs everyone out.' : 'Keep this one or type your own, at least 10 characters. Write it down.'}</small>
<h2>Mailbox that sends the summaries</h2><p>Any mailbox of yours works, and it needs an app password, not your normal one. For Gmail, <a href="https://myaccount.google.com/apppasswords" target="_blank" rel="noreferrer">make one here</a>; 2-Step Verification has to be on. Leave both empty to skip this for now.</p>
<label for="a">Its address</label><input id="a" name="address" type="email" autocomplete="off" value="${esc(kept.address ?? '')}">
<label for="m">App password</label><input id="m" name="mailpass" type="password" autocomplete="off">
<label for="t">Send summaries to</label><input id="t" name="to" type="email" autocomplete="off" value="${esc(kept.to ?? '')}"><small>Leave this empty to keep the address already set.</small>
<label for="h">Mail server</label><input id="h" name="host" autocomplete="off" placeholder="smtp.example.com:465" value="${esc(kept.host ?? '')}"><small>Only for providers other than Gmail, Yahoo, AOL, iCloud, Fastmail, Zoho and GMX.</small>
<button>Continue</button></form>`);

  const toGitHub = (port: number) => {
    const back = `http://localhost:${port}`;
    // "actions" covers running, stopping and tidying up scrapes. It gives no access to code or secrets.
    const wants = { name: `HouseScout ${randomBytes(3).toString('hex')}`, url: site, description: 'Lets the HouseScout site start and stop scrapes.', public: false, redirect_url: `${back}/made`, setup_url: `${back}/wait`, hook_attributes: { url: site, active: false }, default_permissions: { actions: 'write' } };
    return page('Two buttons on GitHub', `<p>GitHub starts a scrape only for someone it knows. So the site gets a small GitHub app of its own, which can run and stop this repository's scrapes. It can't read or change the code or any passwords.</p>
<ol><li>On the next page, press the green <b>Create GitHub App</b> button.</li><li>On the page after that, choose <b>Only select repositories</b>, pick <b>${esc(w.repo.split('/')[1])}</b>, and press <b>Install</b>.</li></ol>
<form method="post" action="${esc(w.web)}/settings/apps/new?state=${mark}"><input type="hidden" name="manifest" value="${esc(JSON.stringify(wants))}"><button>Continue to GitHub</button></form>`);
  };

  const ask = async (route: string, auth: string | null, body?: object) => {
    const r = await fetch(w.api + route, { method: body ? 'POST' : 'GET', headers: { Accept: 'application/vnd.github+json', ...(auth && { Authorization: `Bearer ${auth}` }), ...(body && { 'Content-Type': 'application/json' }) }, body: body && JSON.stringify(body) });
    if (!r.ok) throw new Error(`GitHub answered ${r.status}. Close this page and run the setup again.`);
    return r.json() as Promise<any>;
  };
  const store = (login: Login | null) => (saving ??= w.save(login, mail).then(() => { finished = true; }, (e: Error) => { failed = e.message; }));

  /** Where things stand once the app exists. Reloads itself until the last step is done. */
  async function wait(): Promise<string> {
    if (failed) return page('That did not work', `<p class="bad" role="alert">${esc(failed)}</p><p>Close this page and run the setup again.</p>`);
    if (finished) {
      setTimeout(w.done, 500);
      return page('All set', `${password ? `<p>The site updates itself in about two minutes. After that, open <a href="${site}">${site}</a>, press <b>Scrape now</b> and enter this password:</p><p><code>${esc(password)}</code></p>` : ''}${mail?.address ? '<p>The mailbox works. The next scrape sends a summary.</p>' : ''}${password && w.before ? `<p>The old password no longer works on the site. To finish it off, <a href="${w.web}/settings/apps/${esc(w.before.name)}/advanced">delete the old app on GitHub</a>.</p>` : ''}<p>You can close this page.</p>`);
    }
    if (saving) return page('Saving', '<p>Sending the settings to GitHub.</p>', true);
    if (!app) return form();
    const me = await badge(app.id, await signer(app.key)), at = (await ask('/app/installations', me)).find((i: any) => i.account?.login?.toLowerCase() === w.repo.split('/')[0].toLowerCase());
    const install = `${w.web}/apps/${app.name}/installations/new`;
    if (!at) return page('Now install it', `<p>Choose <b>Only select repositories</b>, pick <b>${esc(w.repo.split('/')[1])}</b>, and press <b>Install</b>.</p><a class="go" href="${esc(install)}">Open the install page</a>`);
    const t = await ask(`/app/installations/${at.id}/access_tokens`, me, {}), has: string[] = (await ask('/installation/repositories', t.token)).repositories.map((r: any) => r.full_name.toLowerCase());
    if (at.repository_selection === 'all' || has.length !== 1 || has[0] !== w.repo.toLowerCase()) return page('Only this repository, please', `<p class="bad" role="alert">The app needs access to <b>${esc(w.repo)}</b> and nothing else.</p><p>Choose <b>Only select repositories</b>, leave just <b>${esc(w.repo.split('/')[1])}</b> in the list, and save. Then come back to this page.</p><a class="go" href="${w.web}/settings/installations/${at.id}">Change it on GitHub</a> <a class="go" href="/wait">I changed it</a>`);
    void store({ app: app.id, install: at.id, name: app.name, ...(await lock(app.key, password)) });
    return page('Saving', '<p>Sending the settings to GitHub.</p>', true);
  }

  const server = http.createServer(async (req, res) => {
    const port = (server.address() as AddressInfo).port, u = new URL(req.url ?? '/', `http://localhost:${port}`);
    const show = (html: string, status = 200) => { res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' }); res.end(html); };
    // Other sites open in the browser can reach this port too, but not under this name or with this mark.
    if (req.headers.host !== `localhost:${port}`) return show('', 403);
    try {
      if (req.method === 'POST' && u.pathname === '/start') {
        let raw = '';
        for await (const c of req) { raw += c; if (raw.length > 10_000) return show('', 413); }
        const f = Object.fromEntries([...new URLSearchParams(raw)].map(([k, v]) => [k, v.trim()]));
        if (f.mark !== mark) return show('', 403);
        // Gmail shows app passwords in groups of four.
        const m: Mailbox = { address: f.address, password: f.mailpass.replace(/\s/g, ''), host: f.host, to: f.to };
        password = f.password;
        if (password ? password.length < 10 : !w.before) return show(form('The password needs at least 10 characters.', m));
        if (!m.address !== !m.password) return show(form('The mailbox needs both its address and its app password.', m));
        if (m.address) {
          const [host, at] = m.host.split(':'), server = host ? { host, port: Number(at) || 465 } : mailServer(m.address);
          if (!server) return show(form("I don't know that provider's mail server. Fill in the last box too.", m));
          try { await w.checkMail(m, server); } catch (e) { return show(form((e as any).code === 'EAUTH' ? 'The mail server did not accept that address and app password. Check that it is an app password, not your normal one.' : `The mail server ${server.host} could not be reached (${(e as any).code ?? 'no answer'}).`, m)); }
        }
        mail = m.address || m.to ? m : null;
        if (password) return show(toGitHub(port));
        if (!mail) return show(form('Nothing to change was filled in.'));
        await store(null);
        return show(await wait());
      }
      if (u.pathname === '/made') {
        if (u.searchParams.get('state') !== mark || !password) return show('', 403);
        if (!app) {
          const a = await ask(`/app-manifests/${encodeURIComponent(u.searchParams.get('code') ?? '')}/conversions`, null, {});
          app = { id: a.client_id, name: a.slug, key: new Uint8Array(createPrivateKey(a.pem).export({ type: 'pkcs8', format: 'der' })) };
        }
        res.writeHead(303, { Location: `${w.web}/apps/${app.name}/installations/new` });
        return res.end();
      }
      if (u.pathname === '/wait') return show(await wait());
      return u.pathname === '/' ? show(form()) : show('', 404);
    } catch (e) { return show(page('That did not work', `<p class="bad" role="alert">${esc((e as Error).message)}</p><a class="go" href="/wait">Try again</a>`), 500); }
  });
  return server;
}

/** Runs a program, with `input` on its standard input so it never shows in a list of processes. */
const run = (cmd: string, args: string[], input = '') => new Promise<string>((ok, no) => {
  const c = spawn(cmd, args, { cwd: path.resolve(import.meta.dirname, '..') });
  let out = '', err = '';
  c.stdout.on('data', (d) => { out += d; });
  c.stderr.on('data', (d) => { err += d; });
  c.on('error', () => no(new Error(`${cmd} is not installed or not on the path.`)));
  c.on('close', (code) => (code ? no(new Error(`${cmd} ${args.find((a) => /^[a-z]+$/.test(a)) ?? ''} failed: ${err.trim().split('\n').pop()}`)) : ok(out.trim())));
  c.stdin.on('error', () => no(new Error(`${cmd} stopped early. Run the setup again.`)));
  c.stdin.end(input);
});

async function main() {
  const repo = /github\.com[/:]([^/]+\/[^/]+?)(\.git)?$/.exec(await run('git', ['remote', 'get-url', 'origin']))?.[1];
  if (!repo) throw new Error('This folder has no GitHub repository.');
  await run('gh', ['auth', 'status']).catch(() => { throw new Error('Sign in to GitHub here first, with: gh auth login'); });
  const { LOGIN } = await import('../shared/login.ts');
  const server = setup({
    repo, web: 'https://github.com', api: 'https://api.github.com', before: LOGIN,
    checkMail: async (m, at) => { await nodemailer.createTransport({ ...at, secure: at.port === 465, auth: { user: m.address, pass: m.password }, connectionTimeout: 15_000, greetingTimeout: 15_000 }).verify(); },
    save: async (login, mail) => {
      const secrets = mail ? { ...(mail.address && { EMAIL_ADDRESS: mail.address, EMAIL_PASSWORD: mail.password }), ...(mail.host && { EMAIL_HOST: mail.host }), ...(mail.to && { EMAIL_TO: mail.to }) } : {};
      for (const [name, v] of Object.entries(secrets)) await run('gh', ['secret', 'set', name, '-R', repo], v as string);
      if (!login) return;
      const file = 'shared/login.ts', full = path.resolve(import.meta.dirname, '..', file);
      fs.writeFileSync(full, fs.readFileSync(full, 'utf8').replace(/(export const LOGIN: Login \| null = )[^;]*;/, `$1${JSON.stringify(login)};`));
      await run('git', ['commit', '-q', '-m', "Set the site's password", '--', file]);
      await run('git', ['-c', 'credential.helper=', '-c', 'credential.helper=!gh auth git-credential', 'push', '-q', 'origin', 'HEAD:main']);
    },
    done: () => { console.log('\n  All set. You can close the page.\n'); server.close(); server.closeAllConnections(); },
  });
  server.listen(0, '127.0.0.1', () => {
    const at = `http://localhost:${(server.address() as AddressInfo).port}/`;
    console.log(`\n  Finish the setup in your browser: ${at}\n  Leave this window open until it says it's done.\n`);
    const [cmd, args] = process.platform === 'win32' ? ['rundll32', ['url.dll,FileProtocolHandler', at]] : [process.platform === 'darwin' ? 'open' : 'xdg-open', [at]];
    spawn(cmd as string, args as string[], { stdio: 'ignore' }).on('error', () => {});
  });
}
if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) main().catch((e: Error) => { console.error(e.message); process.exitCode = 1; });
