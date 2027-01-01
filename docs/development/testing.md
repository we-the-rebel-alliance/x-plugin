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
| `test/unit/package.test.ts` | the package name, version, exports and files, the committed bundle, the manifest's 134 methods including 101 pass-through tools, 6 sources and 13 actions, allow-by-default permissions, class-based raw writes and no bookmark undo claim |
| `test/unit/supply-chain.test.ts` | the lockfile resolves no `cross-spawn` below 7.1.0, past GHSA-ghv9-86vm-4v8m, and the override that holds it |
| `test/unit/accounts.test.ts` | one MCP server per alias, the names, the profile, per-alias observations, cancellation of revocation, and the neutral scope copy |
| `test/unit/oauth-redirect.test.ts` | the OAuth redirect precedence (alias, top-level, flat options, `X_OAUTH_` environment pair), the URL and port refusals, the `callback_port` forwarding and the per-alias loopback default |
| `test/unit/handlers.test.ts` | `events_list`, `probe`, `status`, `accounts_list`, `trends_list`, `lists_list` and `revoke` against the synthetic runtime; account selection, measured cost units, whole-source scope refusal and cursor reuse |
| `test/unit/actions.test.ts` | each plan writes nothing, each commit sends exactly its planned input and changes synthetic state once, reports measured usage, a plan of another action or alias never reaches X, and bookmarks make no unproven undo claim |
| `test/unit/execution.test.ts` | every action previews with no provider call and commits once under a synthetic host-signed grant; replay, spent grant, wrong-account, changed-input, declined and cancelled asks, aborted signal and uncertain outcome. The keys and signed grants are ephemeral test data and do not prove production authority |
| `test/unit/release-paths.test.ts` | two similar aliases pin post, reply and direct-message previews and commits; every non-revoke commit replays its exact answer and destination ids after reopening the durable journal; a lost response stays used and is never resubmitted; the three `events_list` feeds keep every event once across an overlapping page, restart and account switch |
| `test/unit/route.test.ts` | plain OpenCode previews return the unknown-price cost shape; `all` is allow-by-default, `ask-changes` asks before mutating methods and `read-only` denies them; action-backed vendor tools are routed to their actions and a commit's fresh inner call id is allowed once; and a refusal after a metered read records the actual units and unknown USD price once without retry |
| `test/unit/paid.test.ts` | metered source declarations with unknown prices, structured preview bounds and disclosed gaps, host pricing provenance validation, finite read bounds, revalidation against changing ceilings, exact usage settlement, missing, malformed, contradictory and over-bound usage as uncertain without retry, and zero provider calls on every pre-dispatch refusal |
| `test/unit/presentation.test.ts` | the neutral sidecar, `fixtures/screens.json` neutral and alternate brands, requested versus verified scopes, callback pending and wrong-account refusal |
| `test/unit/feed.test.ts` | the mentions, bookmarks and timeline walks, full initial bookmark pages, backlog `more` and cursor continuation, overlap and the cost counts |
| `test/unit/provider.test.ts` | X's endpoint, scopes, exact alias tool prefixes, answer parsing, failures and cancellation |
| `test/unit/docs.test.ts` | the install tag, the generated sections, the fixed-context budget, and that security, quickstart, automations and skills describe plain OpenCode confirmation accurately |
| `test/unit/dead-code.test.ts` | every `src/` and `test/support/` export is imported by another file, and the handlers' recorded X tools match each method's declared operations |
| `test/unit/skills.test.ts` | the skills, their frontmatter and every referenced tool name against the manifest |
| `test/unit/notice.test.ts` | `NOTICE` against the packages the bundle inlines |
| `test/unit/release.test.ts` | the Release workflow's files and checksums |
| `test/host/` | the built bundle in the real 2.6.7 host, including a fenced metered read over RPC, allow-by-default actions, the skills, and a restarted host over the same plugin data with post and direct-message replay, a lost response and a mentions cursor |
| `test/conformance/synthetic-fixture.test.ts` | the programmatic `syntheticProviderFixture` for X, the independent 101-row MCP classification against the manifest and guards, all 56 provider effects (12 non-local action commits and 44 raw MCP mutations) with independent exact answers and complete state on both aliases, explicit null and malformed call refusal, effect-free rejected calls, read controls, validated injected factory results with independently frozen expectations and actual callbacks, and opt-in newer-kit controls |
| `test/host/synthetic-fixture.test.ts` | the byte-checked packed entry in the real 2.6.7 SDK host with model-free queue activation, full previews, all 13 action pairs including the local revoke with test-controlled simulated host connection memory and complete alias state, exact ordered attempts and complete state, fresh permission asks with resources, aliases, decisions, successful replies and zero dispatch before approval for every protected action and all 44 raw MCP mutations through the registered packed MCP guard, applied-write lost response and replay after reopen, and restarted mention, bookmark and timeline exact events, terminal cursors, time filters, ordered calls and wrong alias and wrong owner refusals |
| `test/pack/` | the packed tarball, its files and its `./server` entry in the 2.6.7 host |
| `test/conformance/` | the recorded fixture replays through the handlers, and the programmatic synthetic fixture drives the actual adapter and packed host |

