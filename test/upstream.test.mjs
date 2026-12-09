import assert from 'node:assert/strict';
import { test } from 'node:test';

import { compareFonts, parseSources, tarFile, upstreamBytes } from '../scripts/lib/upstream.mjs';
import { bytesFrom, tgz } from './helpers.mjs';

const TGZ = 'https://registry.npmjs.org/@fontsource/inter/-/inter-5.2.8.tgz';
const font = Buffer.from('wOF2 the upstream bytes');

test('SOURCES.txt: a file and its address a line, comments and blanks skipped', () => {
  const m = parseSources('# fonts\n\nfonts/inter.woff2 https://x.example/a.woff2\r\n  bad line with three\n');
  assert.deepEqual([...m], [['fonts/inter.woff2', 'https://x.example/a.woff2']]);
});

test('a file is read out of a registry tarball by its path', () => {
  const t = tgz({ 'package/files/inter-latin-400.woff2': font, 'package/package.json': '{}' });
  assert.deepEqual(tarFile(t, 'package/files/inter-latin-400.woff2'), font);
  assert.equal(tarFile(t, 'package/files/none.woff2'), null);
});

test('the tarball form is fetched from registry.npmjs.org only, and https only', async () => {
  const table = { [TGZ]: tgz({ 'package/files/a.woff2': font }) };
  assert.deepEqual(await upstreamBytes(`${TGZ}#package/files/a.woff2`, bytesFrom(table)), font);
  // Without npm's folder, as the engine's kit takes it too.
  assert.deepEqual(await upstreamBytes(`${TGZ}#files/a.woff2`, bytesFrom(table)), font);
  await assert.rejects(upstreamBytes('https://evil.example/x.tgz#package/files/a.woff2', bytesFrom(table)), /registry\.npmjs\.org only/);
  await assert.rejects(upstreamBytes('http://registry.npmjs.org/x.tgz#a', bytesFrom(table)), /not https/);
  await assert.rejects(upstreamBytes(`${TGZ}#package/files/b.woff2`, bytesFrom(table)), /is not in/);
  await assert.rejects(upstreamBytes('not an address', bytesFrom(table)), /is not an address/);
});

test('the older form is fetched as it is', async () => {
  const url = 'https://cdn.example/fonts/a.woff2';
  assert.deepEqual(await upstreamBytes(url, bytesFrom({ [url]: font })), font);
});

test('each font: same, different, or not compared, with the reason', async () => {
  const table = { [TGZ]: tgz({ 'package/files/a.woff2': font, 'package/files/b.woff2': 'other' }) };
  const files = new Map([
    ['SOURCES.txt', Buffer.from(`fonts/a.woff2 ${TGZ}#package/files/a.woff2\nfonts/b.woff2 ${TGZ}#package/files/b.woff2\nfonts/c.woff2 https://gone.example/c.woff2\n`)],
    ['fonts/a.woff2', font],
    ['fonts/b.woff2', font],
    ['fonts/c.woff2', font],
    ['fonts/d.woff2', font],
    ['skin.json', Buffer.from('{}')],
  ]);
  const out = await compareFonts(files, { fetchBytes: bytesFrom(table) });
  assert.deepEqual(out.map((o) => [o.file, o.same]), [['fonts/a.woff2', true], ['fonts/b.woff2', false], ['fonts/c.woff2', null], ['fonts/d.woff2', null]]);
  assert.match(out[2].why, /couldn't be compared/);
  assert.match(out[3].why, /isn't named in SOURCES\.txt/);
});
