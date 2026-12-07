// The untrusted review job's path guard: the files this branch changes against its base, one skin
// folder only. Prints the folder; with GITHUB_OUTPUT set, writes `folder=skins/<app>/<slug>`.
//   node scripts/guard.mjs <base ref>
import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';

import { fromNameStatus, guardFiles } from './lib/guard.mjs';
import { readLock } from './lib/lock.mjs';

const base = process.argv[2] ?? 'origin/main';
if (!/^[A-Za-z0-9/_.-]+$/.test(base)) {
  console.error('✗ not a ref');
  process.exit(1);
}
const changed = fromNameStatus(execFileSync('git', ['diff', '--name-status', '--no-renames', `${base}...HEAD`], { encoding: 'utf8' }));
const result = guardFiles(changed, { apps: Object.keys(readLock('skins.lock.json').apps) });
if (!result.ok) {
  for (const p of result.problems) console.error(`✗ ${p}`);
  process.exit(1);
}
const folder = `skins/${result.folder.app}/${result.folder.slug}`;
console.log(`✓ one skin folder: ${folder}`);
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `folder=${folder}\napp=${result.folder.app}\n`);
