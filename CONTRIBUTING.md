# Contributing a skin

A skin changes how one Adminium app looks and what its pages say: colours, faces, words. It is
data (JSON, CSS and font files), never code, and it is published as an add-on of its own,
`skin-<app>-<slug>`, credited to you.

There are two ways in. Both get the same checks and the same review:

- **The form** at <https://adminium.dev/skins/submit/>. You need no GitHub account. Most people
  use it.
- **A pull request** here, as described below.

## Your folder

```
skins/<app>/<slug>/
  skin.json        the skin (adminium skin new <app> writes one against the app's contract)
  css/…            optional
  fonts/…          optional: woff2 files of OFL fonts, ≤ 600 KB in all
  AUTHORS.txt      your name or studio, and a link if you like; the first line is the credit
  SOURCES.txt      where each font file comes from upstream
  LICENSE          optional; the skin is MIT, its fonts OFL
```

- **No `manifest.json` and no `package.json`.** Both are made when the skin is published. Delete
  the local manifest that `adminium skin new` writes.
- **No pictures and no pages.** That means no png, jpg, svg and so on, and `pages` stays empty.
- `<slug>` uses a–z, 0–9 and single dashes, at most 40 characters. `<app>` is one of the apps in
  `skins.lock.json`.
- Before you open the pull request, check and preview the skin on your own machine:
  `adminium skin check <folder> --catalog` and `adminium skin preview <folder>`.

## The pull request

- **One skin folder per pull request, and nothing else.** A pull request that touches a workflow,
  a script, the lock or a second folder fails its review.
- **Sign off every commit** (`git commit -s`). Your `Signed-off-by` line says:
  - you have the right to give the skin;
  - you license it under the MIT licence, and Adminium may publish it in its catalog with small
    fixes, crediting you;
  - its fonts are OFL.

  These are the same three things the form asks you to tick. There is no CLA.
- **A new version of your own skin** is a pull request on your skin's own folder. A maintainer
  confirms it is yours by adding the `author-confirmed` label. The review cannot pass until they
  do.

## What happens next

1. **Review** renders your skin on the app's demo shop with the pinned engine. It runs offline: phone
   and desktop, light and dark.
2. **Review (trusted)** fetches your folder again and runs the same checks with trusted code. It
   posts one comment with the findings and shots, and sets the `skins/review` status. A pull
   request can be merged only when that status passes.
3. **A maintainer** reviews what is left against the checklist below. This takes about 10–20
   minutes.
4. **Merging publishes it.** The next version is packed, uploaded to `downloads.adminium.dev`,
   recorded in `RELEASES.json`, and its listing shots are made. The listing starts hidden; Adminium
   shows it.

## The standards

**Checked automatically. All of these must pass:**

- **The contract:**
  - `validateSkin` passes against the app's contract;
  - `license` is MIT;
  - `defaultLanguage` is the complete English tag when there is one (publishing sets it).
- **Contrast and visibility:**
  - AA contrast in light and dark on every pair the contract names;
  - every placed host is shown, at least 24 px, and readable at 4.5:1 with nothing painted over it;
  - every slot's words, and the contract's `together` props, are visible;
  - axe finds nothing serious;
  - the CSS filter drops nothing.
- **Fonts:**
  - each face's file is the upstream OFL file that `SOURCES.txt` names (same name table and
    sha256);
  - no icon, symbol or colour-bitmap fonts;
  - at most 600 KB of fonts in all.
- **Files:** no pictures and no pages; the size caps hold.
- **Words:**
  - complete languages only, with no empty strings;
  - no zero-width or bidi marks;
  - no name that looks like "Adminium".

**Flagged for the maintainer:**

- URLs, e-mail addresses, phone numbers, prices or percentages in the words;
- a language that is not complete;
- a font with no upstream match.

**The maintainer's checklist:**

- [ ] It looks finished on phone and desktop, in light and dark, in Arabic, and with a long shop
      name.
- [ ] It copies no real business's look, name or logo.
- [ ] No words that would embarrass a shop, or that promise something a shop must keep.
- [ ] It is different enough from the skins the catalog already has.
- [ ] The credit names a person or a studio, never a customer of Adminium's.
- [ ] For a change to a listed skin: the author is confirmed (label `author-confirmed`).
