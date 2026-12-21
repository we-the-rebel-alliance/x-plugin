// The seven preview-then-commit actions over X's own MCP write tools (contract §8).
//
// Each action is one `plan_*` method and one `commit_*` method. The plan writes nothing: it answers the exact change,
// who it reaches and what X bills, and the register mints the single-use `planId` the commit takes. The commit carries
// only `{ planId }`, so the account and the input are the ones the person confirmed: the register resolves the alias
// from the stored plan, and every commit refuses a plan another action answered or another alias made.
//
// The commit runs X's own tool through the provider shim, so the vendor's server still performs the write and the
// session's rules still apply to it. A commit that changes a source nudges it with `changed`, read from the action's
// own `appliesTo` in the manifest so the two cannot drift. X's answers are untrusted data: a post id is taken from the
// answer, and no answer text reaches a preview.
import type { JsonSchema, Manifest } from "@we-the-rebel-alliance/plugin-contract/manifest"
import { COMMIT_INPUT, type RegisterError } from "@we-the-rebel-alliance/plugin-contract/register"
import type { MethodCall } from "@we-the-rebel-alliance/plugin-contract/register"
import type { Observations } from "../accounts.js"
import type { Provider } from "../provider/index.js"
import { payloadOf, record, text, type XResult, type XUser } from "../provider/parse.js"
import { inputInvalid, isSnowflake, observeFailure, observeOwner, ownerOf, PLAN_FIELDS, plannedPlan, planAnswer } from "./shared.js"

/** The most characters a post holds. */
const POST_LIMIT = 25_000
/** The most characters a chat message holds. */
const CHAT_LIMIT = 1_000
/** The most characters an Article title holds. */
const TITLE_LIMIT = 200
/** A message id: the value X sends one message under, and refuses to send twice. */
const MESSAGE_ID = /^[A-Za-z0-9_-]{8,64}$/

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value)

/** A refusal for an input this action cannot pass to X. */
const invalid = (what: string, next: string): RegisterError => inputInvalid(what, next)

/** One string input of at most `max` characters, trimmed, or a refusal naming it. */
function stringOf(value: unknown, key: string, max: number): string {
  if (typeof value !== "string" || value.trim() === "") throw invalid(`${key} is empty`, `Pass the ${key} as a string of 1 to ${max} characters.`)
  const trimmed = value.trim()
  if (trimmed.length > max) throw invalid(`${key} is ${trimmed.length} characters, and X keeps ${max}`, `Shorten ${key}, then plan it again.`)
  return trimmed
}

/** One X id, or a refusal naming it. */
function idOf(value: unknown, key: string): string {
  if (!isSnowflake(value)) throw invalid(`${key} is not an X id`, `Pass ${key} as the 1 to 19 digits X uses, such as from a post's url or from dms_inbox.`)
  return value
}

/** An optional X id, or a refusal naming it. */
function optionalId(value: unknown, key: string): string | undefined {
  return value === undefined || value === null ? undefined : idOf(value, key)
}

// ── Shared plan and commit shapes ───────────────────────────────────────

/** The party a change reaches, on the scheme-qualified form a preview names. */
const party = (id: string, label?: string): { id: string; label?: string }[] => (label === undefined ? [{ id }] : [{ id, label }])

/** A plan's answer schema: its own output, and the confirm fields §8 names. */
const planSchema = (output: JsonSchema): JsonSchema => ({
  type: "object",
  properties: {
    method: { type: "string", minLength: 1 },
    output,
    reaches: PLAN_FIELDS.reaches,
    changes: PLAN_FIELDS.changes,
    cost: PLAN_FIELDS.cost,
    trust: PLAN_FIELDS.trust,
  },
  required: ["method", "output", "changes", "cost", "trust"],
  additionalProperties: false,
})

/** A commit's answer schema: its output and the trust mark, the contract's one answer envelope. */
const commitSchema = (output: JsonSchema): JsonSchema => ({
  type: "object",
  properties: { output, trust: { type: "string", enum: ["untrusted"] } },
  required: ["output", "trust"],
  additionalProperties: false,
})

/** The new id X answered for a write, or undefined when its answer holds none. */
function newId(tool: string, result: XResult): string | undefined {
  const data = record(payloadOf(tool, result)["data"])
  return text(data["id"])
}

