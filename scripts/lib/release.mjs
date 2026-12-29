// One catalog skin's release (plan 86 P3): what merging its folder publishes. The folder has no
// manifest.json (P1, F-6): it is generated here, with the package.json the site's release sync reads,
// and N8's defaultLanguage applied to the packed skin.json (the folder in git is left as it is).
//
//   key        skin-<app>-<slug>
//   version    the newest ledger version's patch + 1, or 1.0.0 (adminium-website accept --update
//              names the same number for the author's update note)
//   publisher  adminium (Q4 A); the description says "by <credit>"
//   attaches   the app, with no range: Adminium refuses a skin that names one (its contract says what it fits)
//   floor      the engine the lock checks with, without a pre-release tail
import { repack, sha512Of } from './skin-package.mjs';
import { creditOf, withDefaultLanguage } from './skin.mjs';

export const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const PLAIN_RE = /^(\d+)\.(\d+)\.(\d+)$/;

export const keyOf = (app, slug) => `skin-${app}-${slug}`;

/** The next version of `key` by the ledger's rows. */
export function nextVersion(ledger, key) {
  const versions = (ledger?.releases ?? []).filter((r) => r.key === key).map((r) => PLAIN_RE.exec(r.version)).filter(Boolean)
    .map((m) => m.slice(1, 4).map(Number));
  if (versions.length === 0) return '1.0.0';
  versions.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
  const [major, minor, patch] = versions.at(-1);
  return `${major}.${minor}.${patch + 1}`;
}

/**
 * The release of one folder's files: `{ key, version, manifest, packageJson, files, bytes, integrity }`,
 * `files` being what is packed (skin.json with N8 applied, manifest.json, package.json, the rest as is).
 */
export function buildRelease({ app, slug, files, version, lock }) {
  if (!SLUG_RE.test(slug)) throw new Error(`${slug} is not a slug`);
  const pin = lock.apps[app];
  if (pin === undefined) throw new Error(`${app} is not an app the catalog takes skins for`);
  if (!files.has('skin.json')) throw new Error(`skins/${app}/${slug} has no skin.json`);
  for (const name of ['manifest.json', 'package.json']) if (files.has(name)) throw new Error(`skins/${app}/${slug}/${name}: a skin folder carries none (it is made at publish)`);
  const skin = JSON.parse(Buffer.from(files.get('skin.json')).toString('utf8'));
  if (skin?.of?.app !== app) throw new Error(`skins/${app}/${slug}/skin.json is for ${skin?.of?.app}, not ${app}`);
  if (typeof skin.of.contract !== 'string') throw new Error(`skins/${app}/${slug}/skin.json names no contract`);
  const name = typeof skin.name === 'string' && skin.name.trim() !== '' ? skin.name.trim().slice(0, 60) : slug;
  const credit = creditOf(files.has('AUTHORS.txt') ? Buffer.from(files.get('AUTHORS.txt')).toString('utf8') : '') ?? 'an author';
  const key = keyOf(app, slug);
  const floor = lock.engine.version.replace(/-.*$/, '');
  const { skin: packed } = withDefaultLanguage(skin);
  const assets = [...files.keys()].filter((p) => p !== 'skin.json').sort();
  const manifest = {
    kind: 'add-on',
    manifestVersion: 1,
    key,
    name,
    version,
    publisher: { id: 'adminium', name: 'Adminium' },
    license: 'MIT',
    description: { key: 'description', fallback: `${name}, a look for ${app} by ${credit}.` },
    categories: ['skin'],
    compatibility: { minAdminiumVersion: floor },
    addOn: {
      attaches: [{ app }],
      connect: { kind: 'none' },
      skin: { of: { app, contract: skin.of.contract }, data: 'skin.json', assets },
    },
  };
  const packageJson = { name: `@adminiumjs/add-on-${key}`, version, description: manifest.description.fallback, license: 'MIT', private: true };
  const out = new Map(files);
  out.set('skin.json', Buffer.from(`${JSON.stringify(packed, null, 2)}\n`));
  out.set('manifest.json', Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`));
  out.set('package.json', Buffer.from(`${JSON.stringify(packageJson, null, 2)}\n`));
  const bytes = Buffer.from(repack(out));
  return { key, version, manifest, packageJson, files: out, bytes, integrity: sha512Of(bytes) };
}

/** The ledger with one more row (rows of a key stay in version order; the file's shape is the add-ons ledger's). */
export function withRow(ledger, release, publishedAt, extra = {}) {
  const row = { name: release.packageJson.name, key: release.key, version: release.version, integrity: release.integrity, fileCount: release.files.size, publishedAt, ...extra };
  if ((ledger.releases ?? []).some((r) => r.key === row.key && r.version === row.version)) throw new Error(`${row.key} ${row.version} is in the ledger already`);
  return { schemaVersion: 1, releases: [...(ledger.releases ?? []), row] };
}
