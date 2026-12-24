// Settings that only exist on GitHub Pages: how scraping works there, the mailbox for emails, and backing up what this browser holds.
import { useRef, useState } from 'react';
import { TIMES_UTC } from '../../../shared/plan.ts';
import { ago, api, clock, saveFile, soon, useApp } from '../lib.tsx';
import { Ask, Btn, CloudNote, SignIn } from '../ui.tsx';

export function Scraper() {
  const { boot, attempt } = useApp(), [open, setOpen] = useState(false), c = boot.cloud!, times = TIMES_UTC.map((t) => new Date(`${new Date().toISOString().slice(0, 10)}T${t}:00Z`)).sort((a, b) => a.getHours() - b.getHours()).map((d) => clock(d.toISOString())).join(' and ');
  return <section className="panel setsec" id="github"><h2>Scraping</h2>
    <p><b>On its own:</b> GitHub reads everything each day around {times}, whether or not your computer is on. {boot.nextRun && `Next run ${soon(boot.nextRun)}.`} It often starts a few minutes late.{c.at && ` These listings are from ${ago(c.at)}.`}</p>
    <p><b>When you ask:</b> Scrape now looks for what's new and checks your favorites. {c.login ? "It takes this site's password, once in each browser." : `It opens GitHub with your searches filled in. Press Create there, then come back here to watch it run. You need to be signed in to GitHub as ${c.repo.split('/')[0]}, so nobody else can start one.`}</p>
    <CloudNote />
    {((!boot.run && c.plan === 'has') || c.login) && <div className="acts">{!boot.run && c.plan === 'has' && <Ask />}{c.login === 'in' ? <Btn onClick={() => void attempt(api('/cloud/logout', {}), 'Signed out')}>Sign out</Btn> : c.login && <Btn onClick={() => setOpen(true)}>Sign in</Btn>}</div>}
    {open && <SignIn onClose={() => setOpen(false)} />}
    <p className="sub">This site and its repository are public. Anyone can see the homes and the areas that were scraped. Your searches, favorites, notes, offers and costs stay in this browser, and the copy the scraper gets is encrypted.</p></section>;
}

const MAIL: Record<string, string> = { sent: 'The last scrape sent one.', 'nothing new': 'The last scrape found nothing new, so it sent no email.', 'no mailbox': 'None goes out yet, because the scraper has no mailbox to send from. Whoever set up this site can add one by running the setup.', refused: 'The mail server no longer accepts the mailbox the summaries come from. Whoever set up this site can fix that by running the setup again.', failed: 'The last one could not be sent. The next scrape tries again.' };
/** How the last summary went. The mailbox itself is set up on the owner's computer, with cloud/setup.ts. */
export function Mailbox() {
  const { boot } = useApp(), how = boot.cloud!.email;
  return how && MAIL[how] ? <p className={how === 'sent' || how === 'nothing new' ? 'sub' : 'note'}>{MAIL[how]}</p> : null;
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