/** The capabilities a commit of `action` nudges: the sources the action declares it applies to. */
function capabilitiesOf(manifest: Manifest, action: string): readonly string[] {
  return manifest.actions.find((entry) => entry.id === action)?.appliesTo?.sources ?? []
}

/** Emit one `changed` for every source the action applies to. */
async function nudge(call: MethodCall, manifest: Manifest, action: string, reason: string): Promise<void> {
  for (const capability of capabilitiesOf(manifest, action)) {
    await call.bus.emit("changed", { capability, account: call.account, reason })
  }
}

interface ActionDeps {
  readonly manifest: Manifest
  readonly provider: Provider
  readonly observations: Observations
}

/** The signed-in account as a plan names it, or the provider's refusal. */
async function ownerFor(deps: ActionDeps, call: Pick<MethodCall, "account" | "signal">): Promise<XUser> {
  try {
    const identity = await deps.provider.me(call.account, call)
    observeOwner(deps.observations, call.account, identity.user)
    return identity.user
  } catch (error) {
    observeFailure(deps.observations, call.account, error)
    throw error
  }
}

// ── x.post-create ───────────────────────────────────────────────────────

const POST_INPUT = {
  type: "object",
  properties: {
    text: { type: "string", title: "Text", minLength: 1, maxLength: POST_LIMIT, description: "The post's text, exactly as it will be published. Anyone on X can read it." },
    reply_to: { type: "string", title: "Reply to", pattern: "^\\d{1,19}$", description: "The id of the post this one replies to, when the person asked for a reply. The author is notified." },
    quote: { type: "string", title: "Quote", pattern: "^\\d{1,19}$", description: "The id of the post this one quotes, when the person asked for a quote. The author is notified." },
  },
  required: ["text"],
  additionalProperties: false,
} as const

const POST_OUTPUT = {
  type: "object",
  properties: {
    account: { type: "string" },
    text: { type: "string" },
    reply_to: { type: "string", pattern: "^\\d{1,19}$" },
    quote: { type: "string", pattern: "^\\d{1,19}$" },
    id: { type: "string", pattern: "^\\d{1,19}$" },
    trust: { type: "string", enum: ["untrusted"] },
  },
  required: ["account", "text", "trust"],
  additionalProperties: false,
} as const

/** `plan_post_create`: preview a public post without publishing it. */
export function planPostCreateHandler(_deps: ActionDeps) {
  return {
    description:
      "Preview a post on X: the exact text, whether it replies to or quotes another post, that anyone on X can read it, and what X bills. It publishes nothing, and answers the planId commit_post_create takes.",
    input: POST_INPUT,
    output: planSchema(POST_OUTPUT),
    async run(input: Readonly<Record<string, unknown>>, call: Pick<MethodCall, "account">) {
      const text = stringOf(input["text"], "text", POST_LIMIT)
      const replyTo = optionalId(input["reply_to"], "reply_to")
      const quote = optionalId(input["quote"], "quote")
      if (replyTo !== undefined && quote !== undefined) throw invalid("reply_to and quote are both set", "Plan a reply or a quote, not both.")
      return planAnswer(
        "commit_post_create",
        { account: call.account, text, ...(replyTo === undefined ? {} : { reply_to: replyTo }), ...(quote === undefined ? {} : { quote }), trust: "untrusted" },
        [
          "Publish the post from this X account.",
          "Anyone on X can read it, on the profile and in followers' timelines.",
          ...(replyTo === undefined ? [] : ["The author of the post it replies to is notified."]),
          ...(quote === undefined ? [] : ["The author of the quoted post is notified."]),
        ],
        "X bills a post create at $0.015, or $0.200 when the text holds a link.",
        party("x:public", "Anyone on X"),
      )
    },
  }
}

