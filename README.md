# Adminiumjs/skins

This is the catalog's skins for Adminium apps. Each folder in `skins/<app>/<slug>/` is
published, once it is merged, as the add-on `skin-<app>-<slug>`. To send one, read
CONTRIBUTING.md.

## How it works

| File | Does |
|---|---|
| `.github/workflows/review.yml` | Runs on `pull_request` with a read-only token and no secret. It runs the path guard (`scripts/guard.mjs`), then renders the skin offline with the pinned engine (`scripts/review.mjs`) |
| `.github/workflows/review-trusted.yml` | Runs on `workflow_run` after Review, and when the `author-confirmed` label changes. It uses this repository's code from main and reads the pull request only through the API. It re-checks the folder, renders it, puts the shots under `review-shots/`, posts one comment with every author string fenced, and sets the status **`skins/review`** (`scripts/trusted-review.mjs`) |
| `.github/workflows/publish.yml` | Runs on a push to main. Each changed folder is packed with a generated `manifest.json` and `package.json`. Publishing applies N8's `defaultLanguage`, uploads the package to `downloads.adminium.dev/add-ons/<key>/` and reads it back. It then makes the listing's shots from that package and commits `RELEASES.json` (`scripts/publish.mjs`) |
| `.github/workflows/test.yml` | Runs this repository's own tests |
| `skins.lock.json` | Pins the engine by version, commit and sha512, and pins each app and required add-on by sha512. `scripts/update-lock.mjs` refreshes it: a person reads the diff and commits it |
| `scripts/offline.sh` | Runs the engine in its own network namespace with loopback only (Linux runners) |

The engine never runs with a token in its environment. In CI it runs with no network: the
upstream font comparison fetches what it needs first, outside the namespace.

`scripts/lib/r2.mjs` and `scripts/lib/ledger-row.mjs` are vendored, byte for byte, from
`Adminiumjs/add-ons` (AGPL-3.0-only, as their headers say). `scripts/lib/skin-package.mjs` is
vendored from adminium-website, and the site's upload uses the same shape check. Everything else
here is MIT.

## Owner setup (once)

1. **Create the public repository** `Adminiumjs/skins` from this folder.
2. **Actions settings:**
   - allow GitHub's own actions only;
   - give the default workflow token read access;
   - require approval for workflows from first-time contributors.
3. **Labels:** add `author-confirmed`.
4. **Branch rules on main:**
   - require a pull request and the status `skins/review`;
   - let deploy keys past it: the publish job pushes its `RELEASES.json` commit with the write
     deploy key in the secret `SKINS_LEDGER_DEPLOY_KEY`;
   - no force pushes.

   Done on 2026-12-07: ruleset "main: reviewed skins only" (org admins and deploy keys bypass),
   and a deploy key "publish: RELEASES.json commit" with its private half in the secret.
5. **Variables and secrets** (organization or repository):
   - Downloads, as granted to `Adminiumjs/add-ons`: variables `R2_ACCOUNT_ID` and `R2_BUCKET`;
     secrets `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY` (write-once Object Read & Write).
   - Review shots: variables `REVIEW_SHOTS_BUCKET` and `REVIEW_SHOTS_BASE_URL`; secrets
     `REVIEW_SHOTS_ACCESS_KEY_ID` and `REVIEW_SHOTS_SECRET_ACCESS_KEY`. The token may write
     `review-shots/` only. The domain sends `X-Robots-Tag: noindex`, and a lifecycle rule expires
     the objects. Until these are set, the shots are only in the run's artifact.
   - Listing shots: variables `LISTING_SHOTS_BUCKET` and `LISTING_SHOTS_BASE_URL`; secrets
     `LISTING_SHOTS_ACCESS_KEY_ID` and `LISTING_SHOTS_SECRET_ACCESS_KEY`. Their addresses go into
     each `RELEASES.json` row as `shots`.
6. **adminium.dev:** add a row for this repository to `mkt.release_sources` with kind `add-on`.
   The site's release sync then reads `RELEASES.json` within 15 minutes.

## Tests

```bash
npm test
```
