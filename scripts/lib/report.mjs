// The check's report (plan 86 P5): K1a (`adminium skin check --catalog --json`), K1b
// (`adminium skin preview --review --json`), the upstream font comparison (upstream.mjs) and the
// shots, merged into one `adminium-skin-check/1` document that the site validates
// (adminium-website server/lib/skin-check.mjs `validateReport`) and keeps at most 64 KB of.
export const REPORT_FORMAT = 'adminium-skin-check/1';
export const REPORT_MAX = 1024 * 1024;
const LEVELS = ['must-fix', 'should-fix', 'note'];
const UPSTREAM_CODES = new Set(['font-upstream', 'font-upstream-unchecked']);

/** The JSON document a command printed after its progress lines (`✓ …`), or throws. */
export function jsonTail(stdout) {
  const text = String(stdout);
  const at = text.startsWith('{') ? 0 : text.indexOf('\n{');
  if (at === -1) throw new Error('no JSON in the output');
  return JSON.parse(text.slice(at === 0 ? 0 : at + 1));
}

const finding = (f) => ({
  level: LEVELS.includes(f?.level) ? f.level : 'must-fix',
  code: String(f?.code ?? 'unknown').slice(0, 60),
  where: String(f?.where ?? '').slice(0, 200),
  words: String(f?.words ?? '').slice(0, 500),
});

/**
 * One list of findings from the three halves. The engine's own upstream findings are replaced by
 * this repository's comparison for every font it compared.
 */
export function mergeFindings({ check, rendered, upstream = [] }) {
  const compared = new Set(upstream.filter((u) => u.source !== null).map((u) => u.file));
  const findings = [];
  for (const f of check?.findings ?? []) {
    if (UPSTREAM_CODES.has(f?.code) && compared.has(f.where)) continue;
    findings.push(finding(f));
  }
  for (const u of upstream) {
    if (u.source === null || u.same === true) continue;
    findings.push({ level: 'must-fix', code: 'font-upstream', where: u.file, words: u.why.slice(0, 500) });
  }
  for (const f of rendered?.findings ?? []) findings.push(finding(f));
  const order = { 'must-fix': 0, 'should-fix': 1, note: 2 };
  findings.sort((a, b) => order[a.level] - order[b.level]);
  return {
    verdict: findings.some((f) => f.level === 'must-fix') ? 'changes' : 'pass',
    findings,
    languages: Array.isArray(check?.languages) ? check.languages.filter((l) => typeof l === 'string') : [],
    incomplete: Array.isArray(check?.incomplete) ? check.incomplete.map((i) => ({ language: String(i?.language ?? ''), missing: Array.isArray(i?.missing) ? i.missing.length : 0 })) : [],
  };
}

/**
 * The report for the site: what was dispatched, what ran (`engine` is its version, `app` its key and
 * version), what was found, and how many shots were taken. At most 1 MB.
 */
export function buildReport({ submission, sha512, nonce, engine, app, shots }, merged) {
  const report = {
    format: REPORT_FORMAT,
    submission: Number(submission),
    sha512,
    nonce,
    engine,
    app,
    verdict: merged.verdict,
    languages: merged.languages,
    incomplete: merged.incomplete,
    shots: Number.isInteger(shots) && shots >= 0 ? shots : 0,
    findings: [...merged.findings],
  };
  while (Buffer.byteLength(JSON.stringify(report)) > REPORT_MAX && report.findings.length > 0) report.findings.pop();
  return report;
}

/** A finding for a half that could not run at all (the server refused the skin, a crash). */
export const brokenHalf = (code, words) => ({ findings: [{ level: 'must-fix', code, where: 'package', words }] });
