import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';

import { build, foldersToPublish, listingShots } from '../scripts/publish.mjs';
import { skinFiles } from './helpers.mjs';

const lock = JSON.parse(readFileSync('skins.lock.json', 'utf8'));

test('changed folders and never-released ones are published; removed ones are not', () => {
  const present = ['skins/clients/harbour/skin.json', 'skins/clients/quay/skin.json', 'skins/printing/ink/skin.json', 'skins/README.md'];
  const changed = ['skins/clients/harbour/styles/skin.css', 'skins/clients/gone/skin.json', 'README.md'];
  const ledger = { releases: [{ key: 'skin-clients-quay', version: '1.0.0' }, { key: 'skin-clients-harbour', version: '1.0.2' }] };
  assert.deepEqual(foldersToPublish({ changed, present, ledger }), [{ app: 'clients', slug: 'harbour' }, { app: 'printing', slug: 'ink' }]);
});

test('every package is built before any upload, with the next version each', async () => {
  const root = mkdtempSync(join(tmpdir(), 'skins-publish-'));
  for (const [path, bytes] of skinFiles()) {
    mkdirSync(dirname(join(root, 'skins/clients/harbour', path)), { recursive: true });
    writeFileSync(join(root, 'skins/clients/harbour', path), bytes);
  }
  const ledger = { releases: [{ key: 'skin-clients-harbour', version: '1.0.2' }] };
  const [r] = await build({ folders: [{ app: 'clients', slug: 'harbour' }], root, ledger, lock });
  assert.equal(r.version, '1.0.3');
  writeFileSync(join(root, 'skins/clients/harbour/notes.md'), 'x');
  await assert.rejects(build({ folders: [{ app: 'clients', slug: 'harbour' }], root, ledger, lock }), /shape check: file-type/);
});

test('listing shots come from the packed files and go under the release', async () => {
  const work = mkdtempSync(join(tmpdir(), 'skins-shots-'));
  const [r] = await (async () => {
    const root = mkdtempSync(join(tmpdir(), 'skins-publish-'));
    for (const [path, bytes] of skinFiles()) {
      mkdirSync(dirname(join(root, 'skins/clients/harbour', path)), { recursive: true });
      writeFileSync(join(root, 'skins/clients/harbour', path), bytes);
    }
    return build({ folders: [{ app: 'clients', slug: 'harbour' }], root, ledger: { releases: [] }, lock });
  })();
  const put = [];
  const urls = await listingShots(r, {
    work,
    lock,
    cfg: { base: 'https://shots.example' },
    fetchAppImpl: async (app) => assert.equal(app, 'clients'),
    reviewImpl: async (skin, { out }) => {
      assert.equal(JSON.parse(readFileSync(join(skin, 'skin.json'), 'utf8')).defaultLanguage, 'en');
      mkdirSync(join(out, 'shots'), { recursive: true });
      writeFileSync(join(out, 'shots', 'home-phone-light.png'), 'png');
      return { verdict: 'pass', shots: ['home-phone-light.png'] };
    },
    putImpl: async (cfg, key, png, opts) => {
      put.push([key, String(png), opts.cacheControl]);
      return `${cfg.base}/${key}`;
    },
  });
  assert.deepEqual(urls, ['https://shots.example/skins/skin-clients-harbour/1.0.0/home-phone-light.png']);
  assert.deepEqual(put, [['skins/skin-clients-harbour/1.0.0/home-phone-light.png', 'png', 'public, max-age=31536000, immutable']]);
});