/** `commit_post_create`: publish the planned post through X's own create tool. */
export function commitPostCreateHandler(deps: ActionDeps) {
  return {
    description: "Commit a plan_post_create: publish the post it previewed, and answer the new post's id. It takes only the planId plan_post_create answered.",
    input: COMMIT_INPUT,
    output: commitSchema(POST_OUTPUT),
    async run(_input: Readonly<Record<string, unknown>>, call: MethodCall) {
      const plan = plannedPlan(call.plan, "commit_post_create", (output) => output["account"] === call.account && typeof output["text"] === "string" && output["text"] !== "")
      const text = plan.output["text"] as string
      const replyTo = typeof plan.output["reply_to"] === "string" ? plan.output["reply_to"] : undefined
      const quote = typeof plan.output["quote"] === "string" ? plan.output["quote"] : undefined
      let id: string | undefined
      try {
        const result = await deps.provider.write(
          call.account,
          "create_posts",
          { text, ...(replyTo === undefined ? {} : { reply: { in_reply_to_tweet_id: replyTo } }), ...(quote === undefined ? {} : { quote_tweet_id: quote }) },
          call,
        )
        id = newId("create_posts", result)
      } catch (error) {
        observeFailure(deps.observations, call.account, error)
        throw error
      }
      await nudge(call, deps.manifest, "x.post-create", "post")
      return {
        output: { account: call.account, text, ...(replyTo === undefined ? {} : { reply_to: replyTo }), ...(quote === undefined ? {} : { quote }), ...(id === undefined ? {} : { id }), trust: "untrusted" },
        trust: "untrusted" as const,
      }
    },
  }
}

// ── x.chat-send ─────────────────────────────────────────────────────────

const CHAT_INPUT = {
  type: "object",
  properties: {
    conversation_id: { type: "string", title: "Conversation", pattern: "^\\d{1,19}$", description: "The chat conversation's id, from dms_inbox or X's own conversation tools." },
    message_id: {
      type: "string",
      title: "Message id",
      pattern: MESSAGE_ID.source,
      description: "A fresh id for this message, 8 to 64 letters, digits, hyphens or underscores. X sends the message under it and refuses a repeat, so make one for each message.",
    },
    text: { type: "string", title: "Text", minLength: 1, maxLength: CHAT_LIMIT, description: "The message's text, exactly as it will be sent. Everyone in the conversation can read it." },
  },
  required: ["conversation_id", "message_id", "text"],
  additionalProperties: false,
} as const

const CHAT_OUTPUT = {
  type: "object",
  properties: {
    account: { type: "string" },
    conversation_id: { type: "string", pattern: "^\\d{1,19}$" },
    message_id: { type: "string" },
    text: { type: "string" },
    trust: { type: "string", enum: ["untrusted"] },
  },
  required: ["account", "conversation_id", "message_id", "text", "trust"],
  additionalProperties: false,
} as const

/** `plan_chat_send`: preview one chat message without sending it. */
export function planChatSendHandler(_deps: ActionDeps) {
  return {
    description:
      "Preview one chat message on X: the conversation, the exact text and the id it is sent under, that everyone in the conversation can read it, and what X bills. It sends nothing, and answers the planId commit_chat_send takes.",
    input: CHAT_INPUT,
    output: planSchema(CHAT_OUTPUT),
    async run(input: Readonly<Record<string, unknown>>, call: Pick<MethodCall, "account">) {
      const conversationId = idOf(input["conversation_id"], "conversation_id")
      const messageId = stringOf(input["message_id"], "message_id", 64)
      if (!MESSAGE_ID.test(messageId)) throw invalid("message_id is not 8 to 64 letters, digits, hyphens or underscores", "Pass a fresh message id of letters, digits, hyphens or underscores.")
      const text = stringOf(input["text"], "text", CHAT_LIMIT)
      return planAnswer(
        "commit_chat_send",
        { account: call.account, conversation_id: conversationId, message_id: messageId, text, trust: "untrusted" },
        ["Send the message in the chat conversation from this X account.", "Everyone in the conversation is notified and can read it."],
        "X bills a chat message at $0.015 per request.",
        party(`x-conversation:${conversationId}`, `Conversation ${conversationId}`),
      )
    },
  }
}

