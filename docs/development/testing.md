# Testing

The tests run on Node 24 with vitest, the runner the reusable CI sets up. Run every suite with:

```sh
npm test
```

The pack suite installs the tarball, so it needs the npm registry once. The rest need no network, no X account and no
sign-in: the provider reads and writes are driven by the stateful fake X in `test/support/fake-x.ts`, the register
host in `test/support/register-host.ts` uses ephemeral test keys, and the conformance and screen fixtures are
synthetic. No test calls a real provider or model.

## What proves what

| Test | Proves |
|---|---|
| `test/unit/package.test.ts` | the package name, version, exports and files, the committed bundle, the manifest's 122 methods including 101 pass-through tools, 4 private sources and 8 actions, billed-read asks, class-based raw writes and no bookmark undo claim |
| `test/unit/supply-chain.test.ts` | the lockfile resolves no `cross-spawn` below 7.1.0, past GHSA-ghv9-86vm-4v8m, and the override that holds it |
| `test/unit/accounts.test.ts` | one MCP server per alias, the names, the profile, per-alias observations, cancellation of revocation, and the neutral scope copy |
| `test/unit/oauth-redirect.test.ts` | the OAuth redirect precedence (alias, top-level, flat options, `X_OAUTH_` environment pair), the URL and port refusals, the `callback_port` forwarding and the per-alias loopback default |
| `test/unit/handlers.test.ts` | `events_list`, `probe`, `status`, `accounts_list` and `revoke` against the synthetic runtime; account selection, measured cost units, whole-source scope refusal and cursor reuse |
| `test/unit/actions.test.ts` | each plan writes nothing, each commit sends exactly its planned input and changes synthetic state once, reports measured usage, a plan of another action or alias never reaches X, and bookmarks make no unproven undo claim |
| `test/unit/execution.test.ts` | every action previews with no provider call and commits once under a synthetic host-signed grant; replay, spent grant, wrong-account, changed-input, declined and cancelled asks, aborted signal and uncertain outcome. The keys and signed grants are ephemeral test data and do not prove production authority |
| `test/unit/route.test.ts` | plain OpenCode previews return the unknown-price cost shape and commits run after the forced permission question; action-backed vendor tools ask every time under `allow` and stay denied under `read-only`; a commit's fresh inner call id is allowed once; and a refusal after a metered read records the actual units and unknown USD price once without retry |
| `test/unit/paid.test.ts` | metered source declarations with unknown prices, structured preview bounds and disclosed gaps, host pricing provenance validation, finite read bounds, revalidation against changing ceilings, exact usage settlement, missing, malformed, contradictory and over-bound usage as uncertain without retry, and zero provider calls on every pre-dispatch refusal |
| `test/unit/presentation.test.ts` | the neutral sidecar, `fixtures/screens.json` neutral and alternate brands, requested versus verified scopes, callback pending and wrong-account refusal |
| `test/unit/feed.test.ts` | the mentions, bookmarks and timeline walks, full initial bookmark pages, backlog `more` and cursor continuation, overlap and the cost counts |
| `test/unit/provider.test.ts` | X's endpoint, scopes, exact alias tool prefixes, answer parsing, failures and cancellation |
| `test/unit/docs.test.ts` | the install tag, the generated sections, the fixed-context budget, and that security, quickstart, automations and skills describe plain OpenCode confirmation accurately |
| `test/unit/dead-code.test.ts` | every `src/` and `test/support/` export is imported by another file, and the handlers' recorded X tools match each method's declared operations |
| `test/unit/skills.test.ts` | the skills, their frontmatter and every referenced tool name against the manifest |
| `test/unit/notice.test.ts` | `NOTICE` against the packages the bundle inlines |
| `test/unit/release.test.ts` | the Release workflow's files and checksums |
| `test/host/` | the built bundle in the real 2.6.7 host, including a metered read over RPC after its question, and the skills |
| `test/pack/` | the packed tarball, its files and its `./server` entry in the 2.6.7 host |
| `test/conformance/` | the recorded fixture replays through the handlers |

## Scope of tests

These tests run against `@we-the-rebel-alliance/plugin-contract` v0.0.0-beta.1, at commit `db6f0b6c3d407022e0ec8527df9063589a33fc10`, and the local synthetic X. The manifest is capabilities wire version 2 for OpenCode `2.6.7`, with `tested: []`.

- The package pins `@we-the-rebel-alliance/plugin-contract` v0.0.0-beta.1 in `package.json` and commit `db6f0b6c3d407022e0ec8527df9063589a33fc10` in `package-lock.json`.
- Source tests cover exact method mapping, private mixed-source handling, metered read `effect: "ask"`, whole-source refusal of `scope`, cursor binding and handler-boundary refusals.
- Action tests cover effect-free previews, synthetic host-signed grants through `register` and `act`, single-use replay, declined asks, cancellation and uncertain writes. On plain OpenCode, commits run after the person approves the forced confirmation question and ask once in total. The seven vendor tools that belong to a declared action ask every time (the action shows more before you decide), `read-only` refuses every mutating call, and the per-call classifier forces a fresh question for every restored metered tool.
- Host and conformance tests check the bundle in embedded OpenCode `2.6.7`. On plain OpenCode, metered reads ask freshly before running and succeed after approval.
- No live route, account, credential, provider call or model evaluation is used in tests.

## The gate

`npm run check` is the whole gate: it lints, typechecks, runs the brand guard, bundles `dist/index.js`, runs the unit,
conformance-recording, host and pack tests, then runs `npx plugin-kit check` and `npx plugin-kit docs --check`.

`npx plugin-kit check` covers conformance on the real 2.6.7 host, generated docs drift, forbidden patterns and the
bundled-kit check. [CI](ci.md) runs the same gate through the reusable plugin CI, and the same workflow builds the
docs site.

`npm run check:brand` reads every shipped text file and path and fails when one names a product brand. Its
`--self-test` plants a name, a bad path, a clean file, an ordinary word and a snake-case name, and proves the guard
answers each one correctly. CI runs the self-test and then the tree in its own `brand` job, and the `ci` check needs
that job.

A change to the manifest needs `npx plugin-kit docs` in the same commit. A change under `src/` needs `npm run bundle`
and the resulting `dist/index.js` in the same commit; CI rebuilds it and fails when the committed bundle is stale.

## The docs site

```sh
python3 -m venv .cache/docs-venv
.cache/docs-venv/bin/pip install -r docs/requirements.txt
.cache/docs-venv/bin/mkdocs build --strict
```

A generated section under `<!-- generated:<section> -->` markers is edited in `package.json`, never in the page: run
`npx plugin-kit docs` and commit the result.

## One full check at a time

The pack and host tests share the checkout's bundle, so run one full check at a time on a shared machine:

```sh
flock /tmp/opencode/x-plugin-check.lock -c 'npm run check'
```
