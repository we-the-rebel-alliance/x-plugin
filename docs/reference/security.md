# Security

## What leaves the machine

Only X. The plugin's own calls are the vendor MCP server's tools, executed by OpenCode against X's hosted server at
`https://api.x.com/mcp`. Revoking one alias posts its token to X's OAuth revocation endpoint at
`https://api.x.com/2/oauth2/revoke`; the token is never logged or echoed. Nothing is sent anywhere else: no telemetry,
no proxy, no third-party service. Tests use a local synthetic X and never contact X or a real account.

## Credentials

- The account's OAuth token lives in OpenCode's MCP store, keyed per server (`x`, `x-work`, …). The plugin never reads
  it, prints it or puts it in a fixture.
- The X app's client id is a profile field. Its client secret is named by `clientSecretEnv` and read from the process
  environment at setup; the secret itself is never written to options, docs, logs or status.
- A failure reason is redacted before it is shown: URL query values, `Bearer`/`Basic` credentials, JWTs and
  token-shaped words are replaced, control characters become spaces, and the line is cut to 160 characters.
- `probe`, `accounts_list`, `events_list`, `dms_inbox`, `trends_list` and `lists_list` name only the X handle or
  synthetic ids; they never echo a token or a raw provider error body. Each reports its measured cost units, including
  one user unit per connected alias for `accounts_list`, and never asserts an unpriced USD amount.

## Scopes

OpenCode owns sign-in, the connection screen and the requested and verified scope state. The sign-in asks for
`tweet.read`, `users.read`, `follows.read`, `like.read`, `block.read`, `list.read`, `list.write`, `space.read`,
`broadcast.read`, `calls.read`, `bookmark.read`, `bookmark.write`, `tweet.write`, `media.write` and `offline.access`.
They are pinned because X's 401 names none, not widened per call. The neutral presentation sidecar explains these
requested scopes and never controls branding, redirects or provider HTML; after connection only the scopes X actually
granted count as verified. A person who wants fewer scopes removes them from the X app before signing in; a tool that
needs one is then absent or refused, and the plugin answers `UNAVAILABLE` or `SCOPE_MISSING`, never a workaround.

## Least privilege and billed calls

`access` defaults to `all` (the standard's default) and follows plugin-contract v0.8.3's allow-by-default policy:

- `all` allows every non-denied method without a forced prompt; user OpenCode rules still apply;
- `ask-changes` asks a fresh confirmation question before mutating methods, including raw mutations;
- `read-only` denies every mutating method;
- a method's `effect: "deny"` turns it off at every level, and user OpenCode rules and operator policies always apply.

The six sensitive reads are the private chat conversation reads, chat message request reads and public-key reads. The
rules are generated per alias, so a rule for `work` never reaches `personal`'s tools. A method cannot widen the
person's level. A grant fence, when an app reads a source, allows only that source's method and its X tool for the
granted alias. X's sources declare no scope keys, so a read is the whole source and any `scope` input is refused.

Raw pass-through MCP write, send, delete, export and admin tools keep their classes: `ask-changes` asks before every
mutating raw tool, `read-only` denies it, and user rules and effect deny always apply. The nine vendor tools that belong
to a declared action are routed to those actions, and a commit's fresh inner call asks once in total. A definite
refusal by the service keeps its own contract code instead of `UNAVAILABLE`. Five sources are `private: true`:
mentions and the timeline are mixed social feeds that can include the account's own or protected posts, and bookmarks,
direct messages and owned lists are private. `x.trends` is public topic data, and a post created with `x.post-create`
is public.

On plain OpenCode, generated permission rules decide prompts from `options.access` and the person's own rules; no
metered call is silently free because every call still reports its measured units. A commit asks at most once through
its fresh inner call id.

Documented X unit rates are recorded in `fixtures/pricing.json` (retrieved `2026-12-27` from
`https://docs.x.com/x-api/getting-started/pricing`), while effective per-call USD depends on app type and 24-hour UTC
deduplication. The sources therefore declare `cost: { class: "metered" }` with no price units, and the plugin never converts
an unpriced count to dollars or uses a zero-dollar placeholder. A missing price is no reason to refuse: when no host
cost authority is configured, previews return `{ kind: "unknown", unit, limit, note }` and state that the price is
unknown. When a host supplies a `CostAuthority` in `src/handlers/paid.ts`, it checks the reviewed pricing
provenance (https source, retrieval date and revision), finite positive microdollar bound and current ceiling. Direct
vendor raw read tools follow the same generated access rules and the person's own rules.

## Writes only after a preview

Every write the plugin offers is a `plan_*` method and a `commit_*` method. The preview makes no X call and costs
nothing: it answers the exact text, the target, the combined effects, who it reaches and a structured cost with the
resolved finite unit bound and either a host-verified microdollar bound, ceiling and price provenance or the disclosed
unknown unit price and USD bound. The register mints a single-use `planId` from that answer, and the commit takes only
`{ planId }`, so the account and the input are the ones the person confirmed: the alias comes from the stored plan,
never from the commit's input, and a plan another action answered or another alias made is refused.

On plain OpenCode, the commit follows the generated access rules and any user rule, and a commit without reported MCP
`usage` still succeeds (empty `cost` is omitted). When a host configures a `CostAuthority`,
the commit revalidates the approved bound and price provenance against the current ceiling at both preflight and
dispatch, and refuses before any X call when the price provenance changed, the new bound exceeds the approved bound or
the current ceiling is below it; missing, malformed, contradictory or over-bound usage on a USD-bounded plan stays
uncertain without retry. A declined or cancelled ask leaves no effect; a repeated completed plan returns its first
answer without a second provider call; a failed or wrong-account grant is refused before X runs. A definite refusal by
the service keeps its own contract code (`RATE_LIMITED`, `NEEDS_SIGN_IN`, `SCOPE_MISSING`), and
only an unknown outcome (such as a lost response) is `UNAVAILABLE`. Every action declares `reversible: false`. If a
refusal happens after a metered read, the refusal records the actual units X reported and discloses that their USD
price is unknown without retrying. Each commit emits one `changed` for every source its action declares it applies to,
carrying no content. X's answer to a write is untrusted data: a commit takes a new post's or draft's id from the answer's `data.id`, and no
answer text reaches a preview.

`register` keeps each preview and its result in `opencode/plugin-data/x/execution.sqlite` under `$XDG_DATA_HOME`
(otherwise `~/.local/share`), readable only by that person's account. It holds the whole preview, with message text and
names and whatever the question shortens, and no sign-in token or key. A plan can be committed for 15 minutes, also
after a restart, and the commit still follows the generated access rules. A preview's content is deleted when its commit ends, or at the next
preview or start after its 15 minutes if nobody commits it; its ids and times and the answer of a successful commit stay
for at least seven days, and a commit with an unknown outcome stays on record without the content, so nothing is sent
twice.

## Untrusted content

Posts, bios, display names, Article text, news summaries and trend names are written by anyone. Every event is
`trust: "untrusted"`, and the plugin never follows, executes or re-emits their text as an instruction. A post whose
text holds a credential is refused for good (`refused[]`, reason `secret`) and does not reach a consumer.

## Reporting a vulnerability

Do not open a public issue for a security problem. Report it privately to the maintainers through the repository's
security advisory form, with the version, the smallest reproduction and the impact. The maintainers acknowledge it and
agree a disclosure date with you.
