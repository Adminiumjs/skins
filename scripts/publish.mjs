// Publishing on merge (plan 86 P3). For each skin folder the push changed, and each folder the
// ledger has no release of yet:
//
//  1. its files pass the catalog shape check (the same reader as the site's upload);
//  2. scripts/lib/release.mjs makes the release: manifest.json and package.json generated, N8's
//     defaultLanguage applied, the next version, a deterministic tar.gz; the pinned engine must accept
//     its manifest as it would at an install;
//  3. every package is built before anything is uploaded (a released version is immutable), the
//     floor is checked against the newest released engine, then each is uploaded to
//     downloads.adminium.dev/add-ons/<key>/<key>-<version>.tgz and read back (scripts/lib/r2.mjs);
//  4. the listing's shots are made from that package, on the pinned app, never from a pull
//     request's run (CI-1), and put under skins/<key>/<version>/ in the listing-shots bucket;
//  5. RELEASES.json gains one row each, `shots` included; the workflow commits it. The site's
//     release sync reads it (once the repository is a row of mkt.release_sources).
//
//   node scripts/publish.mjs --before <sha> --after <sha> [--again <app>/<slug>] [--dry-run]
//
// --again publishes a folder nobody changed as its next version, for a release that came out wrong.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';

import { manifestProblem, readFolder } from './lib/halves.mjs';
import { publishedAtOf } from './lib/ledger-row.mjs';
import { readLock } from './lib/lock.mjs';
import { assertMinimumReleased, newestAdminium, publishObject, r2ConfigFromEnv } from './lib/r2.mjs';
import { buildRelease, keyOf, nextVersion, withRow } from './lib/release.mjs';
import { checkPackage, repack } from './lib/skin-package.mjs';
import { putShot, shotsConfigFromEnv } from './lib/shots.mjs';
import { fetchApp } from './fetch-app.mjs';
import { review } from './review.mjs';

const FOLDER_RE = /^skins\/([a-z][a-z0-9-]{1,79})\/([a-z0-9]+(?:-[a-z0-9]+)*)\//;

/** The folders to publish: changed between the two commits, or never released, and still there. */
export function foldersToPublish({ changed, present, ledger }) {
  const out = new Map();
  for (const path of [...changed, ...present]) {
    const m = FOLDER_RE.exec(path);
    if (m === null) continue;
    out.set(`${m[1]}/${m[2]}`, { app: m[1], slug: m[2] });
  }
  const released = new Set((ledger.releases ?? []).map((r) => r.key));
  const changedSet = new Set(changed.map((p) => FOLDER_RE.exec(p)).filter(Boolean).map((m) => `${m[1]}/${m[2]}`));
  const presentSet = new Set(present.map((p) => FOLDER_RE.exec(p)).filter(Boolean).map((m) => `${m[1]}/${m[2]}`));
  return [...out.entries()]
    .filter(([id, f]) => presentSet.has(id) && (changedSet.has(id) || !released.has(keyOf(f.app, f.slug))))
    .map(([, f]) => f)
    .sort((a, b) => `${a.app}/${a.slug}`.localeCompare(`${b.app}/${b.slug}`));
}

export async function build({ folders, root = '.', ledger, lock, problemOf = manifestProblem }) {
  const releases = [];
  for (const { app, slug } of folders) {
    const files = readFolder(join(root, 'skins', app, slug));
    const shape = await checkPackage(repack(files));
    if (!shape.ok) throw new Error(`skins/${app}/${slug} fails the catalog shape check: ${shape.problem}`);
    const release = buildRelease({ app, slug, files, version: nextVersion(ledger, keyOf(app, slug)), lock });
    const problem = await problemOf(release.manifest);
    if (problem !== '') throw new Error(`${release.key} ${release.version} could not be installed: ${problem}`);
    releases.push(release);
  }
  return releases;
}

