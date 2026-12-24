// Settings that only exist on GitHub Pages: how scraping works there, the mailbox for emails, and backing up what this browser holds.
import { useRef } from 'react';
import { TIMES_UTC } from '../../../shared/plan.ts';
import { ago, api, clock, saveFile, soon, useApp } from '../lib.tsx';
import { Ask, Btn, CloudNote } from '../ui.tsx';

export function Scraper() {
  const { boot } = useApp(), c = boot.cloud!, times = TIMES_UTC.map((t) => new Date(`${new Date().toISOString().slice(0, 10)}T${t}:00Z`)).sort((a, b) => a.getHours() - b.getHours()).map((d) => clock(d.toISOString())).join(' and ');
  return <section className="panel setsec" id="github"><h2>Scraping</h2>
    <p><b>On its own:</b> GitHub reads everything each day around {times}, whether or not your computer is on. {boot.nextRun && `Next run ${soon(boot.nextRun)}.`} It often starts a few minutes late.{c.at && ` These listings are from ${ago(c.at)}.`}</p>
    <p><b>When you ask:</b> Scrape now looks for what's new and checks your favorites. It opens GitHub with your searches filled in. Press Create there, then come back here to watch it run. You need to be signed in to GitHub as {c.repo.split('/')[0]}, so nobody else can start one.</p>
    <CloudNote />
    {!boot.run && c.plan === 'has' && <div className="acts"><Ask /></div>}
    <p className="sub">This site and its repository are public. Anyone can see the homes and the areas that were scraped. Your searches, favorites, notes, offers and costs stay in this browser, and the copy the scraper gets is encrypted.</p></section>;
}

const MAIL: Record<string, string> = { sent: 'The last scrape sent one.', 'nothing new': 'The last scrape found nothing new, so it sent no email.', 'no mailbox': 'The last scrape could not send one, because GitHub has no mailbox to send from yet.', refused: 'The mail server refused the address and app password saved on GitHub. Check both.', failed: 'The last email could not be sent. The log of the last run on GitHub says why.' };
export function Mailbox() {
  const { boot } = useApp(), c = boot.cloud!, add = `${c.secrets}/new`, ok = c.email === 'sent' || c.email === 'nothing new' || c.email === 'not due';
  return <>{c.email && MAIL[c.email] && <p className={ok ? 'sub' : 'note'}>{MAIL[c.email]}</p>}
    <details className="part" open={!ok}><summary><span>Set up the mailbox it comes from (once)</span></summary><div className="part-in"><ol className="steps-list">
      <li>Make an app password for one of your mailboxes. For Gmail, <a href="https://myaccount.google.com/apppasswords" target="_blank" rel="noreferrer">do it here</a>; 2-Step Verification has to be on.</li>
      <li>On GitHub, <a href={add} target="_blank" rel="noreferrer">add a secret</a> named <code>EMAIL_ADDRESS</code> with that mailbox's address, and <a href={add} target="_blank" rel="noreferrer">another</a> named <code>EMAIL_PASSWORD</code> with the app password.</li>
      <li>Press Scrape now.</li></ol>
      <p className="sub">The password goes straight to GitHub, and this site never sees it. Gmail, Yahoo, AOL, iCloud, Fastmail, Zoho and GMX work as they are. For others, also add <code>EMAIL_HOST</code>, such as smtp.example.com:587.</p></div></details></>;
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
