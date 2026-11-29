# CI

The repository's workflows run on the organisation's runners. Every job asks for `boxd-public` by name, and a pull
request from a fork waits for approval before it runs there. This page covers the two that gate a change and publish the
documentation site; [Release](release.md) covers the third.

## `ci.yml`, on every pull request and every push to `master`

| Job | Runs | Proves |
|---|---|---|
| `docs` | `mkdocs build --strict` with the pinned tools | every page the `nav` names exists, and every link resolves |
| `check` | `npm ci --ignore-scripts`, then the gate | the committed bundle, typecheck, the tests, the pack test, `plugin-kit check` and `plugin-kit docs --check` |
| `ci` | compares the two | the required check: it passes only when `docs` and `check` both passed |

`ci` carries `if: always()` and compares the result of each job it needs, so a failed or skipped job fails the required
check instead of skipping it green.

The `check` job rebuilds `dist/` and fails when `git diff --exit-code dist/` finds the committed bundle stale. A Git
install builds nothing, so the committed bundle is what a host runs.

## `docs.yml`, on a push to `master` and on a manual run

| Job | Runs |
|---|---|
| `build` | `mkdocs build --strict`, then the Pages artefact |
| `deploy` | `actions/deploy-pages`, only from a push to `master` |

The deploy job carries the condition, so a manual run from another branch builds the site and stops. GitHub Pages is on
for this repository with the build type set to workflow. The site is at
**https://we-the-rebel-alliance.github.io/x-plugin/**.

## Locally

The same commands CI runs:

```sh
npm ci --ignore-scripts
npm run check

python3 -m venv .cache/docs-venv
.cache/docs-venv/bin/pip install -r docs/requirements.txt
.cache/docs-venv/bin/mkdocs build --strict
```

The `check` job rewrites the contract's Git URL to HTTPS before `npm ci`, because a runner has no SSH key. A local
checkout that records the URL over `git+ssh` needs the same rewrite:

```sh
git config --global url."https://github.com/".insteadOf "ssh://git@github.com/"
```
