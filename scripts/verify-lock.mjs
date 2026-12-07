// skins.lock.json is well formed and engine/package-lock.json installs the engine it names.
import { readFileSync } from 'node:fs';

import { checkEngineLock, readLock } from './lib/lock.mjs';

try {
  const lock = readLock('skins.lock.json');
  checkEngineLock(lock, JSON.parse(readFileSync('engine/package-lock.json', 'utf8')));
  console.log(`✓ engine ${lock.engine.version} (${lock.engine.commit.slice(0, 12)}), ${Object.keys(lock.apps).length} apps, ${Object.keys(lock.addOns ?? {}).length} add-ons`);
} catch (err) {
  console.error(`✗ ${err.message}`);
  process.exit(1);
}
