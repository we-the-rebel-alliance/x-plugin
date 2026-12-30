# X

<!-- header:start -->
<!-- header:meta {"title":"X","tagline_1":"X in OpenCode.","tagline_2":"Search, posts, timelines, trends and Articles.","strip":"plugin-contract \u00b7 MCP \u00b7 OpenMono docs","licence":"MIT","lang":"TypeScript","has_release":true} -->

<div align="center">

[![ci](https://github.com/we-the-rebel-alliance/x-plugin/actions/workflows/ci.yml/badge.svg?branch=master)](https://github.com/we-the-rebel-alliance/x-plugin/actions/workflows/ci.yml)
[![docs](https://img.shields.io/badge/docs-mkdocs%20material-blue.svg)](https://we-the-rebel-alliance.github.io/x-plugin/)
[![release](https://img.shields.io/github/v/release/we-the-rebel-alliance/x-plugin?include_prereleases&label=release&logo=github)](https://github.com/we-the-rebel-alliance/x-plugin/releases)
[![licence](https://img.shields.io/badge/licence-MIT-yellow.svg)](LICENSE)
[![runtime](https://img.shields.io/badge/runtime-TypeScript-orange.svg)](#development)

</div>

```text
__  __
\ \/ /
 \  /
 /  \
/_/\_\

   X in OpenCode.
   Search, posts, timelines, trends and Articles.
```

<div align="center">

**X in OpenCode. Search, posts, timelines, trends and Articles.**
plugin-contract · MCP · OpenMono docs

[Docs](https://we-the-rebel-alliance.github.io/x-plugin/) · [Quickstart](#30-second-start) · [Contract](docs/reference/contract.md) · [Development](#development) · [Security](https://github.com/we-the-rebel-alliance/x-plugin/security/policy)

</div>

<!-- header:end -->

X for OpenCode, on [plugin-contract](https://github.com/we-the-rebel-alliance/plugin-contract). X's hosted MCP server
holds each account's OAuth credential and owns its 101 tools, and this plugin passes those tools through per account
alias. It adds reads and actions of its own: `events_list` lists mentions, bookmarks or the home timeline as contract
events with a cursor, `dms_inbox` lists chat conversations as an inbox snapshot, `trends_list` lists trends for a WOEID
as a `list` snapshot, `lists_list` lists the account's owned lists as a `list` snapshot, `probe` names the account
signed in to an alias, `status` reports the plugin and every alias, `accounts_list` lists connected aliases with their
user identity, `plan_revoke` / `revoke` revoke one alias's sign-in state, and thirteen `plan_*` / `commit_*` pairs
preview and commit a post (create, reply, quote or edit), a chat message, a bookmark, a conversation's read, unread,
archive or unarchive state, and an Article draft. It is for a person who reads and writes X through an agent, and for a
team that keeps a work account and a personal one apart.

Each alias signs in to X's hosted MCP server with the person's own X developer app, so one alias's token never reads
another alias's posts. Every X call is metered to that app's developer account, and each page reports measured cost units
without inventing a per-call dollar rate (documented rates are recorded in `fixtures/pricing.json`, retrieved
`2026-12-27`). Permissions follow plugin-contract v0.8.3: `access` defaults to `all`, where every non-denied method runs
allow-by-default and user OpenCode rules decide prompts; `ask-changes` asks a fresh confirmation question before
mutating methods; `read-only` denies them; `effect: "deny"` and user rules always apply. On stock OpenCode, `status`,
`accounts_list`, `probe`, `events_list`, `dms_inbox`, `trends_list`, `lists_list`, the thirteen `plan_*` previews,
`plan_revoke`, `revoke` and every `commit_*` action work through generated rules and the plugin-local journal. Each
charged action preview carries the contract's unknown-price shape `{ kind: "unknown", unit: "calls" | "posts", limit,
note }` and never a zero-dollar placeholder. The nine vendor tools that belong to a declared action are routed to those
actions, and a commit's fresh inner call asks once in total; raw write, send, delete, export and admin tools keep their
stricter classes for the guard.

## What it does

- **Reads three feeds.** `events_list` lists mentions, bookmarks or the home timeline, oldest first, with a cursor bound
  to the feed and the account.
- **Reads the inbox and snapshots.** `dms_inbox` lists the account's chat conversations as the contract's `inbox`
  snapshot, with each conversation's last change and unread state. `trends_list` lists trends for a numeric WOEID as a
  `list` snapshot (worldwide WOEID 1 by default), and `lists_list` lists the account's owned lists as a `list` snapshot.
- **Previews every change.** Thirteen actions pair an unbilled `plan_*` method that writes and reads nothing with a
  `commit_*` method that takes only the single-use `planId` the preview answered, so a person confirms the exact change
  first; previews carry a structured host USD bound when a host supplies reviewed pricing, or the contract's
  unknown-price cost with its vendor unit, limit and note on stock OpenCode.
- **Names the account.** `probe` reads which X account is signed in to an alias with one metered user read, and `status`
  reports every alias without any X read.
- **Passes X's tools through.** The 101 tools of X's hosted MCP server are enumerated with their own classes. Permissions
  are allow-by-default under `access: all`; `ask-changes` asks before mutating methods, `read-only` denies them, and
  user OpenCode rules and `effect: "deny"` always apply. The nine vendor tools that belong to a declared action are
  routed to those actions, and a commit's fresh inner call asks once in total through its fresh inner call id.
- **Keeps accounts apart.** Each alias is its own MCP server, `x` or `x-<alias>`, with its own OAuth sign-in and its own
  permission rules.
- **Bounds a page's spending.** One call makes at most `maxCalls` X reads, the account lookup included, and the
  configured `maxCalls` limit still refuses over-bound measured usage; the page reports the measured counts it
  returned in `cost.units`. With a host cost authority the call also requires a finite USD microdollar bound within
  the current ceiling; a refusal after a metered read names the actual units and the unknown USD price and never
  retries automatically. Five sources are `private: true`: mentions and the timeline are mixed with the account's own
  or protected posts, and bookmarks, direct messages and owned lists are private. `x.trends` is public topic data, and a
  new post is public.
- **Treats every post as data.** X content is `trust: "untrusted"`, and a post that holds a secret is refused before it
  reaches a consumer.

## Contract

- **For:** reading X through an OpenCode agent, with one X account per alias and a work account kept apart from a
  personal one.
- **Not for:** a general-purpose X client, a credential store, X's own tools or their billing, or the plugin standard
  itself. `plugin-contract` holds the standard and its registration; X's hosted MCP server at
  `https://api.x.com/mcp` owns the 101 tools, and OpenCode holds each alias's OAuth token.
- **Publishes:** `v0.0.11`, a release for OpenCode 2.6.7, with contract capabilities wire version 2. The release
  names `we-the-rebel-alliance-x-plugin-0.0.11.tgz`, `conformance.json` as the `plugin-kit` conformance report for
  plugin-contract `v0.8.3`, and `SHA256SUMS` with the SHA-256 digest of each.
- **Consumes:** `@we-the-rebel-alliance/plugin-contract` `v0.8.3`, pinned by tag in `package.json` and bundled
  into `dist/index.js`; OpenCode's plugin API from the host; and X's hosted MCP server at `https://api.x.com/mcp`,
  whose 101 tools it passes through.
- **Run by:** the OpenCode hosts that install it: the host in an app profile and a person's own OpenCode. `deploy` does
  not run it.

### Connection display

Hosts can load `./package.json` and `./presentation.v1.json` from the installed package without starting the plugin.
Use `./icon.svg`, `./icon-128.png` or `./icon-256.png` for the plugin. Supply your own product name, logo and theme through
[the presentation API](https://github.com/we-the-rebel-alliance/plugin-contract/blob/v0.8.3/docs/reference/presentation.md).
The host chooses an available account method and verifies the selected account after approval.
Show only the scopes the current connection requests, then the scopes the provider actually grants.

## Highlights

- **X's tools, passed through.** The plugin neither wraps nor proxies a vendor tool: OpenCode runs it on the alias's
  server, and the plugin classifies it for access. Permissions are allow-by-default under `all`; `ask-changes` asks
  before mutating methods and raw mutations, `read-only` denies them, and user OpenCode rules and `effect: "deny"` always
  apply. The nine vendor tools that belong to a declared action are routed to those actions. A commit's own fresh inner
  call id is allowed once and released, so the commit asks once in total under `ask-changes`. The plugin's own billed
  reads and commits run on stock OpenCode through generated rules and the plugin-local journal.
- **Three feeds, one method.** `events_list` reads `mentions`, `bookmarks` or `timeline`, chosen by `source`, and every
  page carries the signed-in owner, its cursor and its measured cost units without a dollar claim. A cursor is bound to
  the plugin, the feed and the account, so one from another feed or account is `CURSOR_INVALID`.
- **One alias, one server.** Each account is an MCP server, `x` or `x-<alias>`, so OpenCode keeps each OAuth session and
  each tool rule apart.
- **Three access levels.** `all`, `ask-changes` and `read-only`, generated into every agent as OpenCode permission rules.
  `all` is allow-by-default for every non-denied method, `ask-changes` asks before mutating methods, and `read-only`
  denies them; explicit user rules and `effect: "deny"` always apply.
- **No credential in the plugin.** OpenCode holds each server's OAuth, and the plugin stores no token and prints no
  provider body.
- **Metered reads, counted.** A page, probe, snapshot and `accounts_list` report the measured units X returned (posts,
  authors, users, conversations, trends and lists); all six sources declare `cost: { class: "metered" }` with no price
  units, the plugin leaves `usd` and `usd_micros` out because effective per-call USD depends on app type and 24-hour UTC
  deduplication (see `fixtures/pricing.json`, retrieved `2026-12-27`), and no count is converted to dollars. The
  skills state only evidenced costs or disclose the unknown price and bound.
- **Its own actions, over X's own tools.** Thirteen preview-then-commit pairs write through the vendor's own tools, so
  the session's rules still apply to each inner call. Previews are unbilled and work on stock OpenCode; commits work
  through generated permission rules and the plugin-local journal. When a host supplies reviewed pricing, a commit
  revalidates the plan's finite USD bound and price provenance against the current ceiling at preflight and dispatch; on
  stock OpenCode the plan's unknown-price cost is accepted and measured usage is checked against the planned unit
  limit when the provider reports it, and a commit without reported usage still succeeds. Contradictory or over-bound
  usage stays uncertain, keeps its reservation and never retries automatically. The manifest declares each action's combined effects, explicit `reversible: false` with no unproven
  inverse claim, and titles every nested form field. A commit nudges `rpc.x.changed` for each source it changed.
- **A beta host target.** OpenCode is the host; the manifest records the beta target release and keeps `tested` empty
  until a real binary passes. An untested release still starts and reports its untested status.

## 30-second start

Stock OpenCode, an X developer app with an OAuth 2.0 client id, and the callback URL
`http://127.0.0.1:8766/callback` in the app's User authentication settings.

```sh
# Name the app's client id in the plugin's options first; installation has the JSON block.
opencode plugin add github:we-the-rebel-alliance/x-plugin#v0.0.11
opencode mcp auth x
opencode
```

Open `/mcps`, choose `x` (or `x-<alias>`) and sign in if the CLI sign-in is not used, then ask the agent for
`tools.x.status`: it names every alias, its state and one next step. In an app that has no `/mcps`, open its list of MCP
servers in the settings and sign in there. [Installation](docs/getting-started/installation.md) has the options block,
and [Quick start](docs/getting-started/quickstart.md) explains billed reads and the preview-then-commit action flow.

## Documentation

The site is at **https://we-the-rebel-alliance.github.io/x-plugin/**.

| Section | Pages |
|---|---|
| Getting started | [Installation](docs/getting-started/installation.md), [Quick start](docs/getting-started/quickstart.md) |
| Guides | [Accounts](docs/accounts.md), [Automations](docs/automations.md), [Troubleshooting](docs/guides/troubleshooting.md) |
| Reference | [Contract](docs/reference/contract.md), [Capabilities](docs/capabilities.md), [Configuration](docs/configuration.md), [Security](docs/reference/security.md) |
| Development | [Architecture](docs/development/architecture.md), [Testing](docs/development/testing.md), [CI](docs/development/ci.md), [Release](docs/development/release.md) |

The two skills are [x](skills/x/SKILL.md) and [x-write](skills/x-write/SKILL.md).

## Development

Node 24 and Python 3 for the docs site.

```sh
npm ci --ignore-scripts
npm run check
npm run check:brand

python3 -m venv .cache/docs-venv
.cache/docs-venv/bin/pip install -r docs/requirements.txt
.cache/docs-venv/bin/mkdocs build --strict
```

`npm run check` lints, typechecks, runs the brand guard, bundles `dist/index.js`, runs the unit,
conformance-recording, host and pack tests, then runs `npx plugin-kit check` and `npx plugin-kit docs --check`. CI
rebuilds `dist/` and fails when the committed bundle is stale. [CONTRIBUTING.md](CONTRIBUTING.md) has the layout and
the pull request rules, and [AGENTS.md](AGENTS.md) is the working guide.

## Release

A release is a tag, not an npm package. The Release workflow runs on a `v*` tag, checks that the tag names
`package.json`'s version, runs the gate, then publishes a GitHub Release with the packed tarball, the conformance report
and bare-filename `SHA256SUMS`. A second job downloads the published files and runs `sha256sum -c SHA256SUMS` over them.
The owner pushes the tag; an agent never does.

Install `github:we-the-rebel-alliance/x-plugin#v0.0.11`. [Release](docs/development/release.md) has the steps.

## Licence

MIT. See [LICENSE](LICENSE).

## Capabilities

<!-- generated:capabilities -->
### Methods

| Method | Class | Accounts | Operations |
|---|---|---|---|
| `status` | read | none | none |
| `accounts_list` | read | none | `get_users_me` |
| `probe` | read | optional | `get_users_me` |
| `events_list` | read | optional | `get_users_me`, `get_users_mentions`, `get_users_timeline`, `get_users_bookmarks` |
| `plan_revoke` | read | optional | none |
| `revoke` | write | optional | none |
| `dms_inbox` | read | optional | `get_chat_conversations` |
| `plan_post_create` | read | optional | none |
| `commit_post_create` | send | none | `create_posts` |
| `plan_chat_send` | read | optional | none |
| `commit_chat_send` | send | none | `send_chat_message` |
| `plan_bookmark_add` | read | optional | none |
| `commit_bookmark_add` | write | none | `get_users_me`, `create_users_bookmark` |
| `plan_bookmark_remove` | read | optional | none |
| `commit_bookmark_remove` | delete | none | `get_users_me`, `delete_users_bookmark` |
| `plan_chat_read` | read | optional | none |
| `commit_chat_read` | send | none | `mark_chat_conversation_read` |
| `plan_chat_archive` | read | optional | none |
| `commit_chat_archive` | write | none | `archive_chat_conversation` |
| `plan_article_draft` | read | optional | none |
| `commit_article_draft` | write | none | `article_create_draft` |
| `trends_list` | read | optional | `get_trends_by_woeid` |
| `lists_list` | read | optional | `get_users_me`, `get_users_owned_lists` |
| `plan_post_reply` | read | optional | none |
| `commit_post_reply` | send | none | `create_posts` |
| `plan_post_quote` | read | optional | none |
| `commit_post_quote` | send | none | `create_posts` |
| `plan_post_edit` | read | optional | none |
| `commit_post_edit` | send | none | `create_posts` |
| `plan_chat_unread` | read | optional | none |
| `commit_chat_unread` | write | none | `mark_chat_conversation_unread` |
| `plan_chat_unarchive` | read | optional | none |
| `commit_chat_unarchive` | write | none | `unarchive_chat_conversation` |
| `mcp:get_broadcast` | read | optional | `get_broadcast` |
| `mcp:get_broadcast_chat` | read | optional | `get_broadcast_chat` |
| `mcp:get_chat_conversation` | read | optional | `get_chat_conversation` |
| `mcp:get_chat_conversation_events` | read | optional | `get_chat_conversation_events` |
| `mcp:get_chat_conversations` | read | optional | `get_chat_conversations` |
| `mcp:get_chat_message_requests` | read | optional | `get_chat_message_requests` |
| `mcp:get_chat_moderators` | read | optional | `get_chat_moderators` |
| `mcp:get_communities_by_id` | read | optional | `get_communities_by_id` |
| `mcp:get_lists_by_id` | read | optional | `get_lists_by_id` |
| `mcp:get_lists_followers` | read | optional | `get_lists_followers` |
| `mcp:get_lists_members` | read | optional | `get_lists_members` |
| `mcp:get_lists_posts` | read | optional | `get_lists_posts` |
| `mcp:get_news` | read | optional | `get_news` |
| `mcp:get_posts_by_id` | read | optional | `get_posts_by_id` |
| `mcp:get_posts_by_ids` | read | optional | `get_posts_by_ids` |
| `mcp:get_posts_counts_recent` | read | optional | `get_posts_counts_recent` |
| `mcp:get_posts_liking_users` | read | optional | `get_posts_liking_users` |
| `mcp:get_posts_quoted_posts` | read | optional | `get_posts_quoted_posts` |
| `mcp:get_posts_reposted_by` | read | optional | `get_posts_reposted_by` |
| `mcp:get_scheduled_broadcast` | read | optional | `get_scheduled_broadcast` |
| `mcp:get_scheduled_call` | read | optional | `get_scheduled_call` |
| `mcp:get_source` | read | optional | `get_source` |
| `mcp:get_spaces_by_creator_ids` | read | optional | `get_spaces_by_creator_ids` |
| `mcp:get_spaces_by_id` | read | optional | `get_spaces_by_id` |
| `mcp:get_spaces_by_ids` | read | optional | `get_spaces_by_ids` |
| `mcp:get_spaces_posts` | read | optional | `get_spaces_posts` |
| `mcp:get_trends_by_woeid` | read | optional | `get_trends_by_woeid` |
| `mcp:get_usage_credits` | read | optional | `get_usage_credits` |
| `mcp:get_users_blocking` | read | optional | `get_users_blocking` |
| `mcp:get_users_bookmark_folders` | read | optional | `get_users_bookmark_folders` |
| `mcp:get_users_bookmarks` | read | optional | `get_users_bookmarks` |
| `mcp:get_users_bookmarks_by_folder_id` | read | optional | `get_users_bookmarks_by_folder_id` |
| `mcp:get_users_by_id` | read | optional | `get_users_by_id` |
| `mcp:get_users_by_username` | read | optional | `get_users_by_username` |
| `mcp:get_users_by_usernames` | read | optional | `get_users_by_usernames` |
| `mcp:get_users_followed_lists` | read | optional | `get_users_followed_lists` |
| `mcp:get_users_liked_posts` | read | optional | `get_users_liked_posts` |
| `mcp:get_users_list_memberships` | read | optional | `get_users_list_memberships` |
| `mcp:get_users_me` | read | optional | `get_users_me` |
| `mcp:get_users_me_followers` | read | optional | `get_users_me_followers` |
| `mcp:get_users_me_following` | read | optional | `get_users_me_following` |
| `mcp:get_users_mentions` | read | optional | `get_users_mentions` |
| `mcp:get_users_owned_lists` | read | optional | `get_users_owned_lists` |
| `mcp:get_users_pinned_lists` | read | optional | `get_users_pinned_lists` |
| `mcp:get_users_posts` | read | optional | `get_users_posts` |
| `mcp:get_users_public_key` | read | optional | `get_users_public_key` |
| `mcp:get_users_public_keys` | read | optional | `get_users_public_keys` |
| `mcp:get_users_timeline` | read | optional | `get_users_timeline` |
| `mcp:list_broadcasts` | read | optional | `list_broadcasts` |
| `mcp:list_scheduled_broadcasts` | read | optional | `list_scheduled_broadcasts` |
| `mcp:list_scheduled_calls` | read | optional | `list_scheduled_calls` |
| `mcp:list_sources` | read | optional | `list_sources` |
| `mcp:search_communities` | read | optional | `search_communities` |
| `mcp:search_news` | read | optional | `search_news` |
| `mcp:search_posts_all` | read | optional | `search_posts_all` |
| `mcp:search_spaces` | read | optional | `search_spaces` |
| `mcp:search_users` | read | optional | `search_users` |
| `mcp:accept_chat_message_request` | write | optional | `accept_chat_message_request` |
| `mcp:archive_chat_conversation` | write | optional | `archive_chat_conversation` |
| `mcp:article_create_draft` | write | optional | `article_create_draft` |
| `mcp:chat_media_upload_append` | write | optional | `chat_media_upload_append` |
| `mcp:chat_media_upload_finalize` | write | optional | `chat_media_upload_finalize` |
| `mcp:chat_media_upload_initialize` | write | optional | `chat_media_upload_initialize` |
| `mcp:create_lists` | write | optional | `create_lists` |
| `mcp:create_source` | write | optional | `create_source` |
| `mcp:create_users_bookmark` | write | optional | `create_users_bookmark` |
| `mcp:create_users_bookmark_folder` | write | optional | `create_users_bookmark_folder` |
| `mcp:follow_list` | write | optional | `follow_list` |
| `mcp:get_chat_message_request` | write | optional | `get_chat_message_request` |
| `mcp:mark_chat_conversation_unread` | write | optional | `mark_chat_conversation_unread` |
| `mcp:media_upload` | write | optional | `media_upload` |
| `mcp:pin_list` | write | optional | `pin_list` |
| `mcp:unarchive_chat_conversation` | write | optional | `unarchive_chat_conversation` |
| `mcp:unfollow_list` | write | optional | `unfollow_list` |
| `mcp:unpin_list` | write | optional | `unpin_list` |
| `mcp:update_lists` | write | optional | `update_lists` |
| `mcp:update_source` | write | optional | `update_source` |
| `mcp:cancel_scheduled_call` | send | optional | `cancel_scheduled_call` |
| `mcp:create_posts` | send | optional | `create_posts` |
| `mcp:create_scheduled_broadcast` | send | optional | `create_scheduled_broadcast` |
| `mcp:go_live_scheduled_broadcast` | send | optional | `go_live_scheduled_broadcast` |
| `mcp:mark_chat_conversation_read` | send | optional | `mark_chat_conversation_read` |
| `mcp:respond_to_scheduled_call` | send | optional | `respond_to_scheduled_call` |
| `mcp:schedule_call` | send | optional | `schedule_call` |
| `mcp:send_chat_message` | send | optional | `send_chat_message` |
| `mcp:send_chat_typing_indicator` | send | optional | `send_chat_typing_indicator` |
| `mcp:update_scheduled_broadcast` | send | optional | `update_scheduled_broadcast` |
| `mcp:update_scheduled_call` | send | optional | `update_scheduled_call` |
| `mcp:delete_scheduled_broadcast` | delete | optional | `delete_scheduled_broadcast` |
| `mcp:delete_source` | delete | optional | `delete_source` |
| `mcp:delete_users_bookmark` | delete | optional | `delete_users_bookmark` |
| `mcp:remove_chat_moderator` | delete | optional | `remove_chat_moderator` |
| `mcp:remove_lists_member_by_user_id` | delete | optional | `remove_lists_member_by_user_id` |
| `mcp:chat_media_download` | export | optional | `chat_media_download` |
| `mcp:add_chat_moderator` | admin | optional | `add_chat_moderator` |
| `mcp:add_conversation_keys` | admin | optional | `add_conversation_keys` |
| `mcp:add_lists_member` | admin | optional | `add_lists_member` |
| `mcp:mute_broadcast_chat_user` | admin | optional | `mute_broadcast_chat_user` |
| `mcp:unmute_broadcast_chat_user` | admin | optional | `unmute_broadcast_chat_user` |
| `mcp:users_id_block` | admin | optional | `users_id_block` |
| `mcp:users_id_unblock` | admin | optional | `users_id_unblock` |

### Sources

| Source | Kind | Reads or output | Method | Category | Private | Operations | Cost |
|---|---|---|---|---|---|---|---|
| `x.mentions` | events | `message` | `events_list` | social | true | `get_users_me`, `get_users_mentions` | metered |
| `x.bookmarks` | events | `bookmark` | `events_list` | social | true | `get_users_me`, `get_users_bookmarks` | metered |
| `x.timeline` | events | `message` | `events_list` | social | true | `get_users_me`, `get_users_timeline` | metered |
| `x.dms` | snapshot | `inbox` | `dms_inbox` | chat | true | `get_chat_conversations` | metered |
| `x.trends` | snapshot | `list` | `trends_list` | social | false | `get_trends_by_woeid` | metered |
| `x.lists` | snapshot | `list` | `lists_list` | social | true | `get_users_me`, `get_users_owned_lists` | metered |

### Actions

| Action | Effects | Preview | Commit |
|---|---|---|---|
| `x.revoke` | local | `plan_revoke` | `revoke` |
| `x.post-create` | notify, spend, irreversible | `plan_post_create` | `commit_post_create` |
| `x.chat-send` | notify, spend, irreversible | `plan_chat_send` | `commit_chat_send` |
| `x.bookmark-add` | spend | `plan_bookmark_add` | `commit_bookmark_add` |
| `x.bookmark-remove` | spend | `plan_bookmark_remove` | `commit_bookmark_remove` |
| `x.chat-read` | spend | `plan_chat_read` | `commit_chat_read` |
| `x.chat-archive` | spend | `plan_chat_archive` | `commit_chat_archive` |
| `x.article-draft` | spend | `plan_article_draft` | `commit_article_draft` |
| `x.post-reply` | notify, spend, irreversible | `plan_post_reply` | `commit_post_reply` |
| `x.post-quote` | notify, spend, irreversible | `plan_post_quote` | `commit_post_quote` |
| `x.post-edit` | notify, spend, irreversible | `plan_post_edit` | `commit_post_edit` |
| `x.chat-unread` | spend | `plan_chat_unread` | `commit_chat_unread` |
| `x.chat-unarchive` | spend | `plan_chat_unarchive` | `commit_chat_unarchive` |

### Bus events

`rpc.x.changed`
<!-- /generated:capabilities -->

## Errors

<!-- generated:errors -->
| Code | Meaning |
|---|---|
| `NEEDS_SIGN_IN` | the account is not signed in |
| `SCOPE_MISSING` | the call needs a scope the person has not confirmed |
| `ACCOUNT_REQUIRED` | the plugin serves several accounts and the call names none |
| `ACCOUNT_UNKNOWN` | the call names an alias the plugin does not serve |
| `ACCOUNT_MISMATCH` | the item belongs to another account |
| `CURSOR_INVALID` | the cursor is malformed, or belongs to another source, account or scope |
| `CURSOR_EXPIRED` | the provider no longer keeps the history the cursor names |
| `RATE_LIMITED` | the provider asked the plugin to slow down |
| `BUDGET_EXCEEDED` | the read would cost more than the person allows |
| `SOURCE_DISABLED` | the person turned this source or action off |
| `TOO_LARGE` | the answer is larger than the source's maxBytes |
| `INPUT_INVALID` | the input does not match the method's schema |
| `SOURCE_UNKNOWN` | the plugin declares no such source |
| `NOT_FOUND` | the requested item does not exist |
| `SCHEMA_VIOLATION` | an answer does not keep the contract's shape |
| `PERMISSION_DENIED` | the person's grant does not cover the call, or the person declined the change |
| `PLAN_INVALID` | the plan is missing, or belongs to another method |
| `PLAN_USED` | the plan is already in flight or failed after starting |
| `GRANT_INVALID` | the action grant did not verify, or was already spent |
| `HOST_UNTESTED` | OpenCode is outside the plugin's tested range |
| `OPTIONS_INVALID` | the plugin's options do not match their schema |
| `UNAVAILABLE` | the provider could not be reached |
<!-- /generated:errors -->
