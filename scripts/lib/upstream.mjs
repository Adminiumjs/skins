// A catalog skin's fonts are the upstream OFL files its SOURCES.txt names, unchanged (plan 86 §5.2).
// This compares each `fonts/*.woff2` with its upstream file by sha256, reading the address the
// way the engine's `upstreamFile` does (apps/server/src/designer/skin/fonts.ts):
//
//   <npm tarball url>#<path inside it>   the Designer and `skin new` write this form: the tarball
//                                        is fetched from registry.npmjs.org (only there) and the
//                                        file read out of it; the path as npm lists it
//                                        (`package/files/…`) or without npm's folder (`files/…`),
//                                        both of which the engine's kit takes;
//   https://…/<file>.woff2               the older form, fetched as it is (https only).
//
// The engine's own `skin check --catalog` at 0.3.93-rc.0 fetches the first form as a plain
// address and so can never match it; the report takes this comparison instead (report.mjs).
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';

export const TARBALL_HOSTS = new Set(['registry.npmjs.org']);
const TARBALL_MAX = 16 * 1024 * 1024;
const FILE_MAX = 2 * 1024 * 1024;

/** SOURCES.txt: `<file> <address>` a line, `#` comments and blank lines skipped. */
export function parseSources(text) {
  const out = new Map();
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim();
    if (line === '' || line.startsWith('#')) continue;
    const m = /^(\S+)\s+(\S+)$/.exec(line);
    if (m !== null) out.set(m[1], m[2]);
  }
  return out;
}

/** The entries of a (trusted, registry) tarball, enough to find one file: ustar names, pax paths. */
export function tarFile(tgz, wanted) {
  const tar = gunzipSync(tgz, { maxOutputLength: 64 * 1024 * 1024 });
  let at = 0;
  let pax;
  while (at + 512 <= tar.length) {
    const h = tar.subarray(at, at + 512);
    if (h.every((b) => b === 0)) break;
    const field = (from, len) => {
      const s = h.subarray(from, from + len);
      const end = s.indexOf(0);
      return s.subarray(0, end === -1 ? len : end).toString('utf8');
    };
    const size = Number.parseInt(field(124, 12).trim() || '0', 8);
    const type = String.fromCharCode(h[156] || 48);
    const prefix = field(257, 6).startsWith('ustar') ? field(345, 155) : '';
    const name = prefix === '' ? field(0, 100) : `${prefix}/${field(0, 100)}`;
    const data = tar.subarray(at + 512, at + 512 + size);
    at += 512 + Math.ceil(size / 512) * 512;
    if (type === 'x') {
      pax = /(?:^|\n)\d+ path=([^\n]*)\n/.exec(data.toString('utf8'))?.[1];
      continue;
    }
    const path = pax ?? name;
    pax = undefined;
    if ((type === '0' || type === '\0') && path === wanted) return Buffer.from(data);
  }
  return null;
}

/** An upstream file's bytes by its SOURCES.txt address; throws with the reason. */
export async function upstreamBytes(address, fetchBytes) {
  let url;
  const hash = address.indexOf('#');
  try {
    url = new URL(hash === -1 ? address : address.slice(0, hash));
  } catch {
    throw new Error(`"${address}" is not an address`);
  }
  if (url.protocol !== 'https:') throw new Error(`"${address}" is not https`);
  if (hash !== -1 && /\.tgz$/.test(url.pathname)) {
    if (!TARBALL_HOSTS.has(url.hostname)) throw new Error(`a package tarball is read from registry.npmjs.org only, not ${url.hostname}`);
    const path = address.slice(hash + 1);
    // npm keeps a package under `package/`; an address may name the file with or without it, as the engine reads it.
    const tgz = await fetchBytes(url.href, TARBALL_MAX);
    const file = tarFile(tgz, path) ?? (path.startsWith('package/') ? null : tarFile(tgz, `package/${path}`));
    if (file === null) throw new Error(`${path} is not in ${url.href}`);
    return file;
  }
  return fetchBytes(url.href, FILE_MAX);
}

export async function fetchCapped(url, maxBytes) {
  const res = await fetch(url, { redirect: 'error', headers: { 'user-agent': 'adminiumjs-skins-check' }, signal: AbortSignal.timeout(60_000) });
  if (!res.ok) throw new Error(`${url} answered HTTP ${res.status}`);
  const chunks = [];
  let total = 0;
  for await (const chunk of res.body) {
    total += chunk.byteLength;
    if (total > maxBytes) throw new Error(`${url} is over ${maxBytes} bytes`);
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

const sha256 = (b) => createHash('sha256').update(b).digest('hex');

/**
 * Each font file of the skin against its upstream: `{ file, source, same, why }`, where `same` is
 * true (equal), false (different) or null (not compared: no line, or the fetch failed).
 */
export async function compareFonts(files, { fetchBytes = fetchCapped } = {}) {
  const sources = parseSources(files.has('SOURCES.txt') ? Buffer.from(files.get('SOURCES.txt')).toString('utf8') : '');
  const out = [];
  for (const [file, bytes] of files) {
    if (!file.endsWith('.woff2')) continue;
    const source = sources.get(file) ?? null;
    if (source === null) {
      out.push({ file, source, same: null, why: `isn't named in SOURCES.txt: add a line "${file} <upstream address>"` });
      continue;
    }
    try {
      const up = await upstreamBytes(source, fetchBytes);
      const same = sha256(up) === sha256(bytes);
      out.push({ file, source, same, why: same ? 'matches its upstream file' : `differs from the file at ${source}: a catalog skin carries the upstream OFL file unchanged` });
    } catch (err) {
      out.push({ file, source, same: null, why: `couldn't be compared with ${source}: ${err.message}` });
    }
  }
  return out;
}