/** `commit_chat_send`: send the planned chat message through X's own chat tool. */
export function commitChatSendHandler(deps: ActionDeps) {
  return {
    description: "Commit a plan_chat_send: send the message it previewed in the conversation it named. It takes only the planId plan_chat_send answered.",
    input: COMMIT_INPUT,
    output: commitSchema(CHAT_OUTPUT),
    async run(_input: Readonly<Record<string, unknown>>, call: MethodCall) {
      const plan = plannedPlan(
        call.plan,
        "commit_chat_send",
        (output) => output["account"] === call.account && isSnowflake(output["conversation_id"]) && typeof output["message_id"] === "string" && typeof output["text"] === "string",
      )
      const conversationId = plan.output["conversation_id"] as string
      const messageId = plan.output["message_id"] as string
      const text = plan.output["text"] as string
      try {
        payloadOf("send_chat_message", await deps.provider.write(call.account, "send_chat_message", { id: conversationId, message_id: messageId, content: { message: { text } } }, call))
      } catch (error) {
        observeFailure(deps.observations, call.account, error)
        throw error
      }
      await nudge(call, deps.manifest, "x.chat-send", "send")
      return { output: { account: call.account, conversation_id: conversationId, message_id: messageId, text, trust: "untrusted" }, trust: "untrusted" as const }
    },
  }
}

// ── Bookmarks ───────────────────────────────────────────────────────────

const BOOKMARK_INPUT = {
  type: "object",
  properties: {
    post_id: { type: "string", title: "Post", pattern: "^\\d{1,19}$", description: "The id of the post, from a post's url or from an events page." },
  },
  required: ["post_id"],
  additionalProperties: false,
} as const

const BOOKMARK_OUTPUT = {
  type: "object",
  properties: {
    account: { type: "string" },
    owner: { type: "string", description: "The account whose bookmarks change: x-account:<alias> before the commit, and the signed-in x:@handle after it." },
    user_id: { type: "string", pattern: "^\\d{1,19}$" },
    post_id: { type: "string", pattern: "^\\d{1,19}$" },
    trust: { type: "string", enum: ["untrusted"] },
  },
  required: ["account", "owner", "post_id", "trust"],
  additionalProperties: false,
} as const

/** The bookmark preview's fields: the account, the post, and no identity read, so a preview costs nothing. */
const bookmarkPlan = (method: string, changes: readonly string[], call: Pick<MethodCall, "account">, postId: string) =>
  planAnswer(
    method,
    { account: call.account, owner: `x-account:${call.account}`, post_id: postId, trust: "untrusted" },
    changes,
    "X bills one user read at $0.010 to name the account's own id, and a bookmark change at $0.005.",
    party(`x-account:${call.account}`, `Account ${call.account}`),
  )

/** `plan_bookmark_add`: preview saving one post to the account's bookmarks. */
export function planBookmarkAddHandler(_deps: ActionDeps) {
  return {
    description:
      "Preview bookmarking one X post for this account: the post's id, the account whose bookmarks it joins, and what X bills. It saves nothing and reads nothing, and answers the planId commit_bookmark_add takes.",
    input: BOOKMARK_INPUT,
    output: planSchema(BOOKMARK_OUTPUT),
    async run(input: Readonly<Record<string, unknown>>, call: Pick<MethodCall, "account">) {
      const postId = idOf(input["post_id"], "post_id")
      return bookmarkPlan(
        "commit_bookmark_add",
        [`Save the post ${postId} to this account's bookmarks.`, "Only the account sees its bookmarks: nobody is notified."],
        call,
        postId,
      )
    },
  }
}

/** `commit_bookmark_add`: save the planned post through X's own bookmark tool. */
export function commitBookmarkAddHandler(deps: ActionDeps) {
  return {
    description: "Commit a plan_bookmark_add: save the post it previewed to the account's bookmarks. It takes only the planId plan_bookmark_add answered.",
    input: COMMIT_INPUT,
    output: commitSchema(BOOKMARK_OUTPUT),
    async run(_input: Readonly<Record<string, unknown>>, call: MethodCall) {
      const plan = plannedPlan(call.plan, "commit_bookmark_add", (output) => output["account"] === call.account && isSnowflake(output["post_id"]))
      const postId = plan.output["post_id"] as string
      const user = await ownerFor(deps, call)
      try {
        payloadOf("create_users_bookmark", await deps.provider.write(call.account, "create_users_bookmark", { id: user.id, tweet_id: postId }, call))
      } catch (error) {
        observeFailure(deps.observations, call.account, error)
        throw error
      }
      await nudge(call, deps.manifest, "x.bookmark-add", "bookmark")
      return { output: { account: call.account, owner: ownerOf(user).id, user_id: user.id, post_id: postId, trust: "untrusted" }, trust: "untrusted" as const }
    },
  }
}

