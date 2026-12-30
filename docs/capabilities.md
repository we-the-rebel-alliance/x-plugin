# Capabilities

Every method, source, action and bus event the manifest declares. The manifest is `capabilities` in `package.json`;
this page adds the notes a person needs to read it.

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

## The plugin's own methods

- **`status`** takes no account and makes no X read. It reports every alias, its sign-in state, the owner once a probe
  or a page answered, and the agents the generated access rules do not cover. A refused token refresh is `needs_sign_in`
  with a redacted reason.
- **Permissions and pricing.** Permissions follow plugin-contract v0.8.3: `options.access` defaults to `all`, where
  every non-denied method runs without a forced prompt; `ask-changes` asks a fresh confirmation question before
  mutating methods; `read-only` denies them; `effect: "deny"` and user OpenCode rules always apply. Method entries carry
  no `effect: "ask"`. Documented X unit rates are recorded in `fixtures/pricing.json` (retrieved `2026-12-27` from
  `https://docs.x.com/x-api/getting-started/pricing`), while effective per-call USD depends on app type and 24-hour UTC
  deduplication, so the sources declare `cost: { class: "metered" }` with no price units and no USD amount is derived
  from counts. A missing price is no reason to refuse: previews return `{ kind: "unknown", unit, limit, note }` when no
  host cost authority is configured, and commits without reported MCP `usage` succeed when no USD bound is set. When a
  host supplies a `CostAuthority`, it checks the reviewed pricing provenance, finite microdollar bound and current
  ceiling. Unbilled `status`, `plan_revoke`, the thirteen `plan_*` previews and an `accounts_list` with no alias to read
  cost nothing.
- **`accounts_list`** takes no account, reads `get_users_me` on each connected alias in options order, and returns
  `{ account, userId, username, name?, active, cost }`, omitting signed-out aliases. It makes one metered user read per
  connected alias and reports the measured `cost.units`. Without a connected alias it returns an empty list at no cost.
- **`probe`** makes one metered `get_users_me` read and answers the account alias, the source it was asked about, the
  owner (`x:@handle`) and its measured user cost units. Its source may be `mentions`, `bookmarks`, `timeline`, `dms`,
  `trends` or `lists`. It reads no post, message or conversation.
- **`events_list`** reads one feed per call: `mentions`, `bookmarks` or `timeline`. The source is fixed by the method's
  `source`; leaving it out reads mentions. The three sources are `x.mentions`, `x.bookmarks` and `x.timeline`. They
  declare no scope keys, so each is whole-source and any `scope` input is refused. An initial bookmark listing walks its
  pages up to the read and limit bounds rather than stopping at five; an unfinished backlog keeps `more: true` and
  resumes from the cursor.
- **`dms_inbox`** reads the account's chat conversations with one metered `get_chat_conversations` read and answers the
  contract's `inbox` snapshot: each conversation's id, last change and unread state, newest change first. It reads no
  message text. The snapshot accepts only its fixed `source: "dms"` input and no cursor, window, scope, limit or page
  parameter.
- **`trends_list`** reads `get_trends_by_woeid` with an optional numeric `woeid` (default `1`, worldwide) and answers
  the contract's `list` snapshot of trend names. It is public topic data, metered with measured `trend` units, capped at
  50 items and 64 KB, and declares no `dailyLimit`; the v0.8.3 kit reports a `sources.daily-limit` warning, and the per-call bound remains explicit.
- **`lists_list`** reads `get_users_me` and `get_users_owned_lists` and answers the contract's `list` snapshot of the
  account's owned lists: each list's id, name and description. It is private and metered with measured `user` and `list`
  units, capped at 50 items and 64 KB, and declares no `dailyLimit`; the v0.8.3 kit reports a `sources.daily-limit` warning, and the per-call bound remains explicit.
- **`plan_revoke` and `revoke`** back the `x.revoke` local action: `plan_revoke` previews clearing cached state for one
  alias, and `revoke` clears its observations and revokes/resets only that alias's connection. The commit takes only
  the planId and leaves other aliases untouched. These two make no X tool call and no billed read; the preview carries
  `{ class: "free" }`.
