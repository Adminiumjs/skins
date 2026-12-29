// The engine's two halves on one skin folder (plan 86 P2/P3, C3's harness): `adminium skin check
// --catalog` (K1a) and `adminium skin preview --review --shots` (K1b and the shots), on the app and
// add-ons skins.lock.json pins. Shared by the review jobs and the publish job.
//
// The engine runs with an environment that holds no token and, in CI, with no network but loopback
// (scripts/offline.sh: its own network namespace; CI-7 asked for Chromium behind a dead proxy, this
// cuts the whole process off instead). The upstream font comparison needs the network, so it runs
// first, outside (upstream.mjs).
import { execFile } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { brokenHalf, jsonTail } from './report.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const ENGINE = join(ROOT, 'engine/node_modules/@adminiumjs/adminium/dist/cli/index.js');
const MANIFEST = join(ROOT, 'engine/node_modules/@adminiumjs/adminium/node_modules/@adminium/manifest/dist/index.js');

/** What the pinned engine itself says against a manifest when somebody installs the package: '' when nothing. */
export async function manifestProblem(manifest) {
  const { validateManifest } = await import(pathToFileURL(MANIFEST).href);
  const said = validateManifest(manifest);
  return said.ok ? '' : said.issues.map((i) => `${i.path}: ${i.message}`).join('; ');
}

export const OFFLINE = join(ROOT, 'scripts/offline.sh');
const HALF_TIMEOUT_MS = 10 * 60_000;
const KEPT_ENV = ['PATH', 'HOME', 'LANG', 'TMPDIR', 'RUNNER_TEMP', 'PLAYWRIGHT_BROWSERS_PATH', 'CI'];

export const cleanEnv = (env) => Object.fromEntries(KEPT_ENV.filter((k) => env[k] !== undefined).map((k) => [k, env[k]]));

/** Runs the engine's CLI: `{ code, stdout, stderr }`; 0 and 2 (something must be fixed) are answers. */
export function adminium(args, { env = process.env, offline = false } = {}) {
  const [cmd, argv] = offline ? [OFFLINE, [process.execPath, ENGINE, ...args]] : [process.execPath, [ENGINE, ...args]];
  return new Promise((done) => {
    execFile(cmd, argv, { env: cleanEnv(env), timeout: HALF_TIMEOUT_MS, maxBuffer: 32 * 1024 * 1024 }, (err, stdout, stderr) => {
      done({ code: err === null ? 0 : typeof err.code === 'number' ? err.code : -1, stdout: String(stdout), stderr: String(stderr) });
    });
  });
}

/** One half's JSON, or a finding saying why there is none. */
export function halfOf(name, run) {
  if (run.code !== 0 && run.code !== 2) return brokenHalf(`${name}-failed`, `adminium skin ${name} stopped (exit ${run.code}): ${(run.stderr || run.stdout).trim().split('\n').slice(-3).join(' ').slice(0, 400)}`);
  try {
    return jsonTail(run.stdout);
  } catch (err) {
    return brokenHalf(`${name}-failed`, `adminium skin ${name} printed no review: ${err.message}`);
  }
}

export function readFolder(dir) {
  const files = new Map();
  const walk = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.isFile()) files.set(relative(dir, p).split('\\').join('/'), readFileSync(p));
    }
  };
  walk(dir);
  return files;
}

/**
 * Both halves on `skin` (a folder) for the pinned `app`: the check, then the drawn review with the
 * shots into `shots` (null: no shots). `work` holds app/<key>-<version>.tgz and add-ons/.
 */
export async function runHalves({ skin, app, pin, work, shots, run }) {
  const appTgz = join(work, 'app', `${app}-${pin.version}.tgz`);
  const check = halfOf('check', await run(['skin', 'check', skin, '--catalog', '--json', '--package', appTgz]));
  const paths = pin.paths.flatMap((p) => ['--path', p === '' ? '/' : p]);
  const rendered = halfOf('preview', await run(['skin', 'preview', skin, '--package', appTgz, '--add-ons', join(work, 'add-ons'), '--review', '--json',
    ...(shots === null ? [] : ['--shots', shots]), ...paths]));
  return { check, rendered };
}