/** `plan_bookmark_remove`: preview removing one post from the account's bookmarks. */
export function planBookmarkRemoveHandler(_deps: ActionDeps) {
  return {
    description:
      "Preview removing one X post from this account's bookmarks: the post's id and the account it leaves, and what X bills. It removes nothing and reads nothing, and answers the planId commit_bookmark_remove takes.",
    input: BOOKMARK_INPUT,
    output: planSchema(BOOKMARK_OUTPUT),
    async run(input: Readonly<Record<string, unknown>>, call: Pick<MethodCall, "account">) {
      const postId = idOf(input["post_id"], "post_id")
      return bookmarkPlan(
        "commit_bookmark_remove",
        [`Remove the post ${postId} from this account's bookmarks.`, "Only the account's own list changes: nobody is notified, and the post stays on X."],
        call,
        postId,
      )
    },
  }
}

/** `commit_bookmark_remove`: remove the planned post through X's own bookmark tool. */
export function commitBookmarkRemoveHandler(deps: ActionDeps) {
  return {
    description: "Commit a plan_bookmark_remove: remove the post it previewed from the account's bookmarks. It takes only the planId plan_bookmark_remove answered.",
    input: COMMIT_INPUT,
    output: commitSchema(BOOKMARK_OUTPUT),
    async run(_input: Readonly<Record<string, unknown>>, call: MethodCall) {
      const plan = plannedPlan(call.plan, "commit_bookmark_remove", (output) => output["account"] === call.account && isSnowflake(output["post_id"]))
      const postId = plan.output["post_id"] as string
      const user = await ownerFor(deps, call)
      try {
        payloadOf("delete_users_bookmark", await deps.provider.write(call.account, "delete_users_bookmark", { id: user.id, tweet_id: postId }, call))
      } catch (error) {
        observeFailure(deps.observations, call.account, error)
        throw error
      }
      await nudge(call, deps.manifest, "x.bookmark-remove", "bookmark")
      return { output: { account: call.account, owner: ownerOf(user).id, user_id: user.id, post_id: postId, trust: "untrusted" }, trust: "untrusted" as const }
    },
  }
}

// ── Chat state ──────────────────────────────────────────────────────────

const CONVERSATION_INPUT = {
  type: "object",
  properties: {
    conversation_id: { type: "string", title: "Conversation", pattern: "^\\d{1,19}$", description: "The chat conversation's id, from dms_inbox or X's own conversation tools." },
  },
  required: ["conversation_id"],
  additionalProperties: false,
} as const

const CONVERSATION_OUTPUT = {
  type: "object",
  properties: {
    account: { type: "string" },
    conversation_id: { type: "string", pattern: "^\\d{1,19}$" },
    trust: { type: "string", enum: ["untrusted"] },
  },
  required: ["account", "conversation_id", "trust"],
  additionalProperties: false,
} as const

/** The preview fields one chat state change shares. */
const conversationPlan = (method: string, changes: readonly string[], cost: string, call: Pick<MethodCall, "account">, conversationId: string) =>
  planAnswer(method, { account: call.account, conversation_id: conversationId, trust: "untrusted" }, changes, cost, party(`x-conversation:${conversationId}`, `Conversation ${conversationId}`))

/** `plan_chat_read`: preview marking one conversation as read. */
export function planChatReadHandler(_deps: ActionDeps) {
  return {
    description:
      "Preview marking one X chat conversation as read for this account: the conversation and what changes. It marks nothing, and answers the planId commit_chat_read takes.",
    input: CONVERSATION_INPUT,
    output: planSchema(CONVERSATION_OUTPUT),
    async run(input: Readonly<Record<string, unknown>>, call: Pick<MethodCall, "account">) {
      const conversationId = idOf(input["conversation_id"], "conversation_id")
      return conversationPlan(
        "commit_chat_read",
        [`Mark the conversation ${conversationId} as read for this account.`, "Only the account's own unread count changes: nobody is notified."],
        "X publishes no price for this change; it bills reads per resource and writes per request.",
        call,
        conversationId,
      )
    },
  }
}

