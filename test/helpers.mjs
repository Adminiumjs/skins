// Small builders for the tests: a gzipped ustar archive and a fake fetch.
import { gzipSync } from 'node:zlib';

function header(name, size) {
  const h = Buffer.alloc(512);
  h.write(name, 0, 100, 'utf8');
  h.write('0000644\0', 100);
  h.write('0000000\0', 108);
  h.write('0000000\0', 116);
  h.write(`${size.toString(8).padStart(11, '0')}\0`, 124);
  h.write('00000000000\0', 136);
  h.write('        ', 148);
  h.write('0', 156);
  h.write('ustar\0', 257);
  h.write('00', 263);
  let sum = 0;
  for (const b of h) sum += b;
  h.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148);
  return h;
}

/** A .tgz of `{ path: Buffer|string }`. */
export function tgz(entries) {
  const parts = [];
  for (const [name, body] of Object.entries(entries)) {
    const data = Buffer.from(body);
    parts.push(header(name, data.length), data, Buffer.alloc((512 - (data.length % 512)) % 512));
  }
  parts.push(Buffer.alloc(1024));
  return gzipSync(Buffer.concat(parts));
}

/** fetchBytes(url, max) over a table of url → bytes; a missing url answers like a 404. */
export const bytesFrom = (table, seen = []) => async (url, max) => {
  seen.push(url);
  if (!(url in table)) throw new Error(`${url} answered HTTP 404`);
  const b = Buffer.from(table[url]);
  if (b.length > max) throw new Error(`${url} is over ${max} bytes`);
  return b;
};

/** A small skin folder that passes the catalog shape check: English complete, German partial. */
export function skinFiles({ app = 'clients', name = 'Harbour', defaultLanguage = 'de', authors = 'Ada Lovelace <https://ada.example>\n' } = {}) {
  const skin = {
    of: { app, contract: '1.0' },
    name,
    defaultLanguage,
    words: { en: { 'home.title': 'Welcome', 'home.cta': 'Book' }, de: { 'home.title': 'Willkommen' } },
    faces: [],
  };
  return new Map([
    ['skin.json', Buffer.from(`${JSON.stringify(skin, null, 2)}\n`)],
    ['styles/skin.css', Buffer.from(':root { --ink: #123; }\n')],
    ['AUTHORS.txt', Buffer.from(authors)],
  ]);
}
