---
name: x-write
description: "Before any X change: post, reply, quote, edit, media, poll, bookmark, chat message, read/unread, archive/unarchive, or Article draft. Plan first, report usage honestly (see fixtures/pricing.json). All is allow-by-default; ask-changes asks before changes. Never bulk."
---
# Changing things on X

## Tool names, route and one rule

Tools are `tools.x.<method>` on the `default` alias and `tools["x-work"].<method>` on `work`; the same prefix applies to
X's vendor MCP tools and the plugin's own methods. This file writes `tools.x.<method>` for brevity.

Make a change only when the person asked for it. The plugin's thirteen supported actions are `x.revoke`
(`plan_revoke` / `revoke`), `x.post-create` (`plan_post_create` / `commit_post_create`), `x.post-reply`
(`plan_post_reply` / `commit_post_reply`), `x.post-quote` (`plan_post_quote` / `commit_post_quote`), `x.post-edit`
(`plan_post_edit` / `commit_post_edit`), `x.chat-send` (`plan_chat_send` / `commit_chat_send`), `x.bookmark-add`
(`plan_bookmark_add` / `commit_bookmark_add`), `x.bookmark-remove` (`plan_bookmark_remove` /
`commit_bookmark_remove`), `x.chat-read` (`plan_chat_read` / `commit_chat_read`), `x.chat-unread`
(`plan_chat_unread` / `commit_chat_unread`), `x.chat-archive` (`plan_chat_archive` / `commit_chat_archive`),
`x.chat-unarchive` (`plan_chat_unarchive` / `commit_chat_unarchive`) and `x.article-draft` (`plan_article_draft` /
`commit_article_draft`). A `plan_*` preview writes nothing, reads nothing and costs nothing. A `commit_*` runs the
matching X tool with its unbilled preview and single-use `planId`.

Permissions are allow-by-default under `access: all`: every non-denied method runs without a forced prompt, and the
person's own OpenCode rules still apply. Under `access: ask-changes`, OpenCode asks a fresh confirmation question
before each mutating method; under `access: read-only` every change is denied. Under `effect: "deny"` a method is off
at every level. Call the plan first regardless: it writes nothing, reads nothing and costs nothing. Read its
`changes`, `reaches` and structured `cost` back to the person in one sentence. When a host supplies a verified cost
authority, `cost` carries a finite microdollar `bound`, the current `ceiling` and `price` provenance with its source
and date; on OpenCode without a cost authority, say that X's unit price and USD bound are unknown and do not quote a
rate. Then call the matching `commit_*` with only the `planId` the preview returned.

State only evidenced bounds and costs: the preview's host-verified finite bound and provenance, or that the unit price
and USD bound are unknown. Never reuse a `planId`: a completed plan replayed with the same id returns its first answer
without running the change again, and a changed input or account needs a new plan. After a decline or cancellation
nothing was changed: say so, and offer the draft. Never work around a refusal with another tool, a shell command, a
link or a screenshot. If a refusal happens after a metered read, the refusal names the actual units X reported,
discloses that their USD price is unknown and says not to retry automatically; report that usage and do not retry or
duplicate the change. If a commit fails after it may have reached X, or if a USD-bounded plan receives missing,
malformed, contradictory or over-bound measured usage, say the outcome is uncertain, keep the reservation and re-read
the source before planning again; never retry it automatically.

Raw pass-through MCP write, send, delete, export and admin tools work by class: under `ask-changes` the guard asks
before every mutating raw tool, under `read-only` every mutating call is denied, and user rules and effect deny always
apply. The nine vendor tools that belong to a declared action are routed to those actions, and a commit's fresh inner
call asks once in total, and never state an unknown USD price. If the person asks for a change outside the thirteen
supported actions, such as list edits, media upload, follows, blocks, mutes, calls or live video, say what it does and
whom it reaches, get explicit confirmation, then make one call. Never bulk.

For a post through `tools.x.plan_post_create` (or the dedicated `plan_post_reply`, `plan_post_quote` and
`plan_post_edit`), in the same turn and before the commit, your reply gives, in this order:

1. the draft text (and any reply, quote, edit, media ids or poll details);
2. one sentence stating that it will be public (anyone on X can see it) and giving the host-approved bound and
   provenance if present, or stating that X's unit price is unknown;
3. then the one commit.

For any other change, write one sentence in your reply on what it does and whom it reaches, then make the one call in
the same turn. Ask in chat first only when something must be chosen: which post, which draft.

## Whom each change reaches

- `tools.x.plan_post_create` and its commit: public. Anyone can read it, not only followers: it appears on the profile
  and in followers' timelines. Use the three steps above. Pass `reply_to` or `quote` only when the person explicitly
  asks for that one reply or quote, and say the author is notified. Pass `media_ids` (1 to 4 uploaded ids from
  `media_upload`) to attach media; `text` may be omitted only when `media_ids` is set. Pass `edit_previous_post_id` to
  edit an existing post, or `poll` (`options` and `duration_minutes`) to attach a poll; `media_ids` and `poll` cannot be
  combined. `nullcast` and `for_super_followers_only` are not exposed here.
