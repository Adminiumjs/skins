// The released package of an app, and of each add-on it requires, exactly as skins.lock.json pins
// them (sha512), into <work>/app/ and <work>/add-ons/ the way `adminium skin preview --package …
// --add-ons …` reads them.  node scripts/fetch-app.mjs <app> [work]
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { readLock, sha512Of } from './lib/lock.mjs';
import { fetchCapped } from './lib/upstream.mjs';

const PACKAGE_MAX = 64 * 1024 * 1024;

export async function pinned(pin, fetchBytes = fetchCapped) {
  const bytes = await fetchBytes(pin.url, PACKAGE_MAX);
  if (sha512Of(bytes) !== pin.integrity) throw new Error(`${pin.url} is not the file skins.lock.json pins (its sha512 differs)`);
  return bytes;
}

export async function fetchApp(app, { work = 'work', lockPath = 'skins.lock.json', fetchBytes = fetchCapped } = {}) {
  const lock = readLock(lockPath);
  const pin = lock.apps[app];
  if (pin === undefined) throw new Error(`"${app}" is not an app skins.lock.json pins`);
  mkdirSync(join(work, 'app'), { recursive: true });
  mkdirSync(join(work, 'add-ons'), { recursive: true });
  writeFileSync(join(work, 'app', `${app}-${pin.version}.tgz`), await pinned(pin, fetchBytes));
  for (const key of pin.requires) {
    const addOn = lock.addOns[key];
    const name = `${key}-${addOn.version}.tgz`;
    writeFileSync(join(work, 'add-ons', name), await pinned(addOn, fetchBytes));
    writeFileSync(join(work, 'add-ons', `${name}.integrity`), `${addOn.integrity}\n`);
  }
  return { app, version: pin.version, requires: pin.requires };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  fetchApp(process.argv[2] ?? '', { work: process.argv[3] ?? 'work' }).then(
    (got) => console.log(`✓ ${got.app} ${got.version}${got.requires.length === 0 ? '' : ` with ${got.requires.join(', ')}`}`),
    (err) => {
      console.error(`✗ ${err.message}`);
      process.exit(1);
    },
  );
}
