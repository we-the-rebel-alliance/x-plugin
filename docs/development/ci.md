# CI

The repository's checks run on the organisation's runners. `ci.yml` calls the organisation's reusable plugin CI pinned at
commit `9d8a2e4d7fd27c8d0ea1fe37dcd48f3c7fc96b4d` with `opencode-version: "2.6.7"` and `check_font_coverage: true`, and the
organisation's repository check v2 pinned at `9574e8f84a89706c8837fd6efa4919635d5bcb3a` with its scripts (decision 0058).
It adds one local job: the brand guard. `docs.yml` builds and publishes the site to GitHub Pages with the
Actions Pages steps, each pinned by commit. Every job asks for `boxd-public` by name, and a pull request from a fork
waits for approval before it runs there. [Release](release.md) covers the third workflow.

## `ci.yml`, on every pull request, every push to `master` and every merge queue run

| Job | Runs | Proves |
|---|---|---|
| `plugin` | the reusable plugin CI pinned at `9d8a2e4d7fd27c8d0ea1fe37dcd48f3c7fc96b4d` with `check_font_coverage: true`: `check`, `docs`, `actionlint` and `install` | lint, typecheck, the committed bundle, the tests, `plugin-kit check`, `plugin-kit docs --check`, strict MkDocs with its OpenMono and Inter faces and OFLs, the CSS code and text font variables and no font host, the workflows and an OpenCode 2.6.7 install |
| `brand` | `node scripts/check-brand.mjs --self-test`, then `node scripts/check-brand.mjs` | the guard fails on a planted name and a bad path, and the tree is clean (principle 4.5) |
| `repo-check` | `reusable-repository-check-v2.yml` pinned at `9574e8f84a89706c8837fd6efa4919635d5bcb3a` | the README's managed header and sections, the `AGENTS.md` baseline and budget, CODEOWNERS, the font pins, the workflow pins, the house style, the built site assets and the published `llms.txt` |
| `ci` | compares the result of every job | the required check: it passes only when `plugin`, `brand` and `repo-check` passed |

The calling job is `plugin`, not `ci`: a called workflow reports its checks as `plugin / check`, `plugin / docs`,
`plugin / actionlint`, `plugin / install` and `plugin / ci`, and the branch rule requires a check named exactly `ci`. So
the top-level `ci` job carries `if: always()` and needs every job, and a failed or skipped job fails the required check.

The reusable `check` runs `npm ci --ignore-scripts`, `npm run lint`, `npm run typecheck`,
`npm run bundle && git diff --exit-code dist/`, `npm test`, `npx --no-install plugin-kit check` and
`npx --no-install plugin-kit docs --check`. A Git install builds nothing, so the committed bundle is what a host runs.

The tests run on Node 24 with vitest, the runner the reusable CI sets up. The contract installs over HTTPS from the
lockfile, with no SSH key and no URL rewrite.

The runner's egress signs TLS with a certificate of its own, and Node trusts only its bundled roots, so `ci.yml`,
`docs.yml` and `release.yml` set `NODE_EXTRA_CA_CERTS` to the runner's CA bundle for their own jobs.

## `docs.yml`, on a push to `master` and on a manual run

| Job | Runs |
|---|---|
| `build` | the site with the pinned tools, the face gate, then the Pages artefact |
| `deploy` | the Pages deployment, only on a push to `master` |

The build job proves the site a reader receives carries its own faces and asks no font host (decision 0040):
OpenMono and Inter are in `docs/fonts/`, the stylesheet sets code in OpenMono, and no file under `site/` names a font
host. The deploy job carries the push condition, so a manual run from another branch builds the site and stops. GitHub
Pages is on for this repository with the build type set to workflow. The site is at
**https://we-the-rebel-alliance.github.io/x-plugin/**.

## Locally

The same commands CI runs:

```sh
npm ci --ignore-scripts
npm run check
npm run check:brand

python3 -m venv .cache/docs-venv
.cache/docs-venv/bin/pip install -r docs/requirements.txt
.cache/docs-venv/bin/mkdocs build --strict
```
