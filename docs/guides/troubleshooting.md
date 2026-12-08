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

## `HOST_UNTESTED`

OpenCode is outside the contract's range, `>=2.4.1 <2.5.0`. Use a tested release, or set `allowUntestedHost` if you
accept that the tested behaviour does not apply.

## `UNAVAILABLE` naming `x` or `x-work`

That MCP server is not connected. Check `status` for the alias, sign it in, and make sure the server is enabled.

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
| `BUDGET_EXCEEDED` | the read would cost more than the person allows |
| `SOURCE_DISABLED` | the person turned this source or action off |
| `TOO_LARGE` | the answer is larger than the source's maxBytes |
| `INPUT_INVALID` | the input does not match the method's schema |
| `SOURCE_UNKNOWN` | the plugin declares no such source |
| `SCHEMA_VIOLATION` | an answer does not keep the contract's shape |
| `PERMISSION_DENIED` | the person's grant does not cover the call |
| `PLAN_INVALID` | the plan is missing, or belongs to another method |
| `PLAN_USED` | the plan was already used by an earlier commit |
| `GRANT_INVALID` | the action grant did not verify, or was already spent |
| `OPTIONS_INVALID` | the plugin's options do not match their schema |

A refused credential is `NEEDS_SIGN_IN` for that alias, not an older transport's code. An unknown source is
`SOURCE_UNKNOWN`; a cursor from another feed or account is `CURSOR_INVALID`; an X rate limit is `RATE_LIMITED`.

## A page costs more than expected

Every page and probe carries `cost.units`, billed at X's published per-post, per-author and per-user rates. Lower
`maxCalls` or the page's `limit`. X's plan sets no spending limit of the plugin's making; the plugin stops at the page's
limit and never asks whether to spend.

## The documentation site does not build

Build it as CI does, from the repository root:

```sh
python3 -m venv .cache/docs-venv
.cache/docs-venv/bin/pip install -r docs/requirements.txt
.cache/docs-venv/bin/mkdocs build --strict
```

`--strict` fails on a warning: a page the `nav` does not name, or a link that resolves nowhere.
