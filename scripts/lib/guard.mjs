// The path guard (plan 86 P1/P2, CI-1): a pull request changes one skin folder,
// `skins/<app>/<slug>/`, and nothing else: no workflow, no script, no lock, no other folder.
// A folder that is on main already is an existing skin: the PR needs the reviewer to confirm its
// author (the `author-confirmed` label, P7) before the review check can pass.
import { SLUG_RE } from './release.mjs';

export const CONFIRM_LABEL = 'author-confirmed';
const PATH_RE = /^skins\/([a-z][a-z0-9-]{1,79})\/([^/]+)\/(.+)$/;

/**
 * @param {{ filename: string, status?: string, previous_filename?: string }[]} changed the PR's files
 * @param {{ apps: string[] }} rules
 * @returns {{ ok: boolean, folder: { app: string, slug: string } | null, problems: string[] }}
 */
export function guardFiles(changed, { apps }) {
  const problems = [];
  const folders = new Set();
  let folder = null;
  if (!Array.isArray(changed) || changed.length === 0) return { ok: false, folder, problems: ['the pull request changes no file'] };
  for (const f of changed) {
    for (const path of [f.filename, ...(f.previous_filename ? [f.previous_filename] : [])]) {
      const m = PATH_RE.exec(String(path));
      if (m === null) {
        problems.push(`${path} is outside skins/<app>/<slug>/`);
        continue;
      }
      const [, app, slug, rest] = m;
      if (!apps.includes(app)) problems.push(`${path}: "${app}" is not an app the catalog takes skins for`);
      if (!SLUG_RE.test(slug) || slug.length > 40) problems.push(`${path}: "${slug}" is not a slug (a-z, 0-9 and single dashes, at most 40)`);
      if (rest.split('/').some((part) => part === '' || part === '.' || part === '..' || part.startsWith('.'))) problems.push(`${path}: no hidden or empty path parts`);
      folders.add(`${app}/${slug}`);
      folder ??= { app, slug };
    }
  }
  if (folders.size > 1) problems.push(`a pull request changes one skin folder; this one changes ${folders.size}: ${[...folders].sort().join(', ')}`);
  return { ok: problems.length === 0, folder: folders.size === 1 ? folder : null, problems };
}

/** Changed paths from `git diff --name-status` lines, as the API's file objects. */
export function fromNameStatus(text) {
  return String(text).split('\n').filter(Boolean).map((line) => {
    const [status, a, b] = line.split('\t');
    return status.startsWith('R') ? { filename: b, previous_filename: a, status: 'renamed' } : { filename: a, status };
  });
}