## Scope of tests

These tests run against `@we-the-rebel-alliance/plugin-contract` v0.8.3, at commit `cccf84a31421717b335bde9f7d06bf86e5a863ec`, and the local synthetic X. The manifest is capabilities wire version 2 for OpenCode `2.6.7`, with `tested: []`.

- The package pins `@we-the-rebel-alliance/plugin-contract` v0.8.3 in `package.json` and commit `cccf84a31421717b335bde9f7d06bf86e5a863ec` in `package-lock.json`.
- Source tests cover exact method mapping, private mixed-source handling, snapshots for `x.dms`, `x.trends` and `x.lists`, whole-source refusal of `scope`, cursor binding and handler-boundary refusals.
- Action tests cover effect-free previews, synthetic host-signed grants through `register` and `act`, single-use replay, declined asks, cancellation and uncertain writes. On plain OpenCode, `all` is allow-by-default, `ask-changes` asks before mutating methods and `read-only` denies them. The nine vendor tools that belong to a declared action are routed to those actions, and a commit's fresh inner call asks once in total.
- Host and conformance tests check the bundle in embedded OpenCode `2.6.7`, including fenced background reads with and without `dailyLimit` and allow-by-default actions.
- No live route, account, credential, provider call or model evaluation is used in tests.

## Release path checks

The release report leaves `T1.replay-safe`, `T1.cursor-persistence` and `T1.synthetic-fixture` unproven because its
CLI has no trusted synthetic provider fixture and never contacts a provider. The local suites reconcile those paths
against the actual plugin and deterministic stand-ins in `test/support/fake-x.ts` and the host tool executors:

| Reported path | Local proof |
|---|---|
| `commit_article_draft`, `commit_bookmark_add`, `commit_bookmark_remove`, `commit_chat_archive`, `commit_chat_read`, `commit_chat_send`, `commit_chat_unarchive`, `commit_chat_unread`, `commit_post_create`, `commit_post_edit`, `commit_post_quote`, `commit_post_reply` | `test/unit/release-paths.test.ts` runs each named action through preview, accepted commit, journal reopen and replay, then repeats each with a dropped response and a restart. `test/host/release-paths.test.ts` repeats the post and chat paths on the built bundle in the 2.6.7 host |
| `events_list` mentions, bookmarks and timeline cursors | `test/unit/release-paths.test.ts` has one case per feed across an overlapping response, a journal reopen and a cross-account refusal; `test/unit/feed.test.ts` covers the walk and page shapes; `test/host/release-paths.test.ts` resumes a mentions cursor after a host restart |
| Account selection for a post, reply and direct message | `test/unit/release-paths.test.ts` pins the similar handles AnaWork and AnaPersonal, checks that previews make no provider call or charge, and checks that a declined or cross-account commit makes none |

The unit stand-in counters are independent of the handler answers. The unit cases assert exact simulated charges: a
preview makes zero provider calls, zero effects and zero bills; a successful post, chat or Article commit makes one
write call, one effect and one bill, and a bookmark commit also makes its identity read and user bill. A replay after a
unit restart makes zero new calls, effects or bills and returns the first answer with the same destination ids. A
dropped response leaves one accepted effect and one bill, and the repeated unit plan makes zero new calls and reports
the uncertain outcome without resubmitting. The host test measures provider calls and accepted effects, not simulated
bills, and asserts zero new calls and zero new effects on replay after restart. Request and response bodies are not
written to any report; counters name only the account, tool and effect target or reference.

The same checks run through `npm test` and `npm run check`; the focused invocation is:

```sh
npx vitest run test/unit/release-paths.test.ts test/unit/execution.test.ts test/unit/feed.test.ts test/host/rpc.test.ts test/host/release-paths.test.ts
```

CI runs that suite through the reusable plugin check in `.github/workflows/ci.yml` (`plugin / check`, with
`npm ci --ignore-scripts`, lint, typecheck, the committed bundle comparison, `npm test`, `plugin-kit check` and
`plugin-kit docs --check`) and installs the pushed commit in OpenCode 2.6.7 (`plugin / install`). The release workflow's
`verify` job downloads a release's files and runs `sha256sum -c SHA256SUMS` on them.

The host test loads the checkout's committed `dist/index.js` by default, so CI needs no release download or network.
To run the same host checks against the extracted v0.0.11 release archive entry, verify the exact published digests
first and then point `X_RELEASE_ENTRY` at the extracted bundle:

```sh
sh -eu <<'SH'
repo=$PWD
dir=/tmp/x-plugin-v0.0.11-release
rm -rf "$dir"
mkdir -p "$dir"
gh release download v0.0.11 --repo we-the-rebel-alliance/x-plugin --pattern we-the-rebel-alliance-x-plugin-0.0.11.tgz --pattern conformance.json --pattern SHA256SUMS --dir "$dir"
(
  cd "$dir"
  printf '%s  %s\n%s  %s\n%s  %s\n' \
    7018a84425d39f6d60bc80e729bba0a80fe9501c27a612fa74c86e6df5446398 conformance.json \
    47a6a6eb30ca3dcb553997b913fb7bced21bd4dfd239210ee790126d56518ac8 SHA256SUMS \
    ef945f0d4d3177d612759d1557839296700cc6ba4c2cd1bceb37a849b685ceac we-the-rebel-alliance-x-plugin-0.0.11.tgz | sha256sum -c -
  sha256sum -c SHA256SUMS
)
test "$(tar -tzf "$dir/we-the-rebel-alliance-x-plugin-0.0.11.tgz" | wc -l)" -eq 11
tar -xzf "$dir/we-the-rebel-alliance-x-plugin-0.0.11.tgz" -C "$dir"
ln -s "$repo/node_modules" "$dir/package/node_modules"
cd "$repo"
X_RELEASE_ENTRY="$dir/package/dist/index.js" npx vitest run test/host/release-paths.test.ts
SH
```

The archive's 11 entries are the published files; the exact archive digest, the `SHA256SUMS` digest and the
`conformance.json` digest pin the download before the extracted entry runs.

Limits of this fixture: the stand-in applies the documented answer shapes and refusal rules but is not X, so it cannot
prove live server idempotency, OAuth, rate limits, effective pricing or network faults. A restart reopens the durable
journal and constructs fresh plugin and host instances in one test process; it is not an operating-system process crash
or a concurrent multi-window run. The provider state and cursor tokens are synthetic, and the plugin-kit CLI trust
report remains unproven because `test/support/fake-x.ts` is a test stand-in rather than a trusted
`syntheticProviderFixture`.

## Synthetic provider fixture

`test/conformance/synthetic-fixture.ts` exports `createFixture(factory = syntheticProviderFixture)` and the trusted
`xSyntheticFixture` built with the pinned v0.8.3 factory. The caller can pass the matching public factory so that the
fixture and a separate `runConformance` share the same trusted identity. Newer-kit `options` and `mcpStatus` controls
are opt-in through `createFixture(controls)` or the second argument; no authority options are added by default. The
fixture holds two clearly synthetic aliases, `work` and `personal`, with invented posts, conversations, lists, sources,
scheduled items, media uploads, read cursors and a post owned by each active fixture account. Its independent 101-row
table classifies every MCP tool and each mutating tool has an explicit expected operation, account, target and
before/after state transition. Twelve non-local action commits and all 44 raw mutations are modelled as actual state
transitions; the six reads the plugin itself calls are served from state, and the remaining pass-through read tools are
classified but refuse invocation rather than fabricating success. An edit must target an existing post owned by the
active account; foreign and nonexistent edit targets are refused without effects or state changes.