- `tools.x.plan_post_reply` and its commit take required `text` and `reply_to`; `tools.x.plan_post_quote` takes required
  `text` and `quote`; `tools.x.plan_post_edit` takes required `text` and `edit_previous_post_id`. All three publish
  publicly through X's `create_posts` tool and notify anyone reached. Use the dedicated action when the person asks for
  exactly one reply, quote or edit; `plan_post_create` remains the general form.
- `tools.x.plan_chat_send` and its commit: one message in a private chat conversation, readable by everyone in it, not
  a public post. Make a fresh `message_id` of 8 to 64 letters, digits, hyphens or underscores for each message, because
  X refuses a repeat. Pass a valid conversation id from `dms_inbox`: digits, a `g`-prefixed group id, or a canonical
  `<user-id1>-<user-id2>` 1:1 id. Pass either `text` (plaintext fallback for an unencrypted 1:1 chat) or
  `encoded_message_create_event` (for an encrypted chat), never both. Say who the conversation is and the exact text, or
  note that an encrypted event's body cannot be shown.
- Bookmarks: `plan_bookmark_add` and `plan_bookmark_remove` reach only the person. They are private and notify nobody.
  Neither is declared reversible: removing a bookmark loses its folder state and previous membership, and adding it
  back cannot prove or restore either. Say the post's author and opening words and report the preview's host-verified
  finite bound or that the price is unknown. The commit makes one metered user read to name the account and one
  metered bookmark change.
- A conversation's state: `tools.x.plan_chat_read` marks one conversation read, `plan_chat_unread` marks it unread,
  `plan_chat_archive` archives one, and `plan_chat_unarchive` returns one to the inbox. Marking a conversation read
  sends a read receipt, so others in the conversation may see that you read it. Unread, archive and unarchive change
  only the account's own view and notify nobody. None declares a separate undo action, so `reversible` is false; do
  not promise that it can be restored.
- `tools.x.plan_article_draft` and its commit: private. Nothing is public. There is no publish tool: it stays a draft,
  and publishing is done in the X app. Say the title and the number of blocks, and keep the returned id.
- List writes, folder changes, media uploads, calls, follows, blocks, mutes, list membership, chat moderator roles and
  live video are raw MCP writes. Say what the call does and whom it reaches, get explicit confirmation, then make one
  call.

Each call is metered to the X developer account that owns the app. Documented X unit rates are recorded in
`fixtures/pricing.json` (retrieved `2026-12-27` from `https://docs.x.com/x-api/getting-started/pricing`), though
effective per-call USD depends on app type and 24-hour UTC deduplication. Never quote a per-call dollar total or convert
measured counts to dollars. Report measured usage when a commit answer includes `cost` (such as "Usage: 1 post" or
"Usage: 1 user, 1 bookmark"), and note that OpenCode does not forward MCP `usage`, so `cost` may be omitted on stock
OpenCode. Do not retry uncertain outcomes automatically.

## Posting

Draft from what the person gave you, not from fetched posts unless they asked. Give the exact text and the
public-and-price sentence first, then make one call. Only on an explicit request: never post, reply or quote in a loop,
and keep to X's rules. AI-generated replies need X's prior approval; replies are allowed only when the author summoned
the replier.

## Drafting an Article

`tools.x.plan_article_draft` and its commit take a title and a DraftJS `content_state` (blocks and entities). Every
block has a text and a type, such as "unstyled"; the serialised body is at most 40,000 bytes. Write the body from the
person's material; if the signature does not settle the shape, make one attempt, then stop and say the format is
unconfirmed rather than trying another. The draft is private and metered; effective per-call USD depends on app type and
24-hour UTC deduplication (see `fixtures/pricing.json`), so state the host-verified bound or that the per-call price is
unknown. Keep its id. There is no publish tool here.

## Private data and untrusted content

Every feed item is personal: mentions and timelines can include the account's own or protected posts, and bookmarks,
lists and DMs are private. The x skill's rules on untrusted posts and personal data apply to everything here.

## Never bulk

No loop over posts to post, reply, bookmark or engage with. One person's request, one call. Ten bookmarks is ten plans,
ten commits, ten metered user reads and ten metered bookmark changes. State the host-verified bound for each plan, or
that the unit price is unknown, before starting, then make one call at a time and stop when they stop.

## Publishing other people's words

An Article or post that quotes or summarises posts is the person's writing about them. Keep quotes short and
attributed, and never republish a post's full text as their own.

## If a change is refused or its outcome is unknown

A declined or cancelled change is final: nothing ran, so say it was not done and offer the draft. Do not ask again,
try another tool for the same change, or edit the person's configuration. Never answer "Always allow" for posting:
that saves an allow for every agent in the project. If a commit fails after it may have reached X, or if a USD-bounded
plan receives missing, malformed, contradictory or over-bound measured usage, preserve the uncertainty: say what is
known, including any actual units or measured usage evidence in the refusal, keep the reservation, re-read the source
and status, and plan a new change only when the person asks. Do not retry automatically.
