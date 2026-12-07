// Refreshes skins.lock.json: each app's released version and sha512 from the marketplace, the add-ons
// they require, and the engine's pin from engine/package-lock.json. A person runs it, reads the diff
// and commits it; the check never changes its own lock.
//
//   npm install --prefix engine --save-exact --ignore-scripts @adminiumjs/adminium@<version>
//   node scripts/update-lock.mjs --engine-commit <the release tag's 40-hex commit>
import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';

import { checkEngineLock, checkLock } from './lib/lock.mjs';

const SHELF = 'https://adminium.dev/api/v1/marketplace';

async function shelf(kind, engine, fetchImpl) {
  const res = await fetchImpl(`${SHELF}/${kind}?adminium=${encodeURIComponent(engine)}`, { redirect: 'error' });
  if (!res.ok) throw new Error(`the marketplace answered HTTP ${res.status} for ${kind}`);
  const body = await res.json();
  return new Map((body.items ?? []).filter((i) => i.release?.version && i.release?.integrity).map((i) => [i.key, i.release]));
}

const requiresOf = (release) => (release.addOns?.requires ?? []).map((r) => (typeof r === 'string' ? r : r.key)).sort();

/** The new lock from the old one and the two shelves: the same apps, their paths kept. */
export function refreshed(lock, packageLock, { apps, addOns }, engineCommit) {
  const pinned = packageLock.packages['node_modules/@adminiumjs/adminium'];
  const next = { ...lock, engine: { ...lock.engine, version: pinned.version, integrity: pinned.integrity, commit: engineCommit ?? lock.engine.commit }, apps: {}, addOns: {} };
  if (engineCommit === undefined && pinned.version !== lock.engine.version) throw new Error('the engine changed: pass --engine-commit <its release commit>');
  for (const [key, old] of Object.entries(lock.apps)) {
    const release = apps.get(key);
    if (release === undefined) throw new Error(`the marketplace lists no release of ${key}`);
    next.apps[key] = { version: release.version, integrity: release.integrity, url: `https://downloads.adminium.dev/apps/${key}/${key}-${release.version}.tgz`, requires: requiresOf(release), paths: old.paths };
  }
  for (const key of [...new Set(Object.values(next.apps).flatMap((a) => a.requires))].sort()) {
    const release = addOns.get(key);
    if (release === undefined) throw new Error(`the marketplace lists no release of the add-on ${key}`);
    next.addOns[key] = { version: release.version, integrity: release.integrity, url: `https://downloads.adminium.dev/add-ons/${key}/${key}-${release.version}.tgz` };
  }
  checkLock(next);
  checkEngineLock(next, packageLock);
  return next;
}

export async function main(argv = process.argv.slice(2), fetchImpl = fetch) {
  const { values } = parseArgs({ args: argv, options: { 'engine-commit': { type: 'string' } } });
  const lock = JSON.parse(readFileSync('skins.lock.json', 'utf8'));
  const packageLock = JSON.parse(readFileSync('engine/package-lock.json', 'utf8'));
  const engine = packageLock.packages['node_modules/@adminiumjs/adminium'].version;
  const next = refreshed(lock, packageLock, { apps: await shelf('apps', engine, fetchImpl), addOns: await shelf('add-ons', engine, fetchImpl) }, values['engine-commit']);
  writeFileSync('skins.lock.json', `${JSON.stringify(next, null, 2)}\n`);
  return next;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().then(
    (l) => console.log(`✓ engine ${l.engine.version}; ${Object.entries(l.apps).map(([k, a]) => `${k} ${a.version}`).join(', ')}`),
    (err) => {
      console.error(`✗ ${err.message}`);
      process.exit(1);
    },
  );
}
