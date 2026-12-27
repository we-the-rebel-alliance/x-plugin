---
name: x-write
description: "Before any X change: post, reply, quote, edit, media, poll, bookmark, chat message, read/archive, or Article draft. Plan first, confirm the question, report usage when returned (see fixtures/pricing.json). Raw MCP writes ask every time. Never bulk."
---
# Changing things on X

## Tool names, route and one rule

Tools are `tools.x.<method>` on the `default` alias and `tools["x-work"].<method>` on `work`; the same prefix applies to
X's vendor MCP tools and the plugin's own methods. This file writes `tools.x.<method>` for brevity.

Make a change only when the person asked for it. The plugin's seven supported actions are
`plan_post_create`, `plan_chat_send`, `plan_bookmark_add`, `plan_bookmark_remove`, `plan_chat_read`,
`plan_chat_archive` and `plan_article_draft`, each committed by the `commit_*` method of the same name, plus
`plan_revoke` / `revoke` for one alias's sign-in state. A `plan_*` preview writes nothing, reads nothing and costs
nothing. A `commit_*` asks the person with a fresh confirmation question on every call, even under `access: all`, and
runs the matching X tool after the person approves it.

Call the plan first: it writes nothing, reads nothing and costs nothing. Read its `changes`, `reaches` and structured
`cost` back to the person in one sentence. When a host supplies a verified cost authority, `cost` carries a finite
microdollar `bound`, the current `ceiling` and `price` provenance with its source and date; on OpenCode without a cost
authority, say that X's unit price and USD bound are unknown and do not quote a rate. Then call the matching `commit_*`
with only the `planId` the preview returned; OpenCode asks the person directly before the X call runs.

Every metered call asks the host for confirmation even under `access: all`, including read calls and every change;
`read-only` refuses every change. State only evidenced bounds and costs: the preview's host-verified finite bound and
provenance, or that the unit price and USD bound are unknown. Never reuse a `planId`: a completed plan replayed with the same id
returns its first answer without running the change again, and a changed input or account needs a new plan. After a
decline or cancellation nothing was changed: say so, and offer the draft. Never work around a refusal with another
tool, a shell command, a link or a screenshot. If a refusal happens after a metered read, the refusal names the actual
units X reported, discloses that their USD price is unknown and says not to retry automatically; report that usage and
do not retry or duplicate the change. If a commit fails after it may have reached X, or if a USD-bounded plan receives
missing, malformed, contradictory or over-bound measured usage, say the outcome is uncertain, keep the reservation and
re-read the source before planning again; never retry it automatically.

Raw pass-through MCP write, send, delete, export and admin tools work by class: the seven vendor tools that belong to a
declared action ask every time, and the action shows more before you decide. Every other raw tool asks every time
through the per-call classifier because every X call is metered, and `read-only` refuses every change. A commit asks
once in total, and never state an unknown USD price. If the person asks for a change outside the seven supported
actions, such as lists, media upload, follows, blocks, mutes, calls or live video, say what it does and whom it reaches,
get explicit confirmation, then make one call after the host asks. Never bulk.

For a post through `tools.x.plan_post_create`, in the same turn and before the commit, your reply gives, in this order:

1. the draft text (and any reply, quote, edit, media ids or poll details);
2. one sentence stating that it will be public (anyone on X can see it) and giving the host-approved bound and
   provenance if present, or stating that X's unit price is unknown;
3. then the one commit, which triggers OpenCode's confirmation question.

For any other change, write one sentence in your reply on what it does and whom it reaches, then make the one call in
the same turn. Ask in chat first only when something must be chosen: which post, which draft.

## Whom each change reaches

- `tools.x.plan_post_create` and its commit: public. Anyone can read it, not only followers: it appears on the profile
  and in followers' timelines. Use the three steps above. Pass `reply_to` or `quote` only when the person explicitly
  asks for that one reply or quote, and say the author is notified. Pass `media_ids` (1 to 4 uploaded ids from
  `media_upload`) to attach media; `text` may be omitted only when `media_ids` is set. Pass `edit_previous_post_id` to
  edit an existing post, or `poll` (`options` and `duration_minutes`) to attach a poll; `media_ids` and `poll` cannot be
  combined. `nullcast` and `for_super_followers_only` are not exposed here.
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
- A conversation's state: `tools.x.plan_chat_read` marks one conversation read, and `tools.x.plan_chat_archive`
  archives one. Marking a conversation read sends a read receipt, so others in the conversation may see that you read
  it. Archiving changes only the account's own view and notifies nobody. Neither declares a separate undo action, so
  `reversible` is false; do not promise that it can be restored.
- `tools.x.plan_article_draft` and its commit: private. Nothing is public. There is no publish tool: it stays a draft,
  and publishing is done in the X app. Say the title and the number of blocks, and keep the returned id.
- Lists, folder changes, media uploads, calls, follows, blocks, mutes, list membership, chat moderator roles and live
  video are raw MCP writes that ask every time through the per-call classifier. Say what the call does and whom it
  reaches, get explicit confirmation, then make one call.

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

Every feed item is personal: mentions and timelines can include the account's own or protected posts, and bookmarks
and DMs are private. The x skill's rules on untrusted posts and personal data apply to everything here.

## Never bulk

No loop over posts to post, reply, bookmark or engage with. One person's request, one call. Ten bookmarks is ten asks
and ten commits, each making one metered user read and one metered bookmark change. State the host-verified bound for
each plan, or that the unit price is unknown, before starting, then make one call at a time and stop when they stop.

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