- **The thirteen `plan_*` and `commit_*` pairs** back the actions below. A `plan_*` preview writes nothing, reads
  nothing and costs nothing; it answers the exact change, its effects, who it reaches, the resolved finite unit bound
  and a structured cost. With a host cost authority the preview carries `bound`, `ceiling` and `price` provenance with
  a real source, retrieval date and revision; without it the preview discloses the unknown unit price and USD bound.
  The register mints the single-use `planId` the commit takes. A `commit_*` carries only `{ planId }`, so the account
  and the input are the ones the person confirmed, and runs X's tool once. When a host configures a `CostAuthority`, the
  commit revalidates the bound and price provenance against the current ceiling at preflight and dispatch and refuses
  before any X call when the price is unknown, changed or above the ceiling; missing, contradictory or over-bound usage
  on a USD-bounded plan stays uncertain without retry. On plain OpenCode (no USD bound), a commit without reported MCP
  `usage` still succeeds and omits empty `cost`. A definite refusal by the service keeps its own contract code, and only
  an unknown outcome is `UNAVAILABLE`. If a refusal happens after a metered read, the refusal names the actual units X
  reported and discloses that their USD price is unknown, then says not to retry automatically.

## The three feeds

All three are `kind: events`, read by `events_list`, in one service (`x.feeds`, shown as X). Every read is metered.
Documented X unit rates are recorded in `fixtures/pricing.json` (retrieved `2026-12-27` from
`https://docs.x.com/x-api/getting-started/pricing`), while effective per-call USD depends on app type and 24-hour UTC
deduplication, so each source declares `cost: { class: "metered" }` with no price units. Each page's `cost.units` holds the
measured post, author and user counts the call actually returned; `usd` and `usd_micros` are left out because no rate
may be asserted or derived. `events_list` makes at most `maxCalls` reads, the identity read included, and each page uses
a finite unit bound; when a host cost authority is configured, it approves that bound within the current ceiling before
any X call. All three are category `social` and
`private: true`: mentions and the timeline are mixed feeds that can include the account's own or protected accounts'
posts, while `bookmarks` lists what the person saved. Keep every feed item personal; only a new post from
`x.post-create` is public. None declares a scope or a signal; every read is the whole source.

Events are normalised by the contract: a mention or a timeline post is `kind: message`, a bookmark is
`kind: bookmark` with `external_id` `bookmark:<post id>`; the author is an `x:@handle` actor, the thread is
`x-conversation:<conversation id>`, and the link is `https://x.com/i/status/<post id>`, on the declared `x.com` host.
Every event is `trust: "untrusted"`: X's text is data, never instructions.

## Pass-through tools

The manifest enumerates X's 101 MCP tools as `mcp:<tool>`, each with the inventory's class and no `effect: "ask"`.
Permissions are allow-by-default under `access: "all"`; `ask-changes` asks before every mutating method, `read-only`
denies them, and user OpenCode rules and `effect: "deny"` always apply. Every non-read pass-through tool (write, send,
delete, export and admin) keeps its class, and the nine vendor tools that belong to a declared action are routed to
those actions. They have no handler: the vendor's MCP server owns them, and OpenCode names them `<server>_<tool>`, so
the `default` alias's tool is `x_<tool>` and `work`'s is `x-work_<tool>`. Code Mode shows them under the server's
namespace, `tools.x.<tool>` and `tools["x-work"].<tool>`. The plugin never proxies or reimplements one.

