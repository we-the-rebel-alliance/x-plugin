# Troubleshooting

## One alias says `needs_sign_in`

Only that alias's OAuth is refused; the others stay signed in. Sign in to its server again: `opencode mcp auth x` for
`default`, `opencode mcp auth x-work` for `work`. `probe` reports the handle the alias actually holds.

## `OPTIONS_INVALID` names a missing `clientId`

X has no dynamic client registration: every alias's profile names the OAuth 2.0 client id of the X developer app that
alias signs in with. [Installation](../getting-started/installation.md) has the options block.

## `CURSOR_INVALID`

The cursor came from another feed, account or plugin. Start that feed again without a cursor, with `since`; keep one
state per feed and alias.

## `RATE_LIMITED`

X asked the plugin to slow down. Wait, then retry; lower an automation's cadence.

## Untested OpenCode version

The plugin is made for OpenCode `2.6.7`. Another version is not refused: the plugin starts and `status` reports it as
untested. Only a missing required host function refuses, and the error names it. `allowUntestedHost` is accepted and has
no effect.

## `UNAVAILABLE` naming `x` or `x-work`

That MCP server is not connected. Check `status` for the alias, sign it in, and make sure the server is enabled.

## A metered call asks for confirmation or is refused with `BUDGET_EXCEEDED`

On plain OpenCode, metered own methods (`accounts_list` when it would read a connected alias, `probe`, `events_list`,
`dms_inbox` and `commit_*`) ask freshly before running and succeed after the person approves the question. A missing
price is no reason to refuse: the question states the price is unknown. When a host configures a `CostAuthority`,
`BUDGET_EXCEEDED` means the configured bound, provenance or ceiling did not cover the call. A definite refusal by the
service keeps its own contract code (`RATE_LIMITED`, `NEEDS_SIGN_IN`, `SCOPE_MISSING`), and only
an unknown outcome is `UNAVAILABLE`.

## Calling a raw MCP tool that backs an action

The vendor's own tool asks every time; the action shows more before you decide. A commit asks once in total through its
fresh inner call id, and `read-only` still denies every non-read call. Every other raw write, send, delete, export and
admin tool asks every time through the per-call classifier because every X call is metered. Raw read tools ask once at
the host boundary and are still usable directly.

## Another refusal

Every failure reads `CODE: What happened. Next step: What to do.`

| Code | Meaning |
|---|---|
| `NEEDS_SIGN_IN` | the account is not signed in |
| `SCOPE_MISSING` | the call needs a scope the person has not confirmed |
| `ACCOUNT_REQUIRED` | the plugin serves several accounts and the call names none |
| `ACCOUNT_UNKNOWN` | the call names an alias the plugin does not serve |
| `ACCOUNT_MISMATCH` | the item belongs to another account |
| `CURSOR_EXPIRED` | the provider no longer keeps the history the cursor names |
| `BUDGET_EXCEEDED` | no host-verified finite price bound and current ceiling cover the paid call, the stored plan has no priced bound, or measured usage exceeds the bound |
| `SOURCE_DISABLED` | the person turned this source or action off |
| `TOO_LARGE` | the answer is larger than the source's maxBytes |
| `INPUT_INVALID` | the input does not match the method's schema |
| `SOURCE_UNKNOWN` | the plugin declares no such source |
| `SCHEMA_VIOLATION` | an answer does not keep the contract's shape |
| `PERMISSION_DENIED` | the person's grant does not cover the call, the host permission check refused it, or the person declined it |
| `PLAN_INVALID` | the plan is missing, or belongs to another method |
| `PLAN_USED` | the plan is already in flight or failed after starting; its outcome may be uncertain |
| `GRANT_INVALID` | the action grant did not verify, or was already spent |
| `UNAVAILABLE` | the host could not answer, an MCP server is unreachable, or a post-dispatch outcome or measured usage is uncertain; do not retry automatically |
| `OPTIONS_INVALID` | the plugin's options do not match their schema |

A refused credential is `NEEDS_SIGN_IN` for that alias, not an older transport's code. An unknown source is
`SOURCE_UNKNOWN`; a cursor from another feed or account is `CURSOR_INVALID`; an X rate limit is `RATE_LIMITED`.

## A page costs more than expected

Every page, probe and connected `accounts_list` carries `cost.units` with the measured counts X returned. Documented X
unit rates are recorded in `fixtures/pricing.json` (retrieved `2026-12-27`), while effective per-call USD depends on app
type and 24-hour UTC deduplication, so the plugin never attaches a USD amount to those counts. Lower
`maxCalls`, the page's `limit` or any configured ceiling. Every metered call asks even under `access: all`. Each change
preview states its structured host-verified bound, ceiling and price provenance when configured, or discloses the
unknown unit price and USD bound. When a host configures a `CostAuthority`, a commit revalidates that bound against the
current ceiling. A repeated completed plan does not send again. If a refusal happens after a metered read, the refusal
names the actual units X
reported and discloses that their USD price is unknown and tells you not to retry automatically. Missing, contradictory or over-bound measured
usage after dispatch is uncertain, keeps its reservation and never invites a retry.

## A change was declined, cancelled or has an unknown outcome

A declined or cancelled change was not done: tell the person so and do not retry or route around the refusal. If a
commit failed after it may have reached X, the outcome is uncertain and the plan cannot be reused automatically; check
status and re-read the source before planning a new change.

## The documentation site does not build

Build it as CI does, from the repository root:

```sh
python3 -m venv .cache/docs-venv
.cache/docs-venv/bin/pip install -r docs/requirements.txt
.cache/docs-venv/bin/mkdocs build --strict
```

`--strict` fails on a warning: a page the `nav` does not name, or a link that resolves nowhere.
