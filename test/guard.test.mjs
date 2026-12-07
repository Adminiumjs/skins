import assert from 'node:assert/strict';
import { test } from 'node:test';

import { fromNameStatus, guardFiles } from '../scripts/lib/guard.mjs';

const apps = ['clients', 'printing'];
const files = (...names) => names.map((filename) => ({ filename, status: 'added' }));

test('one skin folder of a known app passes', () => {
  const r = guardFiles(files('skins/clients/harbour/skin.json', 'skins/clients/harbour/styles/a.css'), { apps });
  assert.deepEqual(r, { ok: true, folder: { app: 'clients', slug: 'harbour' }, problems: [] });
});

test('anything outside the folder, a second folder, or an unknown app fails', () => {
  assert.match(guardFiles(files('skins/clients/harbour/skin.json', '.github/workflows/review.yml'), { apps }).problems[0], /outside/);
  const two = guardFiles(files('skins/clients/harbour/skin.json', 'skins/clients/quay/skin.json'), { apps });
  assert.equal(two.ok, false);
  assert.equal(two.folder, null);
  assert.match(two.problems.join('\n'), /changes 2/);
  assert.match(guardFiles(files('skins/hotel/harbour/skin.json'), { apps }).problems[0], /not an app/);
  assert.match(guardFiles(files('skins/clients/Harbour_1/skin.json'), { apps }).problems[0], /not a slug/);
  assert.match(guardFiles(files('skins/clients/harbour/.hidden/x.css'), { apps }).problems[0], /hidden/);
  assert.match(guardFiles([], { apps }).problems[0], /no file/);
});

test("a rename out of another author's folder counts both paths", () => {
  const r = guardFiles([{ filename: 'skins/clients/mine/skin.json', previous_filename: 'skins/clients/theirs/skin.json', status: 'renamed' }], { apps });
  assert.equal(r.ok, false);
  assert.match(r.problems.join('\n'), /clients\/mine, clients\/theirs/);
});

test('git name-status lines read like the API', () => {
  assert.deepEqual(fromNameStatus('A\tskins/clients/a/skin.json\nR100\told.txt\tnew.txt\n'), [
    { filename: 'skins/clients/a/skin.json', status: 'A' },
    { filename: 'new.txt', previous_filename: 'old.txt', status: 'renamed' },
  ]);
});
