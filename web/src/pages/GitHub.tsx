// Settings that only exist on GitHub Pages: the connection to the scraper, and backing up what this browser holds.
import { useRef, useState } from 'react';
import { TIMES_UTC } from '../../../shared/plan.ts';
import { ago, api, clock, saveFile, soon, useApp } from '../lib.tsx';
import { Btn, CloudNote, Text } from '../ui.tsx';

export function Connect() {
  const { boot, attempt, reload } = useApp(), c = boot.cloud!, [token, setToken] = useState(''), [busy, setBusy] = useState(false), owner = c.repo.split('/')[0], name = c.repo.split('/')[1];
  const make = `https://github.com/settings/personal-access-tokens/new?name=HouseScout&description=${encodeURIComponent('Lets the HouseScout site start scrapes and send its searches')}&target_name=${owner}&expires_in=366&actions=write&secrets=write`;
  const connect = async () => { setBusy(true); if (await attempt(api('/cloud/connect', { token }), 'Connected. The scraper has your searches and favorites.')) setToken(''); setBusy(false); reload(); };
  return <section className="panel setsec" id="github"><h2>Scraping on GitHub</h2>
    <p className="sub">GitHub scrapes every day around {TIMES_UTC.map((t) => new Date(`${new Date().toISOString().slice(0, 10)}T${t}:00Z`)).sort((a, b) => a.getHours() - b.getHours()).map((d) => clock(d.toISOString())).join(' and ')}, whether or not your computer is on. {boot.nextRun && `Next run ${soon(boot.nextRun)}.`} It often starts a few minutes late.{c.at && ` These listings are from ${ago(c.at)}.`}</p>
    {c.connected ? <><p><b>Connected to {c.repo}.</b> Changes to your searches, favorites and costs are sent on their own a few seconds after you make them.</p><CloudNote />
      <div className="acts"><Btn small onClick={async () => { await attempt(api('/cloud/send', {}), 'Sent'); reload(); }}>Send my searches again</Btn><Btn small onClick={async () => { await attempt(api('/cloud/disconnect', {}), 'Disconnected. The token is gone from this browser; delete it on GitHub too if you no longer need it.'); reload(); }}>Disconnect this browser</Btn></div></>
      : <><p>Until it's connected, GitHub scrapes the starter areas. Connecting lets this site send your own searches and favorites, and start a scrape with one press.</p>
        <ol className="steps-list"><li><a href={make} target="_blank" rel="noreferrer">Create a token on GitHub</a>. Under Repository access, choose "Only select repositories" and pick <b>{name}</b>. Under Permissions, <b>Actions</b> and <b>Secrets</b> should both say "Read and write".</li><li>Press Generate token, copy it, and paste it here.</li></ol>
        <form className="connect" onSubmit={(e) => { e.preventDefault(); void connect(); }}><Text label="GitHub token" type="password" value={token} placeholder="github_pat_" onChange={setToken} sub="Kept in this browser and sent only to GitHub. Don't do this on a shared computer." /><Btn kind="main" type="submit" disabled={busy || !token.trim()}>{busy ? 'Checking…' : 'Connect'}</Btn></form></>}
    <p className="sub">The repository and this site are public. Anyone can see the homes and the areas that were scraped. Your searches, favorites, notes, offers and costs are not published: they stay in this browser, and the copy the scraper needs is encrypted.</p></section>;
}

export function Keep() {
  const { attempt, reload } = useApp(), file = useRef<HTMLInputElement>(null);
  const load = async (f: File | undefined) => {
    if (!f) return;
    const b = await f.text().then(JSON.parse).catch(() => null);
    if (await attempt(api('/restore', b), 'Backup restored')) reload();
    file.current!.value = '';
  };
  return <div className="field"><span className="lab">Backup</span><p className="sub">Your searches, favorites, notes, offers and costs live in this browser only. Clearing site data erases them, and another device starts empty. A backup file moves them. Restoring replaces what's here now.</p>
    <div className="acts"><Btn icon="down" onClick={async () => { const b = await attempt(api('/backup')); if (b) saveFile(new Blob([JSON.stringify(b)], { type: 'application/json' }), `housescout-backup-${new Date().toISOString().slice(0, 10)}.json`); }}>Download a backup</Btn><Btn onClick={() => file.current!.click()}>Restore from a file</Btn><input ref={file} type="file" accept=".json,application/json" hidden onChange={(e) => void load(e.target.files?.[0])} /></div></div>;
}
