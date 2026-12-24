// Tells the site how a scrape on GitHub is going, through small files on the "progress" branch.
//   node server/beacon.ts start
//   node server/beacon.ts end <job status> <commit of the new listings> <folder with their meta.json>
// GitHub's file host keeps each address for five minutes, so every 20 seconds has a file of its own, named after the time, and the
// site asks for the current one. When a scrape dies, the names simply run out. Everything written here is public.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { SLOT, type Live } from '../shared/plan.ts';

const env = process.env, NOTE = path.join(env.RUNNER_TEMP ?? '.', 'housescout-live.json');
const WHO = ['github-actions[bot]', '41898282+github-actions[bot]@users.noreply.github.com'], ME = { GIT_AUTHOR_NAME: WHO[0], GIT_AUTHOR_EMAIL: WHO[1], GIT_COMMITTER_NAME: WHO[0], GIT_COMMITTER_EMAIL: WHO[1] };
export const git = (args: string[], input = '') => new Promise<string>((ok, no) => {
  const c = execFile('git', args, { env: { ...env, ...ME }, timeout: 30_000 }, (e, out) => (e ? no(new Error(`git ${args[0]} failed`)) : ok(out.trim())));
  // Git can close before it has read everything. Without this, that error would end the scrape too.
  c.stdin!.on('error', () => no(new Error(`git ${args[0]} stopped early`)));
  c.stdin!.end(input);
});

/** File names for a moment, with room for clocks that are a little off. */
export const names = (at: number, ahead: number) => Array.from({ length: ahead + 5 }, (_, i) => Math.floor(at / 1000 / SLOT) - 4 + i);

const blank = (): Live => ({
  run: Number(env.GITHUB_RUN_ID ?? 0), url: `${env.GITHUB_SERVER_URL}/${env.GITHUB_REPOSITORY}/actions/runs/${env.GITHUB_RUN_ID}`, state: 'running', trigger: env.GITHUB_EVENT_NAME === 'schedule' ? 'schedule' : 'manual', fast: env.HOUSESCOUT_FAST === 'true',
  startedAt: new Date().toISOString(), phase: 'Getting ready', pct: 1, left: null, plan: null, steps: [], found: 0, added: 0, changed: 0, details: { done: 0, total: 0 },
});
const last = (): Live => { try { return JSON.parse(fs.readFileSync(NOTE, 'utf8')); } catch { return blank(); } };

let busy = false;
/** Publishes what changed. Does nothing off GitHub, or while the one before is on its way. A scrape never fails because of this. */
export async function beacon(patch: Partial<Live>, ahead = 8): Promise<void> {
  if (!env.GITHUB_ACTIONS || busy) return;
  busy = true;
  try {
    const live = { ...last(), ...patch };
    fs.writeFileSync(NOTE, JSON.stringify(live));
    const blob = await git(['hash-object', '-w', '--stdin'], JSON.stringify(live));
    const tree = await git(['mktree'], names(Date.now(), ahead).map((n) => `100644 blob ${blob}\t${n}.json\n`).join(''));
    await git(['push', '-q', '--force', 'origin', `${await git(['commit-tree', tree, '-m', 'Progress'])}:refs/heads/progress`]);
  } catch (e) { console.log(`Progress not published: ${(e as Error).message}`); } finally { busy = false; }
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  const [what, status, sha, dir] = process.argv.slice(2);
  if (what === 'start') await beacon({});
  else if (what === 'end') {
    const meta = status === 'success' && sha ? JSON.parse(fs.readFileSync(path.join(dir, 'meta.json'), 'utf8')) : null;
    // Ten minutes of names, so a site opened just afterwards still hears about it.
    await beacon(meta ? { state: 'done', pct: 100, left: 0, phase: 'Done', data: { sha, at: meta.at } } : { state: status === 'cancelled' ? 'stopped' : 'failed' }, 30);
  }
}
