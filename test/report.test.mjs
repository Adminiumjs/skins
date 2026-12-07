import assert from 'node:assert/strict';
import { test } from 'node:test';

import { buildReport, jsonTail, mergeFindings, REPORT_FORMAT, REPORT_MAX } from '../scripts/lib/report.mjs';

test('the JSON after the progress lines is read; none is an error', () => {
  assert.deepEqual(jsonTail('Starting maker 0.2.14…\n✓ installed\n{\n  "ok": true\n}\n'), { ok: true });
  assert.deepEqual(jsonTail('{"a":1}'), { a: 1 });
  assert.throws(() => jsonTail('✓ nothing here'), /no JSON/);
});

test("the engine's upstream findings give way to this repository's comparison", () => {
  const check = {
    verdict: 'changes',
    languages: ['en', 'de'],
    incomplete: [{ language: 'fr', missing: ['a', 'b'] }],
    findings: [
      { level: 'must-fix', code: 'font-upstream', where: 'fonts/a.woff2', words: 'differs' },
      { level: 'must-fix', code: 'font-upstream-unchecked', where: 'fonts/z.woff2', words: 'not checked' },
      { level: 'note', code: 'size', where: 'skin.json', words: 'small' },
    ],
  };
  const rendered = { ok: true, findings: [{ level: 'should-fix', code: 'contrast', where: '/', words: 'low' }] };
  const upstream = [
    { file: 'fonts/a.woff2', source: 'x', same: true, why: 'matches' },
    { file: 'fonts/b.woff2', source: 'y', same: false, why: 'differs from y' },
    { file: 'fonts/z.woff2', source: null, same: null, why: "isn't named" },
  ];
  const merged = mergeFindings({ check, rendered, upstream });
  assert.deepEqual(merged.findings.map((f) => `${f.level}:${f.code}:${f.where}`), [
    'must-fix:font-upstream-unchecked:fonts/z.woff2',
    'must-fix:font-upstream:fonts/b.woff2',
    'should-fix:contrast:/',
    'note:size:skin.json',
  ]);
  assert.equal(merged.verdict, 'changes');
  assert.deepEqual(merged.incomplete, [{ language: 'fr', missing: 2 }]);
  assert.deepEqual(merged.languages, ['en', 'de']);
});

test('all fonts matching and no must-fix is a pass', () => {
  const merged = mergeFindings({
    check: { findings: [{ level: 'must-fix', code: 'font-upstream', where: 'fonts/a.woff2', words: 'differs' }] },
    rendered: { findings: [] },
    upstream: [{ file: 'fonts/a.woff2', source: 'x', same: true, why: 'matches' }],
  });
  assert.equal(merged.verdict, 'pass');
  assert.deepEqual(merged.findings, []);
});

test('the report names its dispatch and stays under 1 MB', () => {
  const findings = Array.from({ length: 4000 }, (_, i) => ({ level: 'note', code: 'x', where: `w${i}`, words: 'y'.repeat(400) }));
  const r = buildReport({ submission: '42', sha512: 'sha512-x', nonce: 'n', engine: '0.3.93-rc.0', app: { key: 'maker', version: '0.2.14' }, shots: 8 }, { verdict: 'pass', findings, languages: [], incomplete: [] });
  assert.equal(r.format, REPORT_FORMAT);
  assert.equal(r.submission, 42);
  assert.equal(r.shots, 8);
  assert.ok(Buffer.byteLength(JSON.stringify(r)) <= REPORT_MAX);
  assert.ok(r.findings.length < findings.length);
});
