// Puts PNG shots into an R2 bucket under one prefix (plan 86 P2 `review-shots/`, P3 listing shots),
// with a token that may write only there (CI-2). The names are the owner's to set; nothing here
// invents them:
//
//   review shots   vars R2_ACCOUNT_ID, REVIEW_SHOTS_BUCKET, REVIEW_SHOTS_BASE_URL
//                  secrets REVIEW_SHOTS_ACCESS_KEY_ID, REVIEW_SHOTS_SECRET_ACCESS_KEY
//   listing shots  vars R2_ACCOUNT_ID, LISTING_SHOTS_BUCKET, LISTING_SHOTS_BASE_URL
//                  secrets LISTING_SHOTS_ACCESS_KEY_ID, LISTING_SHOTS_SECRET_ACCESS_KEY
//
// SigV4 as in r2.mjs (vendored, so not changed here), checked against the same AWS test vector.
import { createHash, createHmac } from 'node:crypto';

const sha256Hex = (v) => createHash('sha256').update(v).digest('hex');
const hmac = (k, v) => createHmac('sha256', k).update(v, 'utf8').digest();
const enc = (v, slash = true) => [...Buffer.from(v, 'utf8')].map((b) => {
  const c = String.fromCharCode(b);
  return /[A-Za-z0-9\-._~]/.test(c) || (c === '/' && !slash) ? c : `%${b.toString(16).toUpperCase().padStart(2, '0')}`;
}).join('');

export function signature({ method, url, headers, payloadSha256, amzDate, region = 'auto', service = 's3' }, secret) {
  const u = new URL(url);
  const h = Object.entries(headers).map(([k, v]) => [k.toLowerCase(), String(v).trim()]).sort((a, b) => (a[0] < b[0] ? -1 : 1));
  const signed = h.map(([k]) => k).join(';');
  const canonical = [method, enc(decodeURIComponent(u.pathname), false), '', h.map(([k, v]) => `${k}:${v}\n`).join(''), signed, payloadSha256].join('\n');
  const scope = `${amzDate.slice(0, 8)}/${region}/${service}/aws4_request`;
  const toSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256Hex(canonical)].join('\n');
  const key = hmac(hmac(hmac(hmac(`AWS4${secret}`, amzDate.slice(0, 8)), region), service), 'aws4_request');
  return { signed, scope, sig: createHmac('sha256', key).update(toSign, 'utf8').digest('hex') };
}

// The signer proves itself on AWS's get-vanilla vector when loaded, as r2.mjs does.
if (signature({ method: 'GET', url: 'https://example.amazonaws.com/', headers: { host: 'example.amazonaws.com', 'x-amz-date': '20150830T123600Z' },
  payloadSha256: sha256Hex(''), amzDate: '20150830T123600Z', region: 'us-east-1', service: 'service' }, 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY').sig
  !== '5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31') {
  throw new Error('shots.mjs: the SigV4 signer no longer reproduces AWS get-vanilla');
}

/** The bucket for one kind of shots, or null when the owner hasn't set it up. */
export function shotsConfigFromEnv(prefix, env = process.env) {
  const account = env.R2_ACCOUNT_ID;
  const bucket = env[`${prefix}_BUCKET`];
  const base = env[`${prefix}_BASE_URL`];
  const id = env[`${prefix}_ACCESS_KEY_ID`];
  const secret = env[`${prefix}_SECRET_ACCESS_KEY`];
  if (!account || !bucket || !base || !id || !secret) return null;
  if (!/^[0-9a-f]{32}$/.test(account) || !/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket) || !/^https:\/\/[^\s/]+(\/[^\s]*)?$/.test(base)) {
    throw new Error(`${prefix}: R2_ACCOUNT_ID, ${prefix}_BUCKET or ${prefix}_BASE_URL is not what it should be`);
  }
  return { endpoint: `https://${account}.r2.cloudflarestorage.com`, bucket, base: base.replace(/\/+$/, ''), id, secret };
}

/** PUTs one PNG; returns its public address. */
export async function putShot(cfg, objectKey, png, { fetchImpl = fetch, now = new Date(), cacheControl = 'public, max-age=86400' } = {}) {
  if (!/^[a-z0-9][a-z0-9/._-]{1,300}\.png$/.test(objectKey) || objectKey.includes('..')) throw new Error(`${objectKey} is not a shot's key`);
  const url = `${cfg.endpoint}/${cfg.bucket}/${objectKey}`;
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const payloadSha256 = sha256Hex(png);
  const headers = { 'content-type': 'image/png', 'cache-control': cacheControl, host: new URL(url).host, 'x-amz-date': amzDate, 'x-amz-content-sha256': payloadSha256 };
  const { signed, scope, sig } = signature({ method: 'PUT', url, headers, payloadSha256, amzDate }, cfg.secret);
  const { host: _host, ...sendable } = headers;
  const res = await fetchImpl(url, {
    method: 'PUT', body: png, redirect: 'error', signal: AbortSignal.timeout(60_000),
    headers: { ...sendable, authorization: `AWS4-HMAC-SHA256 Credential=${cfg.id}/${scope}, SignedHeaders=${signed}, Signature=${sig}` },
  });
  if (!res.ok) throw new Error(`PUT ${objectKey}: HTTP ${res.status}`);
  return `${cfg.base}/${objectKey}`;
}
