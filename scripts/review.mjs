// Reviews one skin folder (plan 86 P2): the upstream font comparison, then the engine's two halves
// on the pinned app (fetched first with scripts/fetch-app.mjs), merged into <out>/report.json with
// the shots in <out>/shots/.
//
//   node scripts/review.mjs <skin folder> [--work work] [--out out] [--offline]
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';

import { adminium, readFolder, runHalves } from './lib/halves.mjs';
import { readLock } from './lib/lock.mjs';
import { mergeFindings, REPORT_MAX } from './lib/report.mjs';
import { compareFonts } from './lib/upstream.mjs';

export const REVIEW_FORMAT = 'adminium-skins-review/1';

export async function review(skin, { work = 'work', out = 'out', lockPath = 'skins.lock.json', offline = false, run, fetchBytes } = {}) {
  const lock = readLock(lockPath);
  const skinJson = JSON.parse(readFileSync(join(skin, 'skin.json'), 'utf8'));
  const app = String(skinJson?.of?.app ?? '');
  const pin = lock.apps[app];
  if (pin === undefined) throw new Error(`skin.json is for "${app}", which is not an app skins.lock.json pins`);
  const shots = join(out, 'shots');
  mkdirSync(shots, { recursive: true });
  const upstream = await compareFonts(readFolder(skin), fetchBytes === undefined ? {} : { fetchBytes });
  const halves = await runHalves({ skin, app, pin, work, shots, run: run ?? ((args) => adminium(args, { offline })) });
  const merged = mergeFindings({ ...halves, upstream });
  const report = {
    format: REVIEW_FORMAT,
    engine: lock.engine.version,
    app: { key: app, version: pin.version },
    verdict: merged.verdict,
    languages: merged.languages,
    incomplete: merged.incomplete,
    shots: existsSync(shots) ? readdirSync(shots).filter((n) => n.endsWith('.png')).sort() : [],
    findings: merged.findings,
  };
  while (Buffer.byteLength(JSON.stringify(report)) > REPORT_MAX && report.findings.length > 0) report.findings.pop();
  writeFileSync(join(out, 'report.json'), `${JSON.stringify(report, null, 2)}\n`);
  return report;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { work: { type: 'string' }, out: { type: 'string' }, offline: { type: 'boolean' } } });
  review(positionals[0] ?? '.', { work: values.work, out: values.out, offline: values.offline === true }).then(
    (r) => console.log(`${r.verdict === 'pass' ? '✓' : '✗'} ${r.verdict}: ${r.findings.filter((f) => f.level === 'must-fix').length} must-fix, ${r.findings.filter((f) => f.level === 'should-fix').length} should-fix, ${r.shots.length} shot(s)`),
    (err) => {
      console.error(`✗ ${err.message}`);
      process.exit(1);
    },
  );
}
