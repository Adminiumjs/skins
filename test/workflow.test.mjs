// The workflows are read as text: every action pinned by commit, no expression spliced into a shell,
// and each job's token no wider than it needs (CI-1, CI-6).
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const flows = readdirSync('.github/workflows').map((f) => [f, readFileSync(`.github/workflows/${f}`, 'utf8')]);
const read = (f) => readFileSync(`.github/workflows/${f}`, 'utf8');

test('every action is pinned to a 40-hex commit', () => {
  for (const [file, text] of flows) {
    for (const m of text.matchAll(/^\s*-?\s*uses:\s*(\S+)/gm)) assert.match(m[1], /^[\w.-]+\/[\w.-]+@[0-9a-f]{40}$/, `${file}: ${m[1]}`);
  }
});

test('no expression is spliced into a run: block', () => {
  for (const [file, text] of flows) {
    const runs = text.split('\n').reduce((acc, line) => {
      const indent = line.search(/\S/);
      if (/^\s*-?\s*run:/.test(line)) acc.push({ indent, lines: [line] });
      else if (acc.length > 0 && acc.at(-1).open !== false && (line.trim() === '' || indent > acc.at(-1).indent)) acc.at(-1).lines.push(line);
      else if (acc.length > 0) acc.at(-1).open = false;
      return acc;
    }, []);
    for (const r of runs) assert.doesNotMatch(r.lines.join('\n'), /\$\{\{/, `${file}: ${r.lines[0].trim()}`);
  }
});

test('every checkout keeps no credentials', () => {
  for (const [file, text] of flows) {
    const checkouts = text.split('uses: actions/checkout@').length - 1;
    assert.equal(text.split('persist-credentials: false').length - 1, checkouts, file);
  }
});

test('the untrusted review: pull_request, read-only, no secret, offline', () => {
  const text = read('review.yml');
  assert.match(text, /^on:\n {2}pull_request:/m);
  assert.doesNotMatch(text, /pull_request_target|secrets\.|vars\.|write/);
  assert.match(text, /^permissions:\n {2}contents: read$/m);
  assert.match(text, /scripts\/guard\.mjs/);
  assert.match(text, /review\.mjs "\$FOLDER" --offline/);
  assert.match(text, /cancel-in-progress: true/);
});

test('the trusted review: main only, its three permissions, never the head checked out', () => {
  const text = read('review-trusted.yml');
  assert.match(text, /workflow_run:\n {4}workflows: \[Review\]/);
  assert.match(text, /^permissions: \{\}$/m);
  assert.match(text, /permissions:\n {6}contents: read\n {6}pull-requests: write\n {6}statuses: write\n/);
  assert.match(text, /ref: \$\{\{ github\.event\.repository\.default_branch \}\}/);
  assert.doesNotMatch(text, /ref: \$\{\{ github\.event\.(pull_request|workflow_run)|actions\/download-artifact|actions\/cache/);
  assert.doesNotMatch(text, /R2_ACCESS_KEY_ID|R2_BUCKET/, 'the downloads bucket is never here');
});

test('publishing: pushes to main only, a read-only token, the ledger by deploy key, never cancelled half way', () => {
  const text = read('publish.yml');
  assert.match(text, /push:\n {4}branches: \[main\]/);
  assert.doesNotMatch(text, /pull_request|contents: write/);
  assert.match(text, /permissions:\n {6}contents: read/);
  assert.match(text, /cancel-in-progress: false/);
  const commit = text.slice(text.indexOf('- name: Commit the ledger'));
  assert.match(commit, /DEPLOY_KEY: \$\{\{ secrets\.SKINS_LEDGER_DEPLOY_KEY \}\}/);
  assert.match(commit, /StrictHostKeyChecking=yes/);
  assert.equal(text.split('SKINS_LEDGER_DEPLOY_KEY }}').length - 1, 1, 'the key is in one step only');
});
