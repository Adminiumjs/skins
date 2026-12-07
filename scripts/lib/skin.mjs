// What a skin says of itself, read the same way the site's accept step reads it
// (adminium-website scripts/accept-submission.mjs `skinFacts`).

const TAG_RE = /^[a-z]{2}(-[A-Z]{2})?$/;

/**
 * The languages that hold every word: the keys of `words` whose entries carry every key any
 * language has, none of them empty (N8, K-6). A partial language is not one.
 */
export function completeLanguages(skin) {
  const words = skin !== null && typeof skin?.words === 'object' && !Array.isArray(skin.words) ? skin.words : {};
  const keys = new Set(Object.values(words).flatMap((entries) => (entries !== null && typeof entries === 'object' ? Object.keys(entries) : [])));
  return Object.entries(words)
    .filter(([, entries]) => entries !== null && typeof entries === 'object' && [...keys].every((k) => typeof entries[k] === 'string' && entries[k].trim() !== ''))
    .map(([language]) => language)
    .filter((language) => TAG_RE.test(language));
}

/** The font families its faces name, once each, in order. */
export function fontFamilies(skin) {
  return [...new Set((Array.isArray(skin?.faces) ? skin.faces : []).map((f) => String(f?.family ?? '')).filter((f) => f !== ''))];
}

/**
 * N8: `defaultLanguage` becomes the exact English tag when English is complete (`en` before any
 * `en-XX`); otherwise the author's stays. Returns the skin, changed or not, and whether it changed.
 */
export function withDefaultLanguage(skin) {
  const complete = completeLanguages(skin);
  const english = complete.includes('en') ? 'en' : complete.find((l) => l.startsWith('en-'));
  if (english === undefined || skin.defaultLanguage === english) return { skin, changed: false };
  return { skin: { ...skin, defaultLanguage: english }, changed: true };
}

/** The credit: AUTHORS.txt's first line that names someone, without its `<link>`. */
export function creditOf(authorsTxt) {
  for (const raw of String(authorsTxt ?? '').split(/\r?\n/)) {
    const line = raw.replace(/<[^>]*>/g, '').trim();
    if (line !== '' && !line.startsWith('#') && !/^(Sent through|Version \d)/.test(line)) return line.slice(0, 80);
  }
  return null;
}
