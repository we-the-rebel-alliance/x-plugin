# Changelog

## [0.0.12] - 2026-12-30

- **Documentation:** aligns `README.md` to the canonical ten-section order, placing `Capabilities` and `Errors` directly after `Documentation`, updates the install pin to `v0.0.12`, and completes the skills for all six sources and thirteen actions with the `v0.8.3` allow-by-default permission wording.
- **Permissions:** removes stale copy claiming metered reads prompt under `access: "all"` from handler descriptions, the presentation sidecar and comments, matching plugin-contract `v0.8.3` allow-by-default permissions, and removes stale beta host wording from the README and docs.
- **CI:** pins `reusable-plugin-ci.yml` to commit `b05dc2ef3d171ecce412b4bae157f82f879744ac`, keeping `reusable-plugin-release.yml` pinned at commit `676c58ee37ae4d3661ffca68150f37bfe84adabc`.
- **Release:** bumps `package.json` and `package-lock.json` to `0.0.12`, refreshes the generated docs, conformance fixture and committed `dist/`.

## [0.0.11] - 2026-12-30

- **Contract:** moves to `@we-the-rebel-alliance/plugin-contract` v0.8.3, commit `cccf84a31421717b335bde9f7d06bf86e5a863ec`, and adopts allow-by-default permissions: under `options.access: "all"` every non-denied method runs without asking, `ask-changes` prompts for mutating methods, `read-only` denies them, and `effect: "deny"` and user OpenCode rules always apply. Method-level `effect: "ask"` declarations are removed; metered calls still report measured units, previews still disclose unknown prices honestly, and no price is invented.
- **Sources audit:** keeps `x.mentions`, `x.bookmarks`, `x.timeline` and `x.dms`; adds `x.trends` (snapshot `list`, `trends_list` over `get_trends_by_woeid`, worldwide WOEID 1 by default, public and metered) and `x.lists` (snapshot `list`, `lists_list` over `get_users_me` and `get_users_owned_lists`, private and metered). Both new snapshots report measured `trend`/`list` units, screen credentials, cap at 50 items and 64 KB, and declare no `dailyLimit` (the same choice as `x.dms`; the v0.8.3 kit's `sources.daily-limit` warnings are left visible and the per-call bounds remain explicit).
- **Actions audit:** keeps all eight existing actions and adds five preview-then-commit actions cleanly backed by declared X MCP tools: `x.post-reply`, `x.post-quote` and `x.post-edit` over `create_posts`; and `x.chat-unread` and `x.chat-unarchive` over `mark_chat_conversation_unread` and `unarchive_chat_conversation`. Delete post, like and repost are not added because no such X MCP tools exist in the declared 101-tool inventory; other remaining writes stay raw MCP tools. New vendors tools in `MCP_ROUTES` cover the nine action-backed raw tools.
- **Release:** plain `0.0.11` version with tag `v0.0.11`, refreshed NOTICE, generated docs, conformance fixture and committed `dist/`.

## 0.0.10 (2026-12-28)

- **Contract:** moves to `@we-the-rebel-alliance/plugin-contract` v0.8.1, commit `ac7885054679c116c4df5633dfd6a258063fd324`.
- **Host connector-token broker mode:** adds optional `mode: "broker" | "oauth"` per account alias and top-level `connectorTokenEndpoint` (`https://`, or loopback `http://` only). When a host connector bridge (`OPENCODE_CONNECTOR_TOKEN_URL`, `Symbol.for("opencode.plugin.connectorToken")`, or `.connectorToken` on `Symbol.for("opencode.plugin.resourceToken")`) is active and no BYO OAuth configuration is set, accounts automatically request short-lived `"x"` bearer tokens via `createConnectorTokenAccessor` and call `https://api.x.com/mcp` directly without falling back to local credentials. BYO OAuth and stock OpenCode remain unchanged. Paid calls keep `effect: "ask"`, `status` reports `"Your administrator has not set up X yet"` (`needs_sign_in`) when unconfigured while keeping policy denials and unmatched HTTP 403s as `error`, automatic refresh runs at most once on transport HTTP `401` rejections, and `accounts_list` retains healthy broker aliases.
- **Multi-alias HTTP endpoint guard:** fails closed in `setup` when more than one broker-mode alias is configured on the HTTP connector-token endpoint.

## 0.0.0-beta.6 (2026-12-28)

- **Contract:** moves to `@we-the-rebel-alliance/plugin-contract` v0.0.0-beta.9, commit `4634b2073cd17872fe748aa2393c0dab3d6540e1`. Keeps the plugin entry loaded for full confidential-client and per-alias OAuth redirect parity.
- **Declared daily limits:** adds `dailyLimit` beside `cost` on `x.mentions` (`60 post/day`), `x.bookmarks` (`30 post/day`), and `x.timeline` (`100 post/day`) so fenced background reads run within each account's durable UTC-day limit, while `x.dms` declares no `dailyLimit` and stays refused for background reads.

## 0.0.0-beta.5 (2026-12-28)

- **Daily UTC read limits:** adds durable per-account, per-UTC-day unique-post read limits defaulting to `60` (`mentions`), `30` (`bookmarks`), and `100` (`timeline`), configurable globally via `options.dailyLimits` and per account via `options.accounts.<alias>.dailyLimits` (`0` disables a source). Counts posts returned by X (including initial catch-up fills and posts dropped by screening or byte limits), persists `alias:<alias>` keys and truncated SHA-256 digests for owner and post IDs in an atomic mode-`0600` ledger under `XDG_STATE_HOME` (`opencode/plugins/x/daily-limits.json`), keys both alias and verified owner digests, prunes days older than yesterday UTC, fails closed with `UNAVAILABLE` on corrupt/unreadable ledger files, and refuses further reads with `RATE_LIMITED`, `retryAfterSec`, and the exact UTC midnight resume time (`YYYY-MM-DDT00:00:00Z`).
- **Mid-fill pause without re-fetching:** when a `mentions` or `timeline` walk hits the daily limit after reading a page, it emits the already-returned posts immediately and stores a high-water mark (`h`) in the cursor so later UTC days continue older pages and then resume past `h` without re-fetching those posts.
- **Persisted verified owner for `status`:** saves each alias's last verified `{ id, label }` owner in a separate atomic mode-`0600` cache under `XDG_STATE_HOME` (`opencode/plugins/x/owners.json`) so `status` reports the owner immediately after a restart without spending a `get_users_me` read. Cleared on `revoke`, `NEEDS_SIGN_IN`, and `SCOPE_MISSING`.

## 0.0.0-beta.4 (2026-12-27)

- **Bounded polling and home timeline limits:** removes the per-poll `until_id` gap-check read on `mentions` and `timeline`, reduces steady-state follow-up poll page sizes to `10` (`POLL_PAGE_SIZE` / `BOOKMARK_POLL_PAGE`), keeps initial catch-ups and narrowed burst continuations at full page sizes (`100` / `50`), clips initial `x.timeline` catch-ups to X's documented 7-day window (reporting `gap: { reason: "expired" }` once when clipped), detects >7-day idle polls locally, and guards single-call timeline walks at 3,200 posts.
- **Per-account caching:** caches `get_users_me` identity (1-hour TTL) and author profiles (`includes.users`) per alias, omits `expansions: "author_id"` on follow-up feed polls to reuse cached authors without redundant expansion reads, and clears cached entries on `NEEDS_SIGN_IN` or `revoke`.
- **Owner-bound cursors:** binds `events_list` cursors to a 16-hex-char SHA-256 digest of X's immutable numeric user ID (`oh`), refusing cursors with `CURSOR_INVALID` when a different X account signs in under the same alias.
- **Documented pricing and pre-connect estimate:** updates `fixtures/pricing.json` with X's official pricing and timeline-limit documentation URLs (`https://docs.x.com/x-api/getting-started/pricing`, `https://docs.x.com/x-api/posts/timelines/introduction`, retrieved `2026-12-27`), and adds the one-sentence typical monthly estimate (~$8-$12/month, fetched once and shared by consumers) to `presentation.v1.json` and `package.json`.

## 0.0.0-beta.3 (2026-12-27)

- **Contract:** moves to `plugin-contract` v0.0.0-beta.3, commit `adf52f959f68bab604d8a28c457f7d60a1517986`.
- **Release workflow:** pins the shared release workflow to `we-the-rebel-alliance/.github` commit `676c58ee37ae4d3661ffca68150f37bfe84adabc`.

## 0.0.0-beta.2 (2026-12-27)

- Sign-in instructions name `/mcps` and `opencode mcp auth`.
- `status` reports a server that is still connecting as such without writing an account event, and `needs_auth` wording covers both first and lapsed sign-in.

## 0.0.0-beta.1 (2026-12-27)

- **Contract:** moves to `plugin-contract` v0.0.0-beta.2, commit `e6eb2d0715665d27fbe5f921171c5de224d2c3bd`.
- **Storage of previews:** the content of a preview is deleted from the local file when its commit ends, or at the next
  preview or start after its 15 minutes if nobody commits it. The answer of a successful commit stays for at least seven
  days, so a repeated commit gets the same answer and nothing runs twice.

## 0.0.0-beta (2026-12-27)

- **Contract:** moves to `plugin-contract` v0.0.0-beta.1, commit `db6f0b6c3d407022e0ec8527df9063589a33fc10`.

`v0.0.0-beta` is a beta release for OpenCode 2.6.7.

- **Baseline bump.** The supported and recommended OpenCode beta baseline moved from `2.6.6` to `2.6.7`.
  `@opencode/plugin` and `@opencode/sdk` move to exact `2.6.7`, and `tested` stays empty until a real binary passes. The
  bullets below record the earlier `2.6.6` baseline.
- **Package and host.** The version is `0.0.0-beta`, capabilities are wire version 2, and the manifest supports and
  recommends exact OpenCode `2.6.6` with `tested: []` until a real binary passes. `@opencode/plugin` and
  `@opencode/sdk` move to exact `2.6.6`. Uses `@we-the-rebel-alliance/plugin-contract` v0.0.0-beta, at commit `06404083bb6a9f201e05c95410afefcbee0ca570`.
- **Sources.** All four sources declare their category and `private: true`: `x.mentions`, `x.timeline` and
  `x.bookmarks` are `social`, `x.dms` is `chat`. Mentions and the timeline are mixed feeds that can include the
  account's own or protected posts, so all four stay personal; only a new post is public. Source methods and
  operations keep their exact provider mapping, costs and bounds. The direct-message snapshot accepts only its fixed
  source and no cursor, window, scope, limit or page parameter. The initial bookmark listing walks its pages up to the
  read and limit bounds instead of truncating at five, `more` and cursor continuation tell the truth, and a cursor is
  documented as resuming after its page rather than replaying it.
- **Billed calls and actions.** Every billed read, including own handlers, `accounts_list`, low-risk raw MCP reads and
  sensitive reads, carries `effect: "ask"` even under `access: all`; `accounts_list` reports its measured user cost
  units. X's unit prices are not evidenced in this repository: the four sources declare `cost: { class: "metered" }`
  with no price units, earlier rate statements are withdrawn, and no count is converted to dollars. The seven vendor tools
  that belong to a declared action ask every time (the action shows more before you decide; a commit asks once in total),
  and every restored metered raw write asks every time through the per-call classifier; `read-only` refuses every
  mutating call. On plain OpenCode, metered own methods (`accounts_list` when connected, `probe`, `events_list`,
  `dms_inbox` and every `commit_*`) run after the person approves the forced confirmation question; a missing price is
  no reason to refuse, previews disclose `{ kind: "unknown", unit, limit, note }`, and commits without reported MCP
  `usage` still succeed when no USD bound is set. When a host configures a `CostAuthority`, it checks the reviewed
  pricing provenance, finite positive microdollar bound and current ceiling at preflight and dispatch, and missing,
  malformed, contradictory or over-bound usage stays uncertain without retry. Definite refusals by the service keep
  their own contract code, and only unknown outcomes are `UNAVAILABLE`. A refusal after a metered read records the
  actual units X reported and the unknown USD price without retrying. Every action declares its combined `effects`,
  states no unproven inverse claim and keeps `reversible: false`: bookmark add and remove cannot restore folder state or
  previous membership. Every rendered nested Article form field has a title.
- **Execution tests.** The synthetic X keeps per-instance state and a metered ledger without returning synthetic
  `usage`. Tests cover effect-free previews, approved synthetic host grants through the real `register` and `act`,
  wrong-account and wrong-input refusals, declined and cancelled asks, an aborted signal, replay of a completed plan
  without a second provider write, a spent grant, an ambiguous write preserved as an uncertain failure that is never
  retried automatically, full initial bookmark pages and cursor backlog draining, action-backed vendor tools asking
  every time under `allow` and denied under `read-only`, and cost evidence on refusals after a billed read.
- **Sign-in and skills.** Provider copy distinguishes requested from verified scopes and leaves branding to the host.
  Synthetic neutral and alternate-brand screen fixtures cover the callback-pending stage, a reduced grant, an
  unknown scope and a wrong-account observation. The skills name the real prefixed read tools, report measured units
  with X's unit prices unevidenced and the personal-feed versus public-post distinction, and explain confirmation,
  action-backed vendor tools asking every time, cancellation and uncertain outcomes.
- **Scope of tests.** No live X call, account, credential or model evaluation was used.

## 0.0.9 (2026-12-21)

Wave 4 (`#71`) adds seven preview-then-commit actions over X's own write tools, a direct-message inbox snapshot, and
the one bus event a commit emits:

- **`x.dms` snapshot source.** `dms_inbox` makes one billed `get_chat_conversations` read and answers the contract's
  `inbox` output inside a snapshot envelope: each conversation's id, last change and unread count, newest change first,
  and no message text. The source is `kind: snapshot`, private, signal `bus`, with a 64 KB cap and at most 25
  conversations; the contract derives its `chat` category from its id. The manifest then declared a direct-message
  read rate, which the beta withdraws because no pricing provenance is evidenced.
- **Seven actions, each a `plan_*` method and a `commit_*` method.** `x.post-create` and `x.chat-send` are
  `effect: "notify"`: a public post reaches anyone on X, and a chat message reaches everyone in the conversation.
  `x.bookmark-add`, `x.bookmark-remove`, `x.chat-read` and `x.chat-archive` are `effect: "local"` and
  `reversible: true`. `x.article-draft` is `local`: X has no publish or delete tool for a draft here.
- **A plan writes nothing, and a commit takes only its planId.** The register mints the single-use `planId` from the
  plan's answer, and the commit resolves the account from the stored plan, so the alias and the input are the ones the
  person confirmed. A plan another action answered or another alias made is refused, and a repeated `planId` never
  reaches X again. A commit declares `accounts: "none"`, because it takes no account: the stored plan carries it.
- **A commit runs X's own tool.** Each commit calls the vendor's MCP tool through the provider shim, so OpenCode's
  session rules still decide the inner call, and each commit nudges `rpc.x.changed` once per source its action's
  `appliesTo` names. X's answer is untrusted data: a commit takes a new post's or draft's id from the answer.
- **Every property of every action's input is titled**, so a host can show the confirm without guessing a label. Each
  action's `output` is one `anyOf` of its preview and its commit, and the commit branch describes the answer
  `commit_*` returns unwrapped: the contract's `act` checks `commitAnswer.output` against it.
- **A chat conversation id is any of the three forms X uses**: a numeric snowflake, a `g`-prefixed group id, or a
  canonical `<uid1>-<uid2>` 1:1 id. `dms_inbox` reads `unread` and `group_name`, expanding `participant_ids` to name a
  group whose own name is blank.
- **An inbox snapshot is bounded end to end.** Every item's title is flattened to one line of at most 120 characters,
  an item whose title or id holds a credential is dropped, `unread` becomes `null` when anything was dropped, and the
  whole serialised envelope stays inside the source's 65,536 bytes.
- **A commit re-validates its stored plan**, so a plan the register holds is still the shape X reads: the trimmed text
  and its length, the id forms, the reply/quote exclusion, a message id, the Article's title and its `content_state`
  with at least one block. An Article body over 40,000 bytes is refused at the preview, so a valid plan never overflows
  the register's 65,536-byte plan.
- `fixtures/conformance.json` records the new source, its probe, the seven actions' previews and commits, the emitted
  `changed`, and a host key with the one valid grant and the four refusals #40 names.
- `test/unit/actions.test.ts` proves each plan writes nothing, each commit sends exactly its planned input, every
  action's schema accepts the answer its commit gives `act`, a plan of another action or alias never reaches X, and the
  recorded grants still verify as recorded.
- The provider gains `conversations` and `write`, so a handler never opens a second path to X. `probe` accepts `dms` as a
  source name, and `dist/index.js` carries all of it.

## 0.0.8 (2026-12-20)

- Export `presentation.v1.json` and the SVG and PNG icons for neutral and branded hosts.
- Pin `plugin-contract` `v0.10.0`, commit `2b82d278d07186852382fba26b51f974f3529466`.
- Check the connection metadata and exported artwork in the packed plugin.

## 0.0.7 (2026-12-19)

- **OpenCode 2.6.4 and contract pin (`v0.9.0`):** upgrades `@opencode/plugin` and `@opencode/sdk` to `2.6.4`, sets `host.opencode` to `>=2.5.1 <2.7.0` (`tested: ["2.6.4", "2.5.1"]`), and pins `@we-the-rebel-alliance/plugin-contract` (`plugin-contract` v0.9.0) at commit `d4a0d0db5b48e06d883555ab9fb39ba94e6c692a` over `git+https://`.

## 0.0.6 (2026-12-18)

Sign-in behind an HTTPS reverse proxy that forwards to the local listener, with the redirect left out when nobody sets
one so X's own discovery still applies:

- **OAuth redirect and client options:** new nested `oauth: { redirectUri, callbackPort }` at top level and under
  `accounts.<alias>.oauth`, new top-level `redirectUri`, `callbackPort`, `clientId` and `clientSecretEnv` options, new
  per-alias `callbackPort` beside the existing per-alias `redirectUri`, and `X_OAUTH_REDIRECT_URI` with
  `X_OAUTH_CALLBACK_PORT` for a managed deployment. Both environment variables must be set together, and configured
  redirects forward both `redirect_uri` and `callback_port` to `Mcp.RemoteConfig.oauth`.
- **Precedence:** the alias's nested `oauth`, the alias's flat pair, the top-level nested `oauth`, the top-level flat
  pair, the environment pair, then the per-alias loopback default, so two aliases never share one port unless the
  person asked for it. A loopback redirect offsets its port per alias index, and a hosted one is forwarded unchanged.
- **Atomic pre-validation:** `planRedirects` in `src/accounts.ts` reads every alias's redirect before registering, so
  one unusable value fails setup with `OPTIONS_INVALID` and registers zero servers instead of leaving earlier aliases
  behind. A redirect must be an `https:` URL or an `http:` loopback one, with no user name, password, query or
  fragment, and a half nested pair, a non-integer port or a port outside 1 to 65535 is refused.
- **Refusals name the alias:** a refusal names `accounts.work.oauth.redirectUri` rather than a placeholder.
- **Contract pin and account tools:** `@we-the-rebel-alliance/plugin-contract` moves from `v0.6.0` to the released
  `v0.8.0` tag (#65), adding the new `x.revoke` action and the `accounts_list`, `plan_revoke` and `revoke` tools
  alongside multi-account reconciliation; `src/accounts.ts` applies the same OAuth redirect resolution to every alias.
- `test/unit/oauth-redirect.test.ts` proves the precedence, the refusals, the `callback_port` forwarding and the
  per-alias loopback default.
- `package.json`, `package-lock.json`, the built `dist/index.js`, `fixtures/conformance.json`, the install pins and this
  changelog name version `0.0.6`.

## 0.0.5 (2026-12-14)

The OpenCode 2.5.1 and plugin-contract v0.6.0 baseline, with the organisation's repository standard (decision 0058)
applied and no method, schema or behaviour changes.

- Host: tested on OpenCode 2.5.1, inside the new `>=2.4.5 <2.6.0` range. The dev dependencies `@opencode/plugin` and
  `@opencode/sdk` pin 2.5.1, and the host and pack tests start that release.
- Contract: pinned to `plugin-contract` v0.6.0, commit `b3af392c48abf670a85706b13230af0db119d63e`, over `git+https://`.
  The lockfile carries no `git+ssh:` URL. `dist/index.js`, `NOTICE`, `fixtures/conformance.json` and the generated docs
  are rebuilt against it.
- Telemetry: `register` carries `telemetry: { version }`, and `status` passes `call.traceparent` and `call.tracestate`
  to `accountTelemetry.record`, so each account event continues the call's trace.
- Decision 0058: the README gains its managed header, `LICENSE` names the organisation, `AGENTS.md` is trimmed to the
  120-line budget with the organisation baseline, and CODEOWNERS and `actionlint.yaml` follow the standard.
- CI: `ci.yml` calls `reusable-plugin-ci.yml@master` with `opencode-version: "2.5.1"` and adds a `repo-check` job from
  `reusable-repository-check.yml@master` to the required `ci` check. `release.yml` pins
  `df619fa03ec7fcd69cf0c415170edc204c6418b9`.
- The forked repository test is deleted: the organisation's `repo-check` holds those rules from outside.
- The install pins in the README and the docs move to `v0.0.5`.

## 0.0.4 (2026-12-08)

The OpenCode 2.4.5 baseline: the host API, the contract and the reusable workflows move up together, and no method,
schema or behaviour changes.

- Host: tested on OpenCode 2.4.5, inside the unchanged `>=2.4.1 <2.5.0` range. The dev dependencies
  `@opencode/plugin` and `@opencode/sdk` pin 2.4.5, the lockfile resolves `@opencode/client` 2.4.5 beside them, and
  the host and pack tests start that release.
- Contract: pinned to `plugin-contract` v0.4.3, commit `a1c2ddc6f4337d061285081cb70a884ce8891f90`, over
  `git+https://`. `dist/index.js`, `NOTICE`, `fixtures/conformance.json` and the generated docs are rebuilt against
  it; the manifest stays as it was apart from `host.tested`.
- CI: the reusable `ci` and `release` workflows of `we-the-rebel-alliance/.github` are pinned at commit
  `9845d9676dc7424f09171cec82ebefa97e77b88a`, which installs 2.4.5 in the smoke test. `ci.yml`, `docs.yml` and
  `release.yml` set `NODE_EXTRA_CA_CERTS` to the runner's CA bundle for their own jobs, so a Node step that fetches
  over TLS no longer fails with a chain error.
- The install pins in the README and the docs move to `v0.0.4`.

## 0.0.3 (2026-12-07)

The first release above the `v0.0.0` wave, cut from the merged wave work.

- The package resets to `0.0.3`, so the release tag sits above the `v0.0.2` line while the wave work, which landed on
  `0.0.0`, publishes for the first time.
- **One manifest.** `capabilities` declares the plugin identity, the `mcp` accounts, the options, all 104 callables
  (three of the plugin's own and 101 pass-through X tools, classified by the inventory), the three events sources, no
  action and no bus event. X's writes stay X's own tools: a tools-only plugin over a vendor's MCP server declares no
  actions, because the vendor's server owns the tools and the plugin has no preview or commit handler to name.
- **Accounts.** One vendor MCP server per alias, `x` for `default` and `x-work` for `work`; the profile names the X
  app's OAuth client id and, for a confidential app, the environment variable that holds its secret. A refused token
  refresh is the alias's `needs_sign_in`, with a redacted reason.
- **Three sources.** `x.mentions`, `x.bookmarks` and `x.timeline`, all events reads on one billed X service. Every page
  carries `cost.units` at X's published per-post, per-author and per-user rates; `probe` carries its one user unit.
  Cursors are bound to the plugin, feed and account.
- **Doors.** `register` wires every method as an agent tool, a Code Mode entry and an RPC method. X's tools are
  declared `mcp:<tool>` and owned by the vendor's server; the plugin registers no pass-through handler.
- **Skills.** `skills/x/SKILL.md` and `skills/x-write/SKILL.md` are read, validated and registered through `ctx.skill`,
  so the host lists both. A broken file fails setup with `SCHEMA_VIOLATION`.
- **Fixed context.** The namespace line is within the standard's budget and each skill description is within 300.
  Nothing is pinned and there are no per-request hooks.
- **Release.** The release workflow calls the organisation's reusable plugin release, pinned by commit, on
  `boxd-public` with `contents: write`. It publishes a non-draft GitHub Release from the committed `dist/`, with the
  packed plugin, `conformance.json` and bare-filename `SHA256SUMS`, and verifies the sums after it publishes. Nothing is
  published to npm: the package is private and the Release is the publication.
- **Docs.** The site sets code in self-hosted OpenMono 1.001 and normal text in self-hosted Inter 4.1, each with its
  licence, attribution and SHA-256 sums. `font: false` stops the theme asking a font host. The brand guard runs as its
  own CI job beside the plugin, docs and aggregate `ci` jobs.
- **The contract pin.** plugin-contract `v0.4.1`, commit `ae5b758c92cc6652d8738ce130b766026cfbbabd`, named by tag in
  `package.json` and by commit in `package-lock.json` and bundled into `dist/index.js`. The release marks an RPC
  method's output schema as trusted, so `events_list` and its page schema answer on OpenCode 2.4.1 instead of
  `rpc.invalid_output`; it also removes the contract's default sign-in brand and writes `none` in an empty generated
  cell. This plugin declares no action, so its manifest is unchanged.
- **Tests.** Unit tests for the handlers, the feed walk, the provider, the docs and the fonts; a same-timestamp
  page-boundary test that proves both posts are listed exactly once; a two-bookmark page proving the oldest-first
  order; a host test that reads the skill list from the real 2.4.1 host; a conformance recording for two synthetic
  aliases; the kit's real-host T1 on OpenCode 2.4.1; and a pack test that builds, installs and starts the tarball.

## 0.0.0 (2026-12-06)

The first release of `@we-the-rebel-alliance/x-plugin`, on plugin-contract v0.4.1:

- **One manifest.** `capabilities` declares the plugin identity, the `mcp` accounts, the options, all 104 callables
  (three of the plugin's own and 101 pass-through X tools, classified by the inventory), the three events sources, no
  action and no bus event. `version` is `0.0.0`. X's writes stay X's own tools: a tools-only plugin over a vendor's MCP
  server declares no actions, because the vendor's server owns the tools and the plugin has no preview or commit
  handler to name.
- **Accounts.** One vendor MCP server per alias, `x` for `default` and `x-work` for `work`; the profile names the X
  app's OAuth client id and, for a confidential app, the environment variable that holds its secret. A refused token
  refresh is the alias's `needs_sign_in`, with a redacted reason.
- **Three sources.** `x.mentions`, `x.bookmarks` and `x.timeline`, all events reads on one billed X service. Every page
  carries `cost.units` at X's published per-post, per-author and per-user rates; `probe` carries its one user unit.
  Cursors are bound to the plugin, feed and account.
- **Doors.** `register` wires every method as an agent tool, a Code Mode entry and an RPC method. X's tools are
  declared `mcp:<tool>` and owned by the vendor's server; the plugin registers no pass-through handler.
- **Skills.** `skills/x/SKILL.md` and `skills/x-write/SKILL.md` are read, validated and registered through `ctx.skill`,
  so the host lists both. A broken file fails setup with `SCHEMA_VIOLATION`.
- **Fixed context.** The namespace line is within the standard's budget and each skill description is within 300.
  Nothing is pinned and there are no per-request hooks.
- **Release.** The release workflow calls the organisation's reusable plugin release, pinned by commit, on
  `boxd-public` with `contents: write`. It publishes a non-draft GitHub Release from the committed `dist/`, with the
  packed plugin, `conformance.json` and bare-filename `SHA256SUMS`, and verifies the sums after it publishes. Nothing is
  published to npm: the package is private and the Release is the publication.
- **Docs.** The site sets code in self-hosted OpenMono 1.001 and normal text in self-hosted Inter 4.1, each with its
  licence, attribution and SHA-256 sums. `font: false` stops the theme asking a font host.
- **The contract pin.** plugin-contract `v0.4.1`, commit `ae5b758c92cc6652d8738ce130b766026cfbbabd`, named by tag in
  `package.json` and by commit in `package-lock.json` and bundled into `dist/index.js`. The release marks an RPC method's
  output schema as trusted, so `events_list` and its page schema answer on OpenCode 2.4.1 instead of
  `rpc.invalid_output`; it also removes the contract's default sign-in brand and writes `none` in an empty generated
  cell. This plugin declares no action, so its manifest is unchanged.
- **Tests.** Unit tests for the handlers, the feed walk, the provider, the docs and the fonts; a same-timestamp
  page-boundary test that proves both posts are listed exactly once; a two-bookmark page proving the oldest-first order;
  a host test that reads the skill list from the real 2.4.1 host; a conformance recording for two synthetic aliases; the
  kit's real-host T1 on OpenCode 2.4.1; and a pack test that builds, installs and starts the tarball.
