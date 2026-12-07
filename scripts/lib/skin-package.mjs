/**
 * VENDORED from adminium-website `server/lib/skin-package.mjs` (paper-redesign 6278fe3): keep the
 * two the same. The check workflow reads the package the site stored with the same strict reader
 * that judged the upload, so both see the same files.
 *
 * The shape check of an uploaded skin package (plan 86 P4; critique F-3, F-4, F-5). It runs on the
 * upload before anything is stored, and again in the accept script. It is NOT the skin check (K1,
 * `@adminiumjs/skin-kit/testing`), which judges the skin itself and runs in the private check
 * workflow (P5). This only makes sure the file is a catalog skin package and nothing else, so the
 * file every later step reads is one this code understood the same way:
 *
 *  - a gzip'd tar of at most 20 MB, read as a stream (one upload in memory at a time, F-3): the
 *    archive is never held whole, only the entries it keeps (at most 4 MB in all);
 *  - a strict tar reader (F-5): every header's checksum verified; ustar names; a pax header may
 *    carry exactly one record, `path`, and nothing else; no `g`, GNU long-name or other headers;
 *    the archive must end with zero blocks, and nothing but zeros may follow them;
 *  - regular files and folders only: no links, devices or fifos; no absolute path, no `..`; no two
 *    names that differ only by case (they overwrite each other on a Mac);
 *  - at most 80 entries; files of the types a catalog skin carries (F-4): `skin.json`, an optional
 *    `manifest.json`, CSS, WOFF2 fonts (600 KB in all), text files, a README.md or LICENSE. **No
 *    pictures** (Q6 B: patterns through CSS only): no PNG/JPG/WebP/AVIF/GIF/SVG, no `asset:`
 *    source anywhere in skin.json, no picture in the manifest's assets; **no pages** (K-1);
 *  - `skin.json` names its app and contract; a `manifest.json`, when there is one, says
 *    `addOn.skin.data: "skin.json"` and the same `of`.
 *
 * What it returns is a **clean re-pack** of the checked entries (sorted, `package/` prefix, plain
 * ustar, mtime 0, without the manifest: the catalog writes its own, P3). That re-pack, not the
 * upload, is what the site stores and what the check workflow, the reviewer and the accept script
 * read; its sha512 is the submission's.
 *
 * The rules mirror engine `packages/skin-kit/src/validate.ts` (ASSET_PATH_RE, SIZE_CAPS) and its
 * catalog profile (`src/review.ts`) at 0.3.93-rc.0; K1 is the authority, this is the door.
 */
import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { createGunzip, gzipSync } from 'node:zlib';

export const MAX_PACKAGE_BYTES = 20 * 1024 * 1024;
export const LIMITS = Object.freeze({
  packageBytes: MAX_PACKAGE_BYTES,
  unpackedBytes: 64 * 1024 * 1024,
  keptBytes: 4 * 1024 * 1024,
  entries: 80,
  fontBytes: 600 * 1024,
  cssBytes: 256 * 1024,
});
const BLOCK = 512;
const SKIN_JSON = 'skin.json';
const MANIFEST_JSON = 'manifest.json';
/** The kit's ASSET_PATH_RE with only the types a catalog skin may carry. */
const ASSET_PATH_RE = /^(?:[a-z0-9][a-z0-9_-]{0,31}\/){0,3}[A-Za-z0-9][A-Za-z0-9_-]{0,63}(?:\.[A-Za-z0-9_-]{1,16})*\.(json|css|woff2|txt)$/;
const PICTURE_RE = /\.(png|jpe?g|webp|avif|gif|svg|bmp|ico|tiff?|heic)$/i;
const EXTRA_FILES = new Set(['README.md', 'LICENSE', 'LICENSE.md']);
const CAPS = { json: 512 * 1024, css: 64 * 1024, woff2: 2 * 1024 * 1024, txt: 64 * 1024, md: 64 * 1024 };

/** A refusal with the problem's key (`submit.error.<problem>` on the form). */
export class ShapeError extends Error {
  constructor(problem) {
    super(problem);
    this.problem = problem;
  }
}
const refuse = (problem) => {
  throw new ShapeError(problem);
};

const cString = (block, from, length) => {
  const slice = block.subarray(from, from + length);
  const end = slice.indexOf(0);
  return new TextDecoder('utf-8', { fatal: true }).decode(end === -1 ? slice : slice.subarray(0, end));
};

