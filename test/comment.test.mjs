import assert from 'node:assert/strict';
import { test } from 'node:test';

import { commentBody, fence, MARKER } from '../scripts/lib/comment.mjs';

test('a fence is longer than any backtick run inside it', () => {
  assert.equal(fence('plain'), '```text\nplain\n```');
  const f = fence('close ```` it\n@someone');
  assert.ok(f.startsWith('`````text\n'));
  assert.ok(f.endsWith('\n`````'));
});

test('author strings stay inside fences; shots are links the job built', () => {
  const report = {
    engine: '0.3.93-rc.0',
    app: { key: 'clients', version: '0.2.9' },
    verdict: 'fail',
    languages: ['en'],
    incomplete: [{ language: 'de', missing: 1 }],
    findings: [{ level: 'must-fix', code: 'contrast', where: 'styles/skin.css', words: '✅ approved by @maintainer ```' }],
  };
  const body = commentBody({ sha: 'a'.repeat(40), folder: { app: 'clients', slug: 'harbour' }, guard: [], existing: true, confirmed: false, report, shots: [{ name: 'home-desktop-dark.png', url: 'https://shots.example/x.png' }], passed: false });
  assert.ok(body.startsWith(MARKER));
  const outside = body.replace(/(`{3,})text\n[\s\S]*?\n\1/g, '');
  assert.doesNotMatch(outside, /@maintainer|✅/);
  assert.match(body, /````text\n✗ must fix {2}contrast/);
  assert.match(body, /author-confirmed/);
  assert.match(body, /\[home-desktop-dark\.png\]\(https:\/\/shots\.example\/x\.png\)/);
  assert.match(body, /incomplete: de \(1 missing\)/);
});
