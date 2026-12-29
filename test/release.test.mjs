import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { manifestProblem } from '../scripts/lib/halves.mjs';
import { buildRelease, keyOf, nextVersion, withRow } from '../scripts/lib/release.mjs';
import { checkPackage, readEntries } from '../scripts/lib/skin-package.mjs';
import { creditOf, withDefaultLanguage } from '../scripts/lib/skin.mjs';
import { skinFiles } from './helpers.mjs';

const lock = JSON.parse(readFileSync('skins.lock.json', 'utf8'));

test('versions follow the ledger: 1.0.0, then patch + 1 of the newest', () => {
  const ledger = { releases: [{ key: 'skin-clients-a', version: '1.0.9' }, { key: 'skin-clients-a', version: '1.0.10' }, { key: 'skin-clients-b', version: '4.0.0' }] };
  assert.equal(nextVersion(ledger, 'skin-clients-a'), '1.0.11');
  assert.equal(nextVersion(ledger, 'skin-clients-c'), '1.0.0');
  assert.equal(nextVersion(undefined, 'x'), '1.0.0');
});

test('N8: English becomes the default only when complete', () => {
  assert.equal(withDefaultLanguage({ defaultLanguage: 'de', words: { en: { a: 'A' }, de: { a: 'B' } } }).skin.defaultLanguage, 'en');
  assert.equal(withDefaultLanguage({ defaultLanguage: 'de', words: { 'en-GB': { a: 'A' }, de: { a: 'B' } } }).skin.defaultLanguage, 'en-GB');
  assert.equal(withDefaultLanguage({ defaultLanguage: 'de', words: { en: { a: 'A' }, de: { a: 'B', b: 'C' } } }).changed, false);
});

test('the credit is the first line naming someone', () => {
  assert.equal(creditOf('# authors\nAda Lovelace <https://ada.example>\nVersion 1.0.1 by Ada'), 'Ada Lovelace');
  assert.equal(creditOf('Sent through adminium.dev\n'), null);
});

test('a release: generated manifest and package.json, N8 applied, packed the same every time', async () => {
  const files = skinFiles();
  const r = buildRelease({ app: 'clients', slug: 'harbour', files, version: '1.0.0', lock });
  assert.equal(r.key, keyOf('clients', 'harbour'));
  assert.equal(r.manifest.key, 'skin-clients-harbour');
  assert.equal(r.manifest.kind, 'add-on');
  assert.deepEqual(r.manifest.publisher, { id: 'adminium', name: 'Adminium' });
  assert.equal(r.manifest.description.fallback, 'Harbour, a look for clients by Ada Lovelace.');
  assert.equal(r.manifest.compatibility.minAdminiumVersion, lock.engine.version.replace(/-.*$/, ''));
  assert.deepEqual(r.manifest.addOn.attaches, [{ app: 'clients' }]);
  assert.deepEqual(r.manifest.addOn.skin, { of: { app: 'clients', contract: '1.0' }, data: 'skin.json', assets: ['AUTHORS.txt', 'styles/skin.css'] });
  assert.deepEqual(r.packageJson, { name: '@adminiumjs/add-on-skin-clients-harbour', version: '1.0.0', description: r.manifest.description.fallback, license: 'MIT', private: true });
  assert.equal(JSON.parse(r.files.get('skin.json')).defaultLanguage, 'en');
  assert.equal(JSON.parse(files.get('skin.json')).defaultLanguage, 'de', 'the folder is left as it is');

  const again = buildRelease({ app: 'clients', slug: 'harbour', files: skinFiles(), version: '1.0.0', lock });
  assert.equal(again.integrity, r.integrity);
  const names = (await readEntries(r.bytes)).filter((e) => e.type !== '5').map((e) => e.path).sort();
  assert.deepEqual(names, ['package/AUTHORS.txt', 'package/manifest.json', 'package/package.json', 'package/skin.json', 'package/styles/skin.css']);

  // The shape check reads the manifest's skin section the way the site does.
  const withoutPackageJson = new Map([...r.files].filter(([p]) => p !== 'package.json'));
  const { repack } = await import('../scripts/lib/skin-package.mjs');
  assert.equal((await checkPackage(repack(withoutPackageJson))).ok, true);
});

test('a folder may not carry its own manifest, nor be for another app', () => {
  const files = skinFiles();
  files.set('manifest.json', Buffer.from('{}'));
  assert.throws(() => buildRelease({ app: 'clients', slug: 'harbour', files, version: '1.0.0', lock }), /carries none/);
  assert.throws(() => buildRelease({ app: 'printing', slug: 'harbour', files: skinFiles(), version: '1.0.0', lock }), /is for clients/);
  assert.throws(() => buildRelease({ app: 'nope', slug: 'harbour', files: skinFiles(), version: '1.0.0', lock }), /not an app/);
});

test('the ledger gains one row, never the same version twice', () => {
  const r = buildRelease({ app: 'clients', slug: 'harbour', files: skinFiles(), version: '1.0.0', lock });
  const next = withRow({ schemaVersion: 1, releases: [] }, r, '2026-12-07T00:00:00.000Z', { shots: ['https://s.example/a.png'] });
  assert.deepEqual(next.releases[0], { name: '@adminiumjs/add-on-skin-clients-harbour', key: 'skin-clients-harbour', version: '1.0.0', integrity: r.integrity, fileCount: 5, publishedAt: '2026-12-07T00:00:00.000Z', shots: ['https://s.example/a.png'] });
  assert.throws(() => withRow(next, r, 'x'), /in the ledger already/);
});

test('the pinned engine accepts the manifest a release carries, and says what it refuses', async () => {
  const { manifest } = buildRelease({ app: 'clients', slug: 'harbour', files: skinFiles(), version: '1.0.0', lock });
  assert.equal(await manifestProblem(manifest), '');
  manifest.addOn.attaches[0].range = '>=0.1.0';
  assert.match(await manifestProblem(manifest), /addOn\.attaches: a skin names no range/);
});