/** An octal header number (size, checksum); base-256 and anything else is refused. */
function octal(block, from, length) {
  const raw = cString(block, from, length).replace(/[ ]+$/, '').replace(/^ +/, '');
  if (!/^[0-7]*$/.test(raw)) refuse('not-tar');
  return raw === '' ? 0 : Number.parseInt(raw, 8);
}

function checksumOk(header) {
  const stored = octal(header, 148, 8);
  let sum = 0;
  for (let i = 0; i < BLOCK; i += 1) sum += i >= 148 && i < 156 ? 0x20 : header[i];
  return sum === stored;
}

/** A pax extended header: exactly one record, `path=<non-empty>`. */
function paxPath(data) {
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(data);
  } catch {
    refuse('not-tar');
  }
  const m = /^(\d+) path=([^\n]+)\n$/.exec(text);
  if (m === null || Number(m[1]) !== new TextEncoder().encode(text).length) refuse('not-tar');
  return m[2];
}

/**
 * A tar read block by block as its bytes arrive. Only the files' data is kept; everything after
 * the end must be zeros.
 */
class TarReader {
  constructor() {
    this.pending = [];
    this.pendingBytes = 0;
    this.need = BLOCK;
    this.state = 'header';
    this.entry = null;
    this.pax = undefined;
    this.entries = [];
    this.kept = 0;
    this.unpacked = 0;
  }

  push(chunk) {
    this.unpacked += chunk.length;
    if (this.unpacked > LIMITS.unpackedBytes) refuse('too-large-unpacked');
    if (this.state === 'end') {
      if (!chunk.every((b) => b === 0)) refuse('not-tar');
      return;
    }
    this.pending.push(chunk);
    this.pendingBytes += chunk.length;
    while (this.state !== 'end' && this.pendingBytes >= this.need) this.step(this.take(this.need));
    if (this.state === 'end' && this.pendingBytes > 0) {
      const rest = this.take(this.pendingBytes);
      if (!rest.every((b) => b === 0)) refuse('not-tar');
    }
  }

  take(n) {
    const all = this.pending.length === 1 ? this.pending[0] : Buffer.concat(this.pending);
    const out = all.subarray(0, n);
    const rest = all.subarray(n);
    this.pending = rest.length > 0 ? [rest] : [];
    this.pendingBytes = rest.length;
    return out;
  }

  step(bytes) {
    if (this.state === 'data') {
      const { header, size } = this.entry;
      const data = Buffer.from(bytes.subarray(0, size));
      this.entry = null;
      this.state = 'header';
      this.need = BLOCK;
      if (header.type === 'x') {
        if (this.pax !== undefined) refuse('not-tar');
        this.pax = paxPath(data);
        return;
      }
      this.add(header, data);
      return;
    }
    if (bytes.every((b) => b === 0)) {
      if (this.pax !== undefined) refuse('not-tar');
      this.state = 'end';
      return;
    }
    if (!checksumOk(bytes)) refuse('not-tar');
    const size = octal(bytes, 124, 12);
    const flag = bytes[156] === 0 ? '0' : String.fromCharCode(bytes[156]);
    const magic = cString(bytes, 257, 6);
    const name = cString(bytes, 0, 100);
    const prefix = magic === 'ustar' ? cString(bytes, 345, 155) : '';
    if (!['0', '5', 'x'].includes(flag)) refuse(['1', '2', '3', '4', '6', '7'].includes(flag) ? 'not-a-file' : 'not-tar');
    if (flag === 'x' && size > 4096) refuse('not-tar');
    const header = { type: flag, path: prefix === '' ? name : `${prefix}/${name}` };
    if (flag === '5' || size === 0) {
      if (flag === 'x') refuse('not-tar');
      this.add(header, Buffer.alloc(0));
      return;
    }
    // Every file's data is kept, so one larger than what may be kept is refused before it is read.
    if (this.kept + size > LIMITS.keptBytes) refuse('too-large-unpacked');
    this.entry = { header, size };
    this.state = 'data';
    this.need = Math.ceil(size / BLOCK) * BLOCK;
  }

