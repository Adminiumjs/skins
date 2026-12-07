// The trusted half of the review (plan 86 P2, CI-1): runs on this repository's own code from main
// (workflow_run after "Review", or a label change), never the pull request's. It reads the pull
// request only as data through the API: its changed files (the path guard again), then that one
// folder's blobs at the head sha, checked with the catalog shape check. It renders the skin itself,
// with no network for the engine, puts the shots on R2 `review-shots/`, posts or updates one
// comment (every author string fenced, CI-3) and sets the `skins/review` status on the head sha:
// the status the branch rule requires.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

import { commentBody, MARKER } from './lib/comment.mjs';
import { github } from './lib/github.mjs';
import { CONFIRM_LABEL, guardFiles } from './lib/guard.mjs';
import { readLock } from './lib/lock.mjs';
import { checkPackage, repack } from './lib/skin-package.mjs';
import { putShot, shotsConfigFromEnv } from './lib/shots.mjs';
import { fetchApp } from './fetch-app.mjs';
import { review } from './review.mjs';

const MAX_FILES = 64;
const SIGNED_OFF_RE = /^Signed-off-by: \S.* <[^<>\s]+@[^<>\s]+>$/m;
const MAX_BYTES = 4 * 1024 * 1024;

/** The pull request this event is about, read fresh; null when the run is for an older head. */
export async function pullOf(eventName, event, gh) {
  let number;
  let sha;
  if (eventName === 'pull_request_target') {
    number = event.pull_request.number;
    sha = event.pull_request.head.sha;
  } else if (eventName === 'workflow_run') {
    const run = event.workflow_run;
    sha = run.head_sha;
    number = run.pull_requests?.[0]?.number;
    if (number === undefined) {
      const open = await gh.pullsFor(run.head_repository.owner.login, run.head_branch);
      number = open.find((p) => p.head.sha === sha)?.number;
    }
    if (number === undefined) return null;
  } else {
    throw new Error(`not an event this job runs on: ${eventName}`);
  }
  const pr = await gh.pull(number);
  return pr.head.sha === sha && pr.state === 'open' ? pr : null;
}

/** The folder's files at the head sha, by the tree and blobs API, within the caps. */
export async function folderFiles(gh, sha, { app, slug }) {
  const prefix = `skins/${app}/${slug}/`;
  const tree = await gh.tree(sha);
  if (tree.truncated) throw new Error('the tree is too large to read');
  const entries = tree.tree.filter((e) => e.path.startsWith(prefix) && e.type !== 'tree');
  const problems = [];
  for (const e of entries) {
    if (e.type !== 'blob' || e.mode !== '100644') problems.push(`${e.path} is not a plain file (mode ${e.mode})`);
  }
  if (entries.length > MAX_FILES) problems.push(`the folder holds ${entries.length} files; at most ${MAX_FILES}`);
  const total = entries.reduce((n, e) => n + (e.size ?? 0), 0);
  if (total > MAX_BYTES) problems.push(`the folder holds ${total} bytes; at most ${MAX_BYTES}`);
  if (problems.length > 0) return { files: null, problems };
  const files = new Map();
  for (const e of entries) {
    const blob = await gh.blob(e.sha);
    if (blob.encoding !== 'base64') throw new Error(`${e.path}: an unexpected blob encoding`);
    files.set(e.path.slice(prefix.length), Buffer.from(blob.content, 'base64'));
  }
  return { files, problems };
}

function writeFiles(dir, files) {
  const root = resolve(dir);
  for (const [path, bytes] of files) {
    const target = resolve(root, path);
    if (!target.startsWith(root + sep)) throw new Error(`${path} leaves the folder`);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, bytes, { flag: 'wx' });
  }
}

export async function trustedReview({ eventName, event, gh, env = process.env, work = 'work', out = 'out', lockPath = 'skins.lock.json', reviewImpl = review, fetchAppImpl = fetchApp, putImpl = putShot, runUrl }) {
  const pr = await pullOf(eventName, event, gh);
  if (pr === null) return { skipped: 'no open pull request has this head any more' };
  const sha = pr.head.sha;
  const lock = readLock(lockPath);
  const guard = guardFiles(await gh.files(pr.number), { apps: Object.keys(lock.apps) });
  const problems = [...guard.problems];
  // Q5 C: a pull request's Signed-off-by means what the form's three ticks mean.
  for (const c of await gh.commits(pr.number)) {
    if (!SIGNED_OFF_RE.test(String(c.commit?.message ?? ''))) problems.push(`commit ${String(c.sha).slice(0, 12)} has no Signed-off-by line (git commit -s)`);
  }
  let existing = false;
  let report = null;
  let shots = [];
  if (guard.ok) {
    existing = await gh.exists(`skins/${guard.folder.app}/${guard.folder.slug}`, pr.base.ref);
    const { files, problems: fileProblems } = await folderFiles(gh, sha, guard.folder);
    problems.push(...fileProblems);
    if (files !== null) {
      const shape = await checkPackage(repack(files));
      if (!shape.ok) problems.push(`the folder fails the catalog shape check: ${shape.problem}`);
      else if (shape.facts.app !== guard.folder.app) problems.push(`skin.json is for ${shape.facts.app}, the folder for ${guard.folder.app}`);
      else {
        const skin = join(work, 'skin');
        writeFiles(skin, files);
        await fetchAppImpl(guard.folder.app, { work, lockPath });
        report = await reviewImpl(skin, { work, out, lockPath, offline: env.SKINS_OFFLINE !== '0' });
        const cfg = shotsConfigFromEnv('REVIEW_SHOTS', env);
        if (cfg !== null) {
          for (const name of report.shots) {
            const url = await putImpl(cfg, `review-shots/pr-${pr.number}/${sha.slice(0, 12)}/${name}`, readFileSync(join(out, 'shots', name)));
            shots.push({ name, url });
          }
        }
      }
    }
  }
  const confirmed = (pr.labels ?? []).some((l) => l.name === CONFIRM_LABEL);
  const passed = problems.length === 0 && report?.verdict === 'pass' && (!existing || confirmed);
  const body = commentBody({ sha, folder: guard.folder, guard: problems, existing, confirmed, report, shots, passed });
  const mine = (await gh.comments(pr.number)).find((c) => c.user?.type === 'Bot' && String(c.body ?? '').startsWith(MARKER));
  if (mine === undefined) await gh.comment(pr.number, body);
  else await gh.editComment(mine.id, body);
  const why = passed ? 'Passed: a maintainer reviews it next'
    : problems.length > 0 ? 'Files outside one skin folder, a bad file or no sign-off'
      : report?.verdict !== 'pass' ? 'Something must be fixed: see the comment'
        : 'Changes a listed skin: a maintainer confirms its author';
  await gh.status(sha, passed ? 'success' : 'failure', why, runUrl);
  return { number: pr.number, sha, passed, existing, confirmed, problems, verdict: report?.verdict ?? null };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const env = process.env;
  const gh = github({ token: env.GITHUB_TOKEN, repo: env.GITHUB_REPOSITORY });
  trustedReview({
    eventName: env.GITHUB_EVENT_NAME,
    event: JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, 'utf8')),
    gh,
    runUrl: `${env.GITHUB_SERVER_URL}/${env.GITHUB_REPOSITORY}/actions/runs/${env.GITHUB_RUN_ID}`,
  }).then(
    (r) => console.log(JSON.stringify(r)),
    (err) => {
      console.error(`✗ ${err.message}`);
      process.exit(1);
    },
  );
}
