import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';

import { putShot, shotsConfigFromEnv, signature } from '../scripts/lib/shots.mjs';

const ACCOUNT = '0123456789abcdef0123456789abcdef';

test("SigV4 reproduces AWS's get-vanilla", () => {
  const { sig, signed, scope } = signature({ method: 'GET', url: 'https://example.amazonaws.com/', headers: { host: 'example.amazonaws.com', 'x-amz-date': '20150830T123600Z' },
    payloadSha256: createHash('sha256').update('').digest('hex'), amzDate: '20150830T123600Z', region: 'us-east-1', service: 'service' }, 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY');
  assert.equal(sig, '5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31');
  assert.equal(signed, 'host;x-amz-date');
  assert.equal(scope, '20150830/us-east-1/service/aws4_request');
});

test('no bucket until the owner sets every name; a wrong one is refused', () => {
  assert.equal(shotsConfigFromEnv('REVIEW_SHOTS', {}), null);
  assert.equal(shotsConfigFromEnv('REVIEW_SHOTS', { R2_ACCOUNT_ID: ACCOUNT, REVIEW_SHOTS_BUCKET: 'b' }), null);
  const env = { R2_ACCOUNT_ID: ACCOUNT, REVIEW_SHOTS_BUCKET: 'review-shots', REVIEW_SHOTS_BASE_URL: 'https://shots.example/', REVIEW_SHOTS_ACCESS_KEY_ID: 'id', REVIEW_SHOTS_SECRET_ACCESS_KEY: 's' };
  assert.deepEqual(shotsConfigFromEnv('REVIEW_SHOTS', env), { endpoint: `https://${ACCOUNT}.r2.cloudflarestorage.com`, bucket: 'review-shots', base: 'https://shots.example', id: 'id', secret: 's' });
  assert.throws(() => shotsConfigFromEnv('REVIEW_SHOTS', { ...env, REVIEW_SHOTS_BASE_URL: 'http://plain.example' }), /not what it should be/);
});

test('a shot is PUT signed, under its key only', async () => {
  const cfg = { endpoint: `https://${ACCOUNT}.r2.cloudflarestorage.com`, bucket: 'review-shots', base: 'https://shots.example', id: 'id', secret: 's' };
  const seen = [];
  const url = await putShot(cfg, 'review-shots/pr-3/abcdef012345/home-desktop-dark.png', Buffer.from('png'), {
    now: new Date('2026-12-07T10:00:00Z'),
    fetchImpl: async (u, init) => {
      seen.push([u, init]);
      return { ok: true, status: 200 };
    },
  });
  assert.equal(url, 'https://shots.example/review-shots/pr-3/abcdef012345/home-desktop-dark.png');
  assert.equal(seen[0][0], `${cfg.endpoint}/review-shots/review-shots/pr-3/abcdef012345/home-desktop-dark.png`);
  assert.match(seen[0][1].headers.authorization, /^AWS4-HMAC-SHA256 Credential=id\/20261207\/auto\/s3\/aws4_request, SignedHeaders=cache-control;content-type;host;x-amz-content-sha256;x-amz-date, Signature=[0-9a-f]{64}$/);
  await assert.rejects(putShot(cfg, '../escape.png', Buffer.from('')), /not a shot/);
  await assert.rejects(putShot(cfg, 'a/b.png', Buffer.from(''), { fetchImpl: async () => ({ ok: false, status: 403 }) }), /HTTP 403/);
});