/** `commit_chat_read`: mark the planned conversation as read through X's own chat tool. */
export function commitChatReadHandler(deps: ActionDeps) {
  return {
    description: "Commit a plan_chat_read: mark the conversation it previewed as read for this account. It takes only the planId plan_chat_read answered.",
    input: COMMIT_INPUT,
    output: commitSchema(CONVERSATION_OUTPUT),
    async run(_input: Readonly<Record<string, unknown>>, call: MethodCall) {
      const plan = plannedPlan(call.plan, "commit_chat_read", (output) => output["account"] === call.account && isSnowflake(output["conversation_id"]))
      const conversationId = plan.output["conversation_id"] as string
      try {
        payloadOf("mark_chat_conversation_read", await deps.provider.write(call.account, "mark_chat_conversation_read", { id: conversationId }, call))
      } catch (error) {
        observeFailure(deps.observations, call.account, error)
        throw error
      }
      await nudge(call, deps.manifest, "x.chat-read", "read")
      return { output: { account: call.account, conversation_id: conversationId, trust: "untrusted" }, trust: "untrusted" as const }
    },
  }
}

/** `plan_chat_archive`: preview archiving one conversation. */
export function planChatArchiveHandler(_deps: ActionDeps) {
  return {
    description:
      "Preview archiving one X chat conversation for this account: the conversation and what changes. It archives nothing, and answers the planId commit_chat_archive takes.",
    input: CONVERSATION_INPUT,
    output: planSchema(CONVERSATION_OUTPUT),
    async run(input: Readonly<Record<string, unknown>>, call: Pick<MethodCall, "account">) {
      const conversationId = idOf(input["conversation_id"], "conversation_id")
      return conversationPlan(
        "commit_chat_archive",
        [`Archive the conversation ${conversationId} for this account.`, "It leaves the inbox and stays readable: nobody is notified, and X's own unarchive tool restores it."],
        "X publishes no price for this change; it bills reads per resource and writes per request.",
        call,
        conversationId,
      )
    },
  }
}

/** `commit_chat_archive`: archive the planned conversation through X's own chat tool. */
export function commitChatArchiveHandler(deps: ActionDeps) {
  return {
    description: "Commit a plan_chat_archive: archive the conversation it previewed for this account. It takes only the planId plan_chat_archive answered.",
    input: COMMIT_INPUT,
    output: commitSchema(CONVERSATION_OUTPUT),
    async run(_input: Readonly<Record<string, unknown>>, call: MethodCall) {
      const plan = plannedPlan(call.plan, "commit_chat_archive", (output) => output["account"] === call.account && isSnowflake(output["conversation_id"]))
      const conversationId = plan.output["conversation_id"] as string
      try {
        payloadOf("archive_chat_conversation", await deps.provider.write(call.account, "archive_chat_conversation", { id: conversationId }, call))
      } catch (error) {
        observeFailure(deps.observations, call.account, error)
        throw error
      }
      await nudge(call, deps.manifest, "x.chat-archive", "archive")
      return { output: { account: call.account, conversation_id: conversationId, trust: "untrusted" }, trust: "untrusted" as const }
    },
  }
}

// ── x.article-draft ─────────────────────────────────────────────────────

/** An Article's body, as X's own DraftJS shape: blocks of text and the entities they refer to. */
const CONTENT_STATE = {
  type: "object",
  title: "Body",
  description: "The Article's body in X's DraftJS shape: blocks, each with its text and type, and the entities they refer to.",
  properties: {
    blocks: {
      type: "array",
      minItems: 1,
      maxItems: 500,
      items: {
        type: "object",
        properties: {
          key: { type: "string" },
          text: { type: "string", maxLength: 10_000 },
          type: { type: "string", minLength: 1 },
          data: { type: "object" },
          entity_ranges: { type: "array", items: { type: "object" } },
          inline_style_ranges: { type: "array", items: { type: "object" } },
        },
        required: ["text", "type"],
        additionalProperties: true,
      },
    },
    entities: { type: "array", items: { type: "object" } },
  },
  required: ["blocks", "entities"],
  additionalProperties: false,
} as const

const ARTICLE_INPUT = {
  type: "object",
  properties: {
    title: { type: "string", title: "Title", minLength: 1, maxLength: TITLE_LIMIT, description: "The Article's title. It stays a private draft." },
    content_state: CONTENT_STATE,
  },
  required: ["title", "content_state"],
  additionalProperties: false,
} as const