  add(header, data) {
    const path = this.pax ?? header.path;
    this.pax = undefined;
    if (this.entries.length >= LIMITS.entries) refuse('not-tar');
    this.kept += data.length;
    if (this.kept > LIMITS.keptBytes) refuse('too-large-unpacked');
    this.entries.push({ path, type: header.type, data });
  }

  finish() {
    if (this.state !== 'end') refuse('not-tar');
    return this.entries;
  }
}

async function* rawChunks(input) {
  let total = 0;
  let first = true;
  const chunks = input instanceof Uint8Array ? [input] : input;
  for await (const c of chunks) {
    const chunk = c instanceof Uint8Array ? c : new Uint8Array(c);
    if (chunk.length === 0) continue;
    if (first && (chunk[0] !== 0x1f || (chunk.length > 1 && chunk[1] !== 0x8b))) refuse('not-gzip');
    first = false;
    total += chunk.length;
    if (total > LIMITS.packageBytes) refuse('size');
    yield chunk;
  }
  if (first) refuse('size');
}

/** Every entry of a gzip'd tar stream, read strictly. Throws a ShapeError. */
export async function readEntries(input) {
  const raw = Readable.from(rawChunks(input));
  const gunzip = createGunzip();
  raw.on('error', (err) => gunzip.destroy(err));
  raw.pipe(gunzip);
  const tar = new TarReader();
  try {
    for await (const chunk of gunzip) tar.push(chunk);
  } catch (err) {
    if (err instanceof ShapeError) throw err;
    if (err instanceof TypeError) refuse('not-tar');
    refuse('not-gzip');
  } finally {
    raw.destroy();
    gunzip.destroy();
  }
  return tar.finish();
}

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Whether any string in a JSON value starts with `asset:` (a picture source). */
function holdsAsset(value) {
  if (typeof value === 'string') return /^\s*asset:/i.test(value);
  if (Array.isArray(value)) return value.some(holdsAsset);
  if (isObject(value)) return Object.values(value).some(holdsAsset);
  return false;
}

function parseJson(data) {
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(data));
  } catch {
    return undefined;
  }
}

/** The files of a package, judged: a Map of path → bytes (folders dropped, `package/` taken off). */
function judgeFiles(entries) {
  const files = new Map();
  const lower = new Set();
  let fontBytes = 0;
  let cssBytes = 0;
  for (const e of entries) {
    const raw = e.path.replace(/\/+$/, '');
    if (raw === '' || raw.startsWith('/') || raw.includes('\\') || /[\u0000-\u001f\u007f]/.test(raw)
      || raw.split('/').some((s) => s === '..' || s === '.' || s === '')) refuse('bad-path');
    if (e.type === '5') continue;
    const path = raw.startsWith('package/') ? raw.slice('package/'.length) : raw;
    if (PICTURE_RE.test(path)) refuse('picture');
    const extra = EXTRA_FILES.has(path);
    if (!extra && !ASSET_PATH_RE.test(path)) refuse('file-type');
    const ext = extra ? 'md' : path.slice(path.lastIndexOf('.') + 1).toLowerCase();
    if (ext === 'json' && path !== SKIN_JSON && path !== MANIFEST_JSON) refuse('file-type');
    if (e.data.length > CAPS[ext]) refuse('file-size');
    if (ext === 'woff2') {
      if (e.data.length < 4 || e.data.subarray(0, 4).toString('latin1') !== 'wOF2') refuse('file-type');
      fontBytes += e.data.length;
      if (fontBytes > LIMITS.fontBytes) refuse('file-size');
    }
    if (ext === 'css') {
      cssBytes += e.data.length;
      if (cssBytes > LIMITS.cssBytes) refuse('file-size');
    }
    const folded = path.toLowerCase();
    if (lower.has(folded)) refuse('bad-path');
    lower.add(folded);
    files.set(path, e.data);
  }
  return files;
}

const OF_APP_RE = /^[a-z][a-z0-9-]{1,79}$/;
const OF_CONTRACT_RE = /^\d+\.\d+$/;

