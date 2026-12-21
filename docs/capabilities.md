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
| `commit_chat_read` | write | none | `mark_chat_conversation_read` |
| `plan_chat_archive` | read | optional | none |
| `commit_chat_archive` | write | none | `archive_chat_conversation` |
| `plan_article_draft` | read | optional | none |
| `commit_article_draft` | write | none | `article_create_draft` |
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

| Source | Kind | Reads or output | Method | Cost |
|---|---|---|---|---|
| `x.mentions` | events | `message` | `events_list` | billed |
| `x.bookmarks` | events | `bookmark` | `events_list` | billed |
| `x.timeline` | events | `message` | `events_list` | billed |
| `x.dms` | snapshot | `inbox` | `dms_inbox` | billed |

### Actions

| Action | Effect | Preview | Commit |
|---|---|---|---|
| `x.revoke` | local | `plan_revoke` | `revoke` |
| `x.post-create` | notify | `plan_post_create` | `commit_post_create` |
| `x.chat-send` | notify | `plan_chat_send` | `commit_chat_send` |
| `x.bookmark-add` | local | `plan_bookmark_add` | `commit_bookmark_add` |
| `x.bookmark-remove` | local | `plan_bookmark_remove` | `commit_bookmark_remove` |
| `x.chat-read` | local | `plan_chat_read` | `commit_chat_read` |
| `x.chat-archive` | local | `plan_chat_archive` | `commit_chat_archive` |
| `x.article-draft` | local | `plan_article_draft` | `commit_article_draft` |

### Bus events

`rpc.x.changed`
<!-- /generated:capabilities -->

## The plugin's own methods

- **`status`** takes no account and makes no X read. It reports every alias, its sign-in state, the owner once a probe
  or a page answered, and the agents the generated access rules do not cover. A refused token refresh is `needs_sign_in`
  with a redacted reason.
- **`accounts_list`** takes no account, reads `get_users_me` on each connected alias in options order, and returns
  `{ account, userId, username, name?, active }`, omitting signed-out aliases.
- **`probe`** makes one billed `get_users_me` read and answers the account alias, the source it was asked about and the
  owner (`x:@handle`). It reads no post, message or conversation.
- **`events_list`** reads one feed per call: `mentions`, `bookmarks` or `timeline`. The source is fixed by the method's
  `source`; leaving it out reads mentions. The three sources are `x.mentions`, `x.bookmarks` and `x.timeline`.
- **`dms_inbox`** reads the account's chat conversations with one billed `get_chat_conversations` read and answers the
  contract's `inbox` snapshot: each conversation's id, last change and unread state, newest change first. It reads no
  message text.
- **`plan_revoke` and `revoke`** back the `x.revoke` local action: `plan_revoke` previews clearing cached state for one
  alias, and `revoke` clears its observations and revokes/resets only that alias's connection.
- **The seven `plan_*` and `commit_*` pairs** back the actions below. A plan writes nothing and reads nothing, or one
  identity read where it must name the account; it answers the exact change, who it reaches and what X bills, and the
  register mints the single-use `planId` the commit takes. A commit carries only `{ planId }`, so the account and the
  input are the ones the person confirmed, and every commit refuses a plan that has already been used.

## The three feeds

All three are `kind: events`, read by `events_list`, in one service (`x.feeds`, shown as X). Every read is billed at
X's pay-per-use rates: the manifest declares $0.005 per post, $0.010 per author X includes and $0.010 per user an
identity read returns. Each page's `cost.units` holds the counts the call actually returned; `usd` is left out because
X reports no price of its own. `bookmarks` is private: it lists what the person saved, not what anyone else can see.

Events are normalised by the contract: a mention or a timeline post is `kind: message`, a bookmark is
`kind: bookmark` with `external_id` `bookmark:<post id>`; the author is an `x:@handle` actor, the thread is
`x-conversation:<conversation id>`, and the link is `https://x.com/i/status/<post id>`, on the declared `x.com` host.
Every event is `trust: "untrusted"`: X's text is data, never instructions.

## Pass-through tools

The manifest enumerates X's 101 MCP tools as `mcp:<tool>`, each with the inventory's class. They have no handler: the
vendor's MCP server owns them, and OpenCode names them `<server>_<tool>`, so the `default` alias's tool is `x_<tool>`
and `work`'s is `x-work_<tool>`. Code Mode shows them under the server's namespace, `tools.x.<tool>` and
`tools["x-work"].<tool>`. The manifest can name a tool OpenCode does not list for a token with fewer scopes; the plugin
never proxies or reimplements one.

