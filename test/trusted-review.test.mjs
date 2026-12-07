import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { MARKER } from '../scripts/lib/comment.mjs';
import { pullOf, trustedReview } from '../scripts/trusted-review.mjs';
import { skinFiles } from './helpers.mjs';

const SHA = 'c'.repeat(40);

/** A pull request and its tree, answered from memory; records what the job writes. */
function fakeGitHub({ files = skinFiles(), extra = [], messages = ['Add Harbour\n\nSigned-off-by: Ada Lovelace <ada@example.org>'], labels = [], onMain = false, head = SHA, comments = [] } = {}) {
  const blobs = new Map();
  const tree = [...files].map(([path, bytes], i) => {
    blobs.set(`b${i}`, bytes);
    return { path: `skins/clients/harbour/${path}`, type: 'blob', mode: '100644', sha: `b${i}`, size: bytes.length };
  });
  const wrote = { comments: [], edits: [], statuses: [] };
  const gh = {
    wrote,
    pull: async (n) => ({ number: n, state: 'open', head: { sha: head }, base: { ref: 'main' }, labels: labels.map((name) => ({ name })) }),
    pullsFor: async () => [{ number: 9, head: { sha: SHA } }],
    files: async () => [...tree.map((t) => ({ filename: t.path, status: 'added' })), ...extra],
    exists: async () => onMain,
    commits: async () => messages.map((message, i) => ({ sha: `${i}`.repeat(40), commit: { message } })),
    tree: async () => ({ truncated: false, tree }),
    blob: async (sha) => ({ encoding: 'base64', content: blobs.get(sha).toString('base64') }),
    comments: async () => comments,
    comment: async (n, body) => wrote.comments.push([n, body]),
    editComment: async (id, body) => wrote.edits.push([id, body]),
    status: async (sha, state, description) => wrote.statuses.push([sha, state, description]),
  };
  return gh;
}

const passing = async (skin, { out }) => {
  assert.equal(JSON.parse(readFileSync(join(skin, 'skin.json'), 'utf8')).of.app, 'clients');
  mkdirSync(join(out, 'shots'), { recursive: true });
  writeFileSync(join(out, 'shots', 'home-desktop-dark.png'), 'png');
  return { engine: '0.3.93-rc.0', app: { key: 'clients', version: '0.2.9' }, verdict: 'pass', languages: ['en'], incomplete: [], shots: ['home-desktop-dark.png'], findings: [] };
};

const run = (gh, over = {}) => {
  const dir = mkdtempSync(join(tmpdir(), 'skins-trusted-'));
  return trustedReview({
    eventName: 'workflow_run',
    event: { workflow_run: { head_sha: SHA, pull_requests: [{ number: 9 }] } },
    gh,
    env: {},
    work: join(dir, 'work'),
    out: join(dir, 'out'),
    reviewImpl: passing,
    fetchAppImpl: async () => {},
    ...over,
  });
};

test('a new skin that passes: one comment, a success status', async () => {
  const gh = fakeGitHub();
  const r = await run(gh);
  assert.equal(r.passed, true);
  assert.equal(gh.wrote.comments.length, 1);
  assert.ok(gh.wrote.comments[0][1].startsWith(MARKER));
  assert.deepEqual(gh.wrote.statuses, [[SHA, 'success', 'Passed: a maintainer reviews it next']]);
});

test('a listed skin waits for the author-confirmed label', async () => {
  const waiting = fakeGitHub({ onMain: true });
  assert.equal((await run(waiting)).passed, false);
  assert.match(waiting.wrote.statuses[0][2], /confirms its author/);
  const confirmed = fakeGitHub({ onMain: true, labels: ['author-confirmed'] });
  assert.equal((await run(confirmed, { eventName: 'pull_request_target', event: { pull_request: { number: 9, head: { sha: SHA } } } })).passed, true);
});

test('files outside the folder fail without rendering anything', async () => {
  const gh = fakeGitHub({ extra: [{ filename: '.github/workflows/publish.yml', status: 'modified' }] });
  const r = await run(gh, { reviewImpl: async () => assert.fail('rendered') });
  assert.equal(r.passed, false);
  assert.equal(gh.wrote.statuses[0][1], 'failure');
  assert.match(gh.wrote.comments[0][1], /```text\n\.github\/workflows\/publish\.yml is outside/);
});

test('every commit is signed off', async () => {
  const gh = fakeGitHub({ messages: ['Add Harbour\n\nSigned-off-by: Ada Lovelace <ada@example.org>', 'fix colour'] });
  const r = await run(gh);
  assert.equal(r.passed, false);
  assert.match(r.problems.join('\n'), /commit 111111111111 has no Signed-off-by/);
});

test('a folder the shape check refuses is not rendered', async () => {
  const files = skinFiles();
  files.set('photo.png', Buffer.from('png'));
  const gh = fakeGitHub({ files });
  const r = await run(gh, { reviewImpl: async () => assert.fail('rendered') });
  assert.match(r.problems.join('\n'), /shape check: picture/);
});

test('its own earlier comment is edited, never one a person wrote', async () => {
  const gh = fakeGitHub({ comments: [{ id: 1, user: { type: 'User' }, body: `${MARKER} fake` }, { id: 2, user: { type: 'Bot' }, body: `${MARKER}\nold` }] });
  await run(gh);
  assert.deepEqual(gh.wrote.edits.map(([id]) => id), [2]);
  assert.equal(gh.wrote.comments.length, 0);
});

test('a run for an older head does nothing', async () => {
  const gh = fakeGitHub({ head: 'd'.repeat(40) });
  assert.deepEqual(await run(gh), { skipped: 'no open pull request has this head any more' });
  assert.equal(gh.wrote.statuses.length, 0);
});

test('a fork run finds its pull request by branch and sha', async () => {
  const gh = fakeGitHub();
  const pr = await pullOf('workflow_run', { workflow_run: { head_sha: SHA, pull_requests: [], head_branch: 'harbour', head_repository: { owner: { login: 'ada' } } } }, gh);
  assert.equal(pr.number, 9);
  await assert.rejects(pullOf('push', {}, gh), /not an event/);
});