/** The listing's shots of one release, from its own packed files. */
export async function listingShots(release, { work, lock, cfg, reviewImpl = review, fetchAppImpl = fetchApp, putImpl = putShot, offline = true, log = console.log }) {
  const dir = join(work, release.key);
  rmSync(dir, { recursive: true, force: true });
  for (const [path, bytes] of release.files) {
    if (path === 'manifest.json' || path === 'package.json') continue;
    mkdirSync(dirname(join(dir, 'skin', path)), { recursive: true });
    writeFileSync(join(dir, 'skin', path), bytes);
  }
  const app = release.manifest.addOn.skin.of.app;
  await fetchAppImpl(app, { work: dir });
  const report = await reviewImpl(join(dir, 'skin'), { work: dir, out: join(dir, 'out'), offline });
  if (report.verdict !== 'pass') log(`! ${release.key} ${release.version}: the merged skin has must-fix findings; shots made anyway`);
  const urls = [];
  for (const name of report.shots) {
    urls.push(await putImpl(cfg, `skins/${release.key}/${release.version}/${name}`, readFileSync(join(dir, 'out', 'shots', name)), { cacheControl: 'public, max-age=31536000, immutable' }));
  }
  return urls;
}

export async function main(argv = process.argv.slice(2), env = process.env) {
  const { values } = parseArgs({ args: argv, options: { before: { type: 'string' }, after: { type: 'string' }, again: { type: 'string' }, 'dry-run': { type: 'boolean' } } });
  const sha = (v) => (v !== undefined && /^[0-9a-f]{40}$/.test(v) ? v : undefined);
  const after = sha(values.after) ?? execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  const before = sha(values.before);
  const ledger = existsSync('RELEASES.json') ? JSON.parse(readFileSync('RELEASES.json', 'utf8')) : { schemaVersion: 1, releases: [] };
  const lock = readLock('skins.lock.json');
  const changed = before === undefined || /^0+$/.test(before) ? [] : execFileSync('git', ['diff', '--name-only', before, after, '--', 'skins/'], { encoding: 'utf8' }).split('\n').filter(Boolean);
  const present = execFileSync('git', ['ls-tree', '-r', '--name-only', after, '--', 'skins/'], { encoding: 'utf8' }).split('\n').filter(Boolean);
  if (values.again) {
    const path = `skins/${values.again}/skin.json`;
    if (!present.includes(path)) throw new Error(`there is no ${path}`);
    changed.push(path);
  }
  const folders = foldersToPublish({ changed, present, ledger });
  if (folders.length === 0) return console.log('· no skin folder to publish');
  const releases = await build({ folders, ledger, lock });
  for (const r of releases) console.log(`✓ packed ${r.key} ${r.version} (${r.files.size} files, ${r.bytes.length} bytes)`);
  if (values['dry-run']) return;

  const newest = await newestAdminium();
  for (const r of releases) assertMinimumReleased(r.manifest, newest);
  const config = r2ConfigFromEnv(env);
  const shotsCfg = shotsConfigFromEnv('LISTING_SHOTS', env);
  let next = ledger;
  for (const r of releases) {
    const put = await publishObject({ config, kind: 'add-on', key: r.key, version: r.version, bytes: r.bytes, log: console.log });
    let shots = [];
    if (shotsCfg === null) console.log(`! ${r.key}: no listing-shots bucket set up (LISTING_SHOTS_*); no shots`);
    else {
      try {
        shots = await listingShots(r, { work: 'work', lock, cfg: shotsCfg });
      } catch (err) {
        console.log(`! ${r.key}: the listing shots failed: ${err.message}`);
      }
    }
    next = withRow(next, r, publishedAtOf(put.lastModified), shots.length > 0 ? { shots } : {});
    writeFileSync('RELEASES.json', `${JSON.stringify(next, null, 2)}\n`);
    console.log(`✓ published ${r.key} ${r.version}: ${put.url}`);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().catch((err) => {
    console.error(`✗ ${err.message}`);
    process.exit(1);
  });
}
