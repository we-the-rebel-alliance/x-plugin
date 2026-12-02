# CI

The repository's checks run on the organisation's runners. `ci.yml` calls the organisation's reusable plugin CI, and
`docs.yml` calls its reusable docs publish, each pinned to the reviewed commit `494b0603` of
`we-the-rebel-alliance/.github`. Every job asks for `boxd-public` by name, and a pull request from a fork waits for
approval before it runs there. [Release](release.md) covers the third workflow.

## `ci.yml`, on every pull request, every push to `master` and every merge queue run

| Job | Runs | Proves |
|---|---|---|
| `plugin` | the reusable plugin CI: `check`, `docs`, `actionlint` and `install` | lint, typecheck, the committed bundle, the tests, `plugin-kit check`, `plugin-kit docs --check`, the docs site, the workflows and an OpenCode 2.4.1 install |
| `ci` | compares the result of `plugin` | the required check: it passes only when `plugin` passed |

The calling job is `plugin`, not `ci`: a called workflow reports its checks as `plugin / check`, `plugin / docs`,
`plugin / actionlint`, `plugin / install` and `plugin / ci`, and the branch rule requires a check named exactly `ci`. So
the top-level `ci` job carries `if: always()` and needs `plugin`, and a failed or skipped job fails the required check.

The reusable `check` runs `npm ci --ignore-scripts`, `npm run lint`, `npm run typecheck`,
`npm run bundle && git diff --exit-code dist/`, `npm test`, `npx --no-install plugin-kit check` and
`npx --no-install plugin-kit docs --check`. A Git install builds nothing, so the committed bundle is what a host runs.

The tests run on Node 24 with vitest, so the workflow sets up no Bun. The contract installs over HTTPS from the
lockfile, with no SSH key and no URL rewrite.

## `docs.yml`, on a push to `master` and on a manual run

| Job | Runs |
|---|---|
| `pages` | the reusable docs publish: the site build with the pinned tools, then the Pages artefact and deployment |

The calling job grants `pages: write` and `id-token: write`. The deploy inside the reusable workflow runs only from a
push to `master`, so a manual run from another branch builds the site and stops. GitHub Pages is on for this repository
with the build type set to workflow. The site is at **https://we-the-rebel-alliance.github.io/x-plugin/**.

## Locally

The same commands CI runs:

```sh
npm ci --ignore-scripts
npm run check

python3 -m venv .cache/docs-venv
.cache/docs-venv/bin/pip install -r docs/requirements.txt
.cache/docs-venv/bin/mkdocs build --strict
```