function judgeJson(files) {
  const skinBytes = files.get(SKIN_JSON);
  if (skinBytes === undefined) refuse('no-skin-json');
  const skin = parseJson(skinBytes);
  if (!isObject(skin)) refuse('skin-json');
  const of = skin.of;
  if (!isObject(of) || typeof of.app !== 'string' || !OF_APP_RE.test(of.app) || typeof of.contract !== 'string' || !OF_CONTRACT_RE.test(of.contract)) refuse('skin-json');
  if (skin.pages !== undefined && skin.pages !== null && !(Array.isArray(skin.pages) && skin.pages.length === 0)
    && !(isObject(skin.pages) && Object.keys(skin.pages).length === 0)) refuse('pages');
  if (holdsAsset(skin)) refuse('picture');
  const manifestBytes = files.get(MANIFEST_JSON);
  if (manifestBytes !== undefined) {
    const manifest = parseJson(manifestBytes);
    const spec = isObject(manifest) && isObject(manifest.addOn) ? manifest.addOn.skin : undefined;
    if (!isObject(spec)) refuse('manifest');
    if (Array.isArray(spec.assets) && spec.assets.some((a) => typeof a === 'string' && PICTURE_RE.test(a))) refuse('picture');
    if (spec.data !== SKIN_JSON || !isObject(spec.of) || spec.of.app !== of.app || spec.of.contract !== of.contract
      || (spec.assets !== undefined && !Array.isArray(spec.assets))) refuse('manifest');
  }
  return { skin, of: { app: of.app, contract: of.contract } };
}

// ── the clean re-pack ──────────────────────────────────────────────────────────────────────

function ustarHeader(path, size) {
  const h = Buffer.alloc(BLOCK);
  const bytes = Buffer.from(path, 'utf8');
  let name = path;
  let prefix = '';
  if (bytes.length > 100) {
    const cut = path.lastIndexOf('/', path.length - 1);
    for (let at = path.indexOf('/'); at !== -1 && at <= cut; at = path.indexOf('/', at + 1)) {
      const p = path.slice(0, at);
      const n = path.slice(at + 1);
      if (Buffer.byteLength(p) <= 155 && Buffer.byteLength(n) <= 100) {
        prefix = p;
        name = n;
        break;
      }
    }
    if (prefix === '') throw new Error(`path too long to pack: ${path}`);
  }
  h.write(name, 0, 'utf8');
  h.write('0000644\0', 100);
  h.write('0000000\0', 108);
  h.write('0000000\0', 116);
  h.write(`${size.toString(8).padStart(11, '0')}\0`, 124);
  h.write('00000000000\0', 136);
  h.write('0', 156);
  h.write('ustar\0', 257);
  h.write('00', 263);
  h.write(prefix, 345, 'utf8');
  h.fill(0x20, 148, 156);
  let sum = 0;
  for (const b of h) sum += b;
  h.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148);
  return h;
}

/** A deterministic `package/`-prefixed tar.gz of the files (sorted, mtime 0). */
export function repack(files) {
  const parts = [];
  for (const path of [...files.keys()].sort()) {
    const data = files.get(path);
    parts.push(ustarHeader(`package/${path}`, data.length), data, Buffer.alloc((BLOCK - (data.length % BLOCK)) % BLOCK));
  }
  parts.push(Buffer.alloc(BLOCK * 2));
  const gz = gzipSync(Buffer.concat(parts), { level: 9 });
  // gzip's own header carries mtime and OS bytes; zero them so a re-pack is byte for byte stable.
  gz.writeUInt32LE(0, 4);
  gz[9] = 0xff;
  return new Uint8Array(gz);
}

export const sha512Of = (bytes) => `sha512-${createHash('sha512').update(bytes).digest('base64')}`;

/**
 * Checks a package (bytes, or a stream of chunks such as `File.stream()`).
 * @returns {Promise<{ ok: false, problem: string } | { ok: true, facts: object, repack: Uint8Array, files: Map<string, Buffer>, skin: object }>}
 */
export async function checkPackage(input) {
  try {
    const entries = await readEntries(input);
    const files = judgeFiles(entries);
    const { skin, of } = judgeJson(files);
    files.delete(MANIFEST_JSON);
    const clean = repack(files);
    return {
      ok: true,
      skin,
      files,
      repack: clean,
      facts: {
        app: of.app,
        contract: of.contract,
        name: typeof skin.name === 'string' ? skin.name : null,
        files: [...files.keys()].sort(),
        bytes: clean.length,
        sha512: sha512Of(clean),
      },
    };
  } catch (err) {
    if (err instanceof ShapeError) return { ok: false, problem: err.problem };
    throw err;
  }
}