Factory compatibility checks are split between the two sides. `createFixture` freezes an independent pre-factory public
reference and a deeply frozen spec, passes the supplied factory as its sole argument once, and validates the returned
public fixture kind, public fields, own enumerable frozen data descriptors, nested frozen contents, rejection of
unexpected or uncertain fields, and `options` or `mcpStatus` values when present. It does not call a local trust
verifier, copy a trust marker or claim that hidden adapters were inspected. The matching public verifier belongs to the
caller. `test/conformance/synthetic-fixture.test.ts` checks trust with a separately copied clean contract graph and a
disposable instrumented copy whose temporary test-only export observes that copy's own `serializeSyntheticFixture`. It
compares returned adapter identity and MCP tool declarations with the original references, exercises the returned MCP
and ask callbacks, and proves the combined observation fails for missing MCP, a substituted MCP call, substituted
tools, hidden fetch, unconditional approval or missing approval while the frozen original spec remains intact.
Refused factories cover wrong plugin, accounts/ownership, state, uncertain, extra fields, hidden descriptors and
shallowly frozen nested contents. The copied graph is disposable test data; dependencies, production exports and trust
are unchanged.

The fixture and host suites reconcile the historical `K8.x.fixture` gaps locally:

| Reported path | Local proof |
|---|---|
| `T1.cursor-persistence` for `x.mentions`, `x.bookmarks` and `x.timeline` | `test/host/synthetic-fixture.test.ts` reads complete first, resumed and terminal envelopes across host restarts (source, account, owner, exact events, cursor, more, trust, measured cost, gaps, plugin, asOf and exact own keys), applies exact time filters, checks every ordered provider read cumulatively through the final page, refuses both cursors under the other alias and under a changed owner identity with complete failure metadata and no provider effect, and proves targeted early mutations of early page and failure envelopes fail the checks |
| `T1.synthetic-fixture` | `test/conformance/synthetic-fixture.test.ts` checks trust, the 101-row classification against the manifest, all 56 expected effects against the actual adapter and complete before/after state for both aliases, independent exact answers, rejected null, extra, malformed, foreign-edit and nonexistent-edit calls before effects, read-only effects, validated injected factory results and opt-in controls |
| `T1.replay-safe` for the 12 non-revoke actions | `test/host/synthetic-fixture.test.ts` previews and commits every non-revoke action from the byte-checked packed entry, asserts full previews, fresh asks, exact provider attempts, exact results and complete state, then replays each planId with zero new attempts, effects or state changes; the applied-write lost response proof checks one applied effect and a later replay after host reopen with no dispatch |
| `x.revoke` pair | `test/host/synthetic-fixture.test.ts` previews the local revoke, refuses it under a fresh ask with no state change, approves once, replays both refused and approved with no second status call and zero provider attempts or effects, checks the test-controlled simulated host connection memory becomes `needs_auth` for `work` while `personal` stays connected, checks status, complete alias lists and sibling identity, then reopens the host without recreating the revoked connection and replays again without dispatch |
| Ask refusal, approval and replay | `test/host/synthetic-fixture.test.ts` declines a real permission ask with one prompt and no provider call, approves once with one prompt and exact attempts, and replays both denied and allowed with zero second attempts; every protected action and all 44 raw MCP mutations use fresh asks with exact resources, alias routing, successful replies and zero dispatch before approval; raw mutation request, answer, attempt, effect and state oracle snapshots are frozen before dispatch |

Limits kept visible:

- Pinned contract v0.8.3 lacks the synthetic MCP tool bridge into `ctx.tool.list()` that makes a vendor-tool provider
  reachable inside the generic T1 worker. The local host proof uses the fixture provider's own tool list and controlled
  MCP status; the generic `runConformance` and v0.8.3 worker are not invoked here.
- Pinned v0.8.3 also lacks newer-kit fixture options, controlled MCP server status and model-free activation. The
  fixture accepts those controls opt-in for a newer kit, and the host proof uses queue activation with `resume: false`
  and propagates prompt errors.
- `revoke` is a local host action with no provider effect. The pinned and current generic synthetic effect loop expects
  an expected operation and state transition for every commit method; exempting local actions needs shared host or kit
  support, so the revoke proof stays direct and host-state based here.
- The fixture models the X reads the plugin calls and actual state transitions for every mutation tool; the other
  read-only pass-through tools are classified and listed without manufactured success. The packed host proof runs the
  embedded OpenCode 2.6.7 SDK, not a stock binary, real X service or release archive. Its revoke proof uses a
  test-controlled simulated host integration connection store, distinct from any real OpenCode credential connection,
  and it persists that memory across reopen to prove the revoked alias is not recreated. No test claims generic
  conformance qualification or a release.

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
