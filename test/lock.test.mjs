import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { checkEngineLock, checkLock, readLock } from '../scripts/lib/lock.mjs';
import { refreshed } from '../scripts/update-lock.mjs';

const lock = () => JSON.parse(readFileSync('skins.lock.json', 'utf8'));
const packageLock = () => JSON.parse(readFileSync('engine/package-lock.json', 'utf8'));
const ELEVEN = ['bookings', 'clients', 'clinic', 'crm', 'ecommerce-shop', 'events', 'hotel', 'maker', 'ordering', 'pos', 'printing'];

test('the lock pins the engine and the eleven apps the catalog takes skins for', () => {
  const l = readLock('skins.lock.json');
  assert.deepEqual(Object.keys(l.apps).sort(), ELEVEN);
  checkEngineLock(l, packageLock());
});

test('a lock with a bad pin is refused', () => {
  const bad = (edit) => {
    const l = lock();
    edit(l);
    return () => checkLock(l);
  };
  assert.throws(bad((l) => (l.engine.commit = 'main')), /40-hex commit/);
  assert.throws(bad((l) => (l.apps.maker.integrity = 'sha1-x')), /needs a version and its sha512/);
  assert.throws(bad((l) => (l.apps.maker.url = 'https://evil.example/maker.tgz')), /downloads\.adminium\.dev/);
  assert.throws(bad((l) => (l.apps.maker.paths = ['//evil.example'])), /customer paths/);
  assert.throws(bad((l) => delete l.addOns.customiser), /doesn't pin/);
  assert.throws(() => checkEngineLock({ engine: { version: '9.9.9', integrity: 'x' } }, packageLock()), /another @adminiumjs\/adminium/);
});

test('a refresh takes the shelves, keeps the paths, and pins the add-ons the apps now need', () => {
  const old = lock();
  old.apps.hotel.paths = ['', 'rooms'];
  const sha = (c) => `sha512-${c.repeat(86)}==`;
  const apps = new Map(Object.keys(old.apps).map((k) => [k, { version: '9.0.0', integrity: sha('A'), addOns: { requires: k === 'pos' ? [{ key: 'invoices' }] : [] } }]));
  const addOns = new Map([['invoices', { version: '2.0.0', integrity: sha('B') }]]);
  const next = refreshed(old, packageLock(), { apps, addOns });
  assert.equal(next.apps.hotel.version, '9.0.0');
  assert.deepEqual(next.apps.hotel.paths, ['', 'rooms']);
  assert.deepEqual(next.apps.pos.requires, ['invoices']);
  assert.deepEqual(Object.keys(next.addOns), ['invoices']);
  apps.delete('crm');
  assert.throws(() => refreshed(old, packageLock(), { apps, addOns }), /no release of crm/);
});