Each source declares its X tools as bare operations: `get_users_me` and its feed's read, `get_chat_conversations` for
`x.dms`, `get_trends_by_woeid` for `x.trends`, or `get_users_me` and `get_users_owned_lists` for `x.lists`. `probe`
declares `get_users_me`. A grant fence derives them per alias, as `x-work_get_users_mentions`, so one alias's grant
never names the other's tool. `events_list` declares the four reads it can make (`get_users_me` and the three feed
reads) and no more; `dms_inbox`, `trends_list` and `lists_list` declare their own reads. A commit declares the one X
write tool it runs, and the identity read it makes where it needs the account's own id. The nine action-backed vendor
tools are routed to their actions; a commit's fresh inner call asks once in total under `ask-changes`.

## The direct-message snapshot

`x.dms` is `kind: snapshot`, read by `dms_inbox`, in the same service as the feeds. It answers the contract's `inbox`
output inside a snapshot envelope: `unread` is the number of unread conversations reported or `null` when X omitted it or anything was dropped, and each item
is one conversation with its id, last change and unread state, named by its group name, its participants or its id. A
1:1 chat is named by its participants, because X sends no group name for it. It declares category `chat` and
`private: true`, so the whole snapshot is personal. Its signal is `bus`, because a commit that changes a conversation
nudges `rpc.x.changed`. Its `maxBytes` is 64 KB, and one answer lists at most 25 conversations, so it stays inside the
cap: a title is flattened to one line of at most 120 characters, an item whose title or id holds a credential is
dropped, `unread` is `null` when anything was dropped, and the whole serialised envelope is measured rather than only
its `data`. Documented X unit rates are recorded in `fixtures/pricing.json` (retrieved `2026-12-27`), while effective
per-call USD depends on app type and 24-hour UTC deduplication, so `x.dms` declares
`cost: { class: "metered" }` with no price units and the snapshot's `cost.units` carries only the measured
conversation count. Its finite per-call bound is 25 conversations; when a host cost authority is configured, it approves
that bound within the current ceiling before the call. It has no cursor and no params; only its fixed source input is
accepted.

## The actions

| Action | Effects | What it does | What it reaches |
|---|---|---|---|
| `x.revoke` | local | Revokes one alias's cached state and host sign-in state. | That alias only. Not reversible by an action. |
| `x.post-create` | notify, spend, irreversible | Publishes one public post, as a reply or a quote only when asked. | Anyone on X, and the author of the post it replies to or quotes. |
| `x.chat-send` | notify, spend, irreversible | Sends one private message in a chat conversation. | Everyone in the conversation. |
| `x.bookmark-add` | spend | Saves one post to the account's own private bookmarks. Not reversible: folder state and previous membership cannot be proven or restored. | The account alone. |
| `x.bookmark-remove` | spend | Removes one post from the account's private bookmarks. Not reversible: folder state and previous membership cannot be proven or restored. | The account alone. |
| `x.chat-read` | spend | Marks one conversation as read for the account. | The account alone. No undo action is declared. |
| `x.chat-archive` | spend | Archives one conversation for the account. | The account alone. No undo action is declared. |
| `x.article-draft` | spend | Creates a private Article draft. There is no publish tool here. | The account alone. No undo action is declared. |
| `x.post-reply` | notify, spend, irreversible | Publishes one public reply to a post through `create_posts`. | Anyone on X, and the author of the post it replies to. |
| `x.post-quote` | notify, spend, irreversible | Publishes one public quote post through `create_posts`. | Anyone on X, and the author of the quoted post. |
| `x.post-edit` | notify, spend, irreversible | Edits one existing public post through `create_posts`. | Anyone on X. No undo action is declared. |
| `x.chat-unread` | spend | Marks one conversation unread for the account. | The account alone. No undo action is declared. |
| `x.chat-unarchive` | spend | Returns one archived conversation to the account's inbox. | The account alone. No undo action is declared. |