const ARTICLE_OUTPUT = {
  type: "object",
  properties: {
    account: { type: "string" },
    title: { type: "string" },
    blocks: { type: "integer", minimum: 1 },
    id: { type: "string" },
    trust: { type: "string", enum: ["untrusted"] },
  },
  required: ["account", "title", "blocks", "trust"],
  additionalProperties: false,
} as const

/** The plan's own output: the draft's title and size, and the body the commit will send. */
const ARTICLE_PLAN_OUTPUT = {
  type: "object",
  properties: { ...ARTICLE_OUTPUT.properties, content_state: CONTENT_STATE },
  required: ["account", "title", "blocks", "content_state", "trust"],
  additionalProperties: false,
} as const

/** The body's blocks, or a refusal when the shape is not one X reads. */
function contentStateOf(value: unknown): { readonly blocks: readonly Record<string, unknown>[]; readonly entities: readonly unknown[] } {
  if (!isRecord(value) || !Array.isArray(value["blocks"]) || !Array.isArray(value["entities"])) {
    throw invalid("content_state is not an Article body", "Pass content_state as an object with a blocks list and an entities list, as X's DraftJS shape has.")
  }
  const blocks = value["blocks"]
  if (blocks.length === 0) throw invalid("content_state holds no block", "Give the Article at least one block of text.")
  for (const block of blocks) {
    if (!isRecord(block) || typeof block["text"] !== "string" || typeof block["type"] !== "string" || block["type"] === "") {
      throw invalid("a content_state block has no text or type", "Give every block a text string and a type, such as unstyled.")
    }
  }
  return { blocks: blocks as readonly Record<string, unknown>[], entities: value["entities"] }
}

/** `plan_article_draft`: preview an Article draft without creating it. */
export function planArticleDraftHandler(_deps: ActionDeps) {
  return {
    description:
      "Preview an X Article draft: its title and the number of blocks in its body, that it stays private, and what X bills. It creates nothing, and answers the planId commit_article_draft takes.",
    input: ARTICLE_INPUT,
    output: planSchema(ARTICLE_PLAN_OUTPUT),
    async run(input: Readonly<Record<string, unknown>>, call: Pick<MethodCall, "account">) {
      const title = stringOf(input["title"], "title", TITLE_LIMIT)
      const body = contentStateOf(input["content_state"])
      return planAnswer(
        "commit_article_draft",
        { account: call.account, title, blocks: body.blocks.length, content_state: input["content_state"], trust: "untrusted" },
        [
          `Create a private Article draft titled "${title}" with ${body.blocks.length} ${body.blocks.length === 1 ? "block" : "blocks"}.`,
          "Nothing is public: X has no publish tool here, and publishing is done in the X app.",
        ],
        "X publishes no price for an Article draft; it bills reads per resource and writes per request.",
      )
    },
  }
}

/** `commit_article_draft`: create the planned Article draft through X's own Article tool. */
export function commitArticleDraftHandler(deps: ActionDeps) {
  return {
    description: "Commit a plan_article_draft: create the private Article draft it previewed, and answer its id. It takes only the planId plan_article_draft answered.",
    input: COMMIT_INPUT,
    output: commitSchema(ARTICLE_OUTPUT),
    async run(_input: Readonly<Record<string, unknown>>, call: MethodCall) {
      const plan = plannedPlan(
        call.plan,
        "commit_article_draft",
        (output) => output["account"] === call.account && typeof output["title"] === "string" && isRecord(output["content_state"]),
      )
      const title = plan.output["title"] as string
      const body = plan.output["content_state"]
      const blocks = isRecord(body) && Array.isArray(body["blocks"]) ? body["blocks"].length : 0
      let id: string | undefined
      try {
        id = newId("article_create_draft", await deps.provider.write(call.account, "article_create_draft", { title, content_state: body }, call))
      } catch (error) {
        observeFailure(deps.observations, call.account, error)
        throw error
      }
      return { output: { account: call.account, title, blocks, ...(id === undefined ? {} : { id }), trust: "untrusted" }, trust: "untrusted" as const }
    },
  }
}
