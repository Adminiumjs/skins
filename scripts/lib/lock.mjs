// skins.lock.json: what the check runs on. The engine is pinned twice: its npm package by sha512
// (engine/package-lock.json, installed with `npm ci`) and the release commit for the record; each
// app and each add-on an app requires by its released package's sha512, as the marketplace lists it.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const APP_RE = /^[a-z][a-z0-9-]{1,79}$/;
const VERSION_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const SHA512_RE = /^sha512-[A-Za-z0-9+/]{86}==$/;

export function readLock(path) {
  return checkLock(JSON.parse(readFileSync(path, 'utf8')));
}

/** The lock, or throws what is wrong with it. */
export function checkLock(lock) {
  if (lock?.format !== 'adminium-skins-lock/1') throw new Error('skins.lock.json: format is not adminium-skins-lock/1');
  const e = lock.engine;
  if (e?.package !== '@adminiumjs/adminium' || !VERSION_RE.test(e.version ?? '') || !/^[0-9a-f]{40}$/.test(e.commit ?? '') || !SHA512_RE.test(e.integrity ?? '')) {
    throw new Error('skins.lock.json: the engine needs package, version, a 40-hex commit and its sha512');
  }
  for (const [key, app] of Object.entries(lock.apps ?? {})) {
    if (!APP_RE.test(key)) throw new Error(`skins.lock.json: "${key}" is not an app key`);
    if (!VERSION_RE.test(app?.version ?? '') || !SHA512_RE.test(app?.integrity ?? '')) throw new Error(`skins.lock.json: ${key} needs a version and its sha512`);
    if (app.url !== `https://downloads.adminium.dev/apps/${key}/${key}-${app.version}.tgz`) throw new Error(`skins.lock.json: ${key}'s url is not its downloads.adminium.dev address`);
    if (!Array.isArray(app.requires) || app.requires.some((r) => lock.addOns?.[r] === undefined)) throw new Error(`skins.lock.json: ${key} requires an add-on the lock doesn't pin`);
    if (!Array.isArray(app.paths) || app.paths.length === 0 || app.paths.some((p) => typeof p !== 'string' || !/^[A-Za-z0-9/_.?=&%-]{0,200}$/.test(p) || p.startsWith('//'))) {
      throw new Error(`skins.lock.json: ${key}'s paths are customer paths ("" is the home)`);
    }
  }
  for (const [key, addOn] of Object.entries(lock.addOns ?? {})) {
    if (!APP_RE.test(key) || !VERSION_RE.test(addOn?.version ?? '') || !SHA512_RE.test(addOn?.integrity ?? '')) throw new Error(`skins.lock.json: add-on ${key} needs a version and its sha512`);
    if (addOn.url !== `https://downloads.adminium.dev/add-ons/${key}/${key}-${addOn.version}.tgz`) throw new Error(`skins.lock.json: add-on ${key}'s url is not its downloads.adminium.dev address`);
  }
  return lock;
}

/** The engine's pin in engine/package-lock.json must be the lock's. */
export function checkEngineLock(lock, packageLock) {
  const pinned = packageLock?.packages?.['node_modules/@adminiumjs/adminium'];
  if (pinned?.version !== lock.engine.version || pinned?.integrity !== lock.engine.integrity) {
    throw new Error('engine/package-lock.json pins another @adminiumjs/adminium than skins.lock.json');
  }
}

export const sha512Of = (bytes) => `sha512-${createHash('sha512').update(bytes).digest('base64')}`;