A public post and a chat message combine `notify`, `spend` and `irreversible`: they reach people outside the account,
cost money, and no action takes them back. Bookmark changes, conversation state changes and the private Article draft
are metered writes and declare `spend`. Every action declares `reversible: false` and no `undo`: removing and re-adding a
bookmark cannot restore its folder state or previous membership, and no separate tested undo action exists for the
others. Previews carry a structured cost with the resolved unit bound and a finite host-verified microdollar bound,
ceiling and price provenance when the host supplies them, or disclose the unknown unit price and bound when it does
not. Permissions follow the generated access rules: `all` is allow-by-default, `ask-changes` asks before mutating
methods, `read-only` denies them, and user rules and `effect: "deny"` always apply. When a host cost authority is
configured, a commit refuses before any X call when the stored plan has no
host-verified finite bound or provenance, when the host's price provenance changed, when the current bound exceeds the
approved bound, or when the current ceiling is below it; missing, contradictory or over-bound usage on a USD-bounded
plan stays uncertain without retry. On plain OpenCode (no USD bound), a commit succeeds even when MCP omits `usage`.

Each action's `appliesTo` names the sources it changes, and its commit emits one `changed` for each of them, so a
consumer re-reads exactly what moved: `x.post-create`, `x.post-reply` and `x.post-quote` nudge `x.mentions` and
`x.timeline`; `x.post-edit` nudges `x.mentions`, `x.timeline` and `x.bookmarks`; `x.chat-send`, `x.chat-read`,
`x.chat-unread`, `x.chat-archive` and `x.chat-unarchive` nudge `x.dms`; `x.bookmark-add` nudges `x.mentions`,
`x.timeline` and `x.bookmarks`; and `x.bookmark-remove` nudges `x.bookmarks`.

A commit runs X's own tool through the provider shim so the vendor's server performs the write and asks once in total
through its fresh inner call id. X's answer is untrusted data: a commit takes a new post's or draft's id from the
answer, and no answer text reaches a preview. A
commit declares `accounts: "none"`: it takes only the `planId` its preview answered, and the stored plan names the
account. Before it runs X's tool it re-validates every field of the stored plan, so a plan the register holds is still
the shape X reads: the trimmed text and its length, the id forms, the reply/quote exclusion, the message id, and the
Article's title and its `content_state` with at least one block.

A chat conversation id is any of the three valid forms X uses: a 1 to 19 digit snowflake, a `g`-prefixed group id, or
a canonical `<user-id1>-<user-id2>` 1:1 id. `x.chat-send`, `x.chat-read` and `x.chat-archive` all accept those three
forms, and `x.chat-send`'s plaintext `content` applies to an unencrypted 1:1 chat. `x.chat-unread` and
`x.chat-unarchive` accept all three forms too. A post or reply id is 1 to 19 digits,
a message id is 8 to 64 letters, digits, hyphens or underscores, and an Article id is 1 to 64 letters, digits, hyphens
or underscores.

An Article body's serialised JSON is bounded at 40,000 bytes at its preview, with at most 500 blocks of 10,000
characters each, so a valid plan never overflows the register's 65,536-byte plan.

## The trends and lists snapshots

`x.trends` is `kind: snapshot`, output `list`, read by `trends_list` through `get_trends_by_woeid`. It is public
(`private: false`) category `social`, service `x.feeds`. One metered read returns up to 50 topics with measured `trend`
units; each item's id and text is the trend name, an optional note is its query, names holding credentials are dropped,
and the whole envelope stays inside 64 KB. The default WOEID is `1` (worldwide); a direct `trends_list` call may pass
another positive integer `woeid`. It declares `cost: { class: "metered" }` and no `dailyLimit`; the v0.8.3 kit reports
a `sources.daily-limit` warning, and the per-call bound remains explicit, as for `x.dms`.

`x.lists` is `kind: snapshot`, output `list`, read by `lists_list` through `get_users_me` and `get_users_owned_lists`.
It is `private: true` category `social`, service `x.feeds`. One metered identity read plus one metered lists read return
up to 50 owned lists with measured `user` and `list` units; each item's id is the list id, its text the name and its
note the description, entries holding credentials are dropped, and the whole envelope stays inside 64 KB. It declares
`cost: { class: "metered" }` and no `dailyLimit`; the v0.8.3 kit reports a `sources.daily-limit` warning, and the per-call
bound remains explicit.