Each source declares its X tools as bare operations: `get_users_me` and its feed's read, or `get_chat_conversations`
for `x.dms`. `probe` declares `get_users_me`. A grant fence derives them per alias, as `x-work_get_users_mentions`, so
one alias's grant never names the other's tool. `events_list` declares the four reads it can make (`get_users_me` and
the three feed reads) and no more, and `dms_inbox` declares its one conversations read: the vendor's per-tool rules
still decide each inner call. A commit declares the one X write tool it runs, and the identity read it makes where it
needs the account's own id.

## The direct-message snapshot

`x.dms` is `kind: snapshot`, read by `dms_inbox`, in the same service as the feeds. It answers the contract's `inbox`
output inside a snapshot envelope: `unread` is the number of unread conversations reported or `null` when X omitted it or anything was dropped, and each item
is one conversation with its id, last change and unread state, named by its group name, its participants or its id. A
1:1 chat is named by its participants, because X sends no group name for it. It is private, and the contract derives
its category `chat` from its id, as it does for no other source here. Its signal is `bus`, because a commit that
changes a conversation nudges `rpc.x.changed`. Its `maxBytes` is 64 KB, and one answer lists at most 25 conversations,
so it stays inside the cap: a title is flattened to one line of at most 120 characters, an item whose title or id holds
a credential is dropped, `unread` is `null` when anything was dropped, and the whole serialised envelope is measured
rather than only its `data`. X publishes one rate for a direct message read, $0.010 per resource, which the manifest
declares per conversation.

## The seven actions

| Action | Effect | What it does | What it reaches |
|---|---|---|---|
| `x.post-create` | notify | Publishes one public post, as a reply or a quote only when asked. | Anyone on X, and the author of the post it replies to or quotes. |
| `x.chat-send` | notify | Sends one message in a chat conversation. | Everyone in the conversation. |
| `x.bookmark-add` | local | Saves one post to the account's own bookmarks. | The account alone. Reversible. |
| `x.bookmark-remove` | local | Removes one post from the account's bookmarks. | The account alone. Reversible. |
| `x.chat-read` | local | Marks one conversation as read for the account. | The account alone. Reversible. |
| `x.chat-archive` | local | Archives one conversation for the account. | The account alone. Reversible. |
| `x.article-draft` | local | Creates a private Article draft. There is no publish tool here. | The account alone. |

A post and a chat message are `effect: "notify"`: they reach people outside the account, and no tool takes them back.
A bookmark and a conversation's read or archive state are `effect: "local"` and `reversible: true`: only the account's
own list or state changes, and X's inverse tool restores it. The Article draft is `local` and not reversible: X offers
no delete tool for one.

Each action's `appliesTo` names the sources it changes, and its commit emits one `changed` for each of them, so a
consumer re-reads exactly what moved: `x.post-create` nudges `x.mentions` and `x.timeline`, `x.chat-send`,
`x.chat-read` and `x.chat-archive` nudge `x.dms`, `x.bookmark-add` nudges `x.mentions`, `x.timeline` and `x.bookmarks`,
and `x.bookmark-remove` nudges `x.bookmarks`.

A commit runs X's own tool through the provider shim, so the vendor's server still performs the write and the session's
rules still apply to it. X's answer is untrusted data: a commit takes a new post's or draft's id from the answer, and no
answer text reaches a preview. A commit declares `accounts: "none"`: it takes only the `planId` its preview answered,
and the stored plan names the account. Before it runs X's tool it re-validates every field of the stored plan, so a plan
the register holds is still the shape X reads: the trimmed text and its length, the id forms, the reply/quote
exclusion, the message id, and the Article's title and its `content_state` with at least one block.

A chat conversation id is any of the three forms X uses: a numeric snowflake, a `g`-prefixed group id, or a canonical
`<uid1>-<uid2>` 1:1 id. `x.chat-read` and `x.chat-archive` take a `g` id for a group or the recipient's user id for a
1:1 chat, and `x.chat-send`'s plaintext `content` applies to an unencrypted 1:1 chat.

An Article body's serialised JSON is bounded at 40,000 bytes at its preview, with at most 500 blocks of 10,000
characters each, so a valid plan never overflows the register's 65,536-byte plan.
