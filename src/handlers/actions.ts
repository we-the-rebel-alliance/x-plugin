// The seven preview-then-commit actions over X's own MCP write tools (contract §8).
//
// Each action is one `plan_*` method and one `commit_*` method. The plan writes nothing: it answers the exact change,
// who it reaches and the metered cost bound or gap, and the register mints the single-use `planId` the commit takes. The commit carries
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
import type { ReadCache } from "../provider/cache.js"
import { ProviderError } from "../provider/errors.js"
import type { Provider } from "../provider/index.js"
import { payloadOf, record, text, type XResult, type XUser } from "../provider/parse.js"
import {
  approvedPlanBound,
  costRequestOf,
  MEASURED_COST_SCHEMA,
  meterUnits,
  previewCost,
  settleCommitUsage,
  verifyPaidCommit,
  type CostAuthority,
  type CostRequestBase,
  type CostUnitCount,
} from "./paid.js"
import { createCostMeter, inputInvalid, isConversationId, isSnowflake, meteredProvider, observeFailure, observeOwner, ownerOf, PLAN_FIELDS, plannedPlan, planAnswer, withCostEvidence } from "./shared.js"

/** The most characters a post holds. */
const POST_LIMIT = 25_000
/** The most characters a chat message holds. */
const CHAT_LIMIT = 1_000
/** The most characters an Article title holds. */
const TITLE_LIMIT = 200
/** The most bytes an Article body's serialised JSON takes, so a preview never overflows the register's 64 KB plan. */
const ARTICLE_BODY_LIMIT = 40_000
/** The most characters an Article block's text holds. */
const BLOCK_LIMIT = 10_000
/** The most blocks one Article body holds. */
const BLOCK_LIMIT_COUNT = 500
/** The most bytes an encrypted chat event may take, so a preview never overflows the register's 64 KB plan. */
const ENCRYPTED_EVENT_LIMIT = 40_000
/** The most characters one `changes` entry holds within the contract's validator cap. */
const CHANGE_LINE_LIMIT = 500
/** The most `changes` entries one preview emits. */
const CHANGE_ITEMS_LIMIT = 10
/** The most media attachments one X post accepts. */
const MEDIA_MAX_COUNT = 4
/** The most characters one poll option accepts on X. */
const POLL_OPTION_LIMIT = 25
/** The most minutes one X poll may run (7 days). */
const POLL_MAX_MINUTES = 10_080
/** A message id: the value X sends one message under, and refuses to send twice. */
const MESSAGE_ID = /^[A-Za-z0-9_-]{8,64}$/

/** Split a string into non-empty chunks of at most `max` UTF-16 code units without splitting a surrogate pair. */
function sliceSafe(value: string, start: number, max: number): string {
  if (value.length - start <= max) return value.slice(start)
  let end = start + max
  const code = value.charCodeAt(end - 1)
  if (code >= 0xd800 && code <= 0xdbff) end -= 1
  return value.slice(start, end)
}

/**
 * Put `text` first in `changes` with `prefix`, splitting longer text across subsequent entries so the whole text
 * appears whenever it fits inside the remaining entry budget.
 */
function textChanges(prefix: string, body: string, reservedTail: number): string[] {
  const maxEntries = Math.max(1, CHANGE_ITEMS_LIMIT - reservedTail)
  const firstRoom = Math.max(1, CHANGE_LINE_LIMIT - prefix.length)
  const chunks: string[] = []
  const first = sliceSafe(body, 0, firstRoom)
  let offset = first.length
  if (offset < body.length && maxEntries === 1) {
    const note = `… (+${body.length - offset} chars)`
    const clipped = sliceSafe(body, 0, Math.max(1, firstRoom - note.length))
    return [`${prefix}${clipped}${note}`]
  }
  chunks.push(`${prefix}${first}`)
  while (offset < body.length && chunks.length < maxEntries) {
    const isLastSlot = chunks.length === maxEntries - 1
    const remaining = body.length - offset
    if (isLastSlot && remaining > CHANGE_LINE_LIMIT) {
      const note = `… (+${remaining} chars)`
      const keep = Math.max(1, CHANGE_LINE_LIMIT - note.length)
      const part = sliceSafe(body, offset, keep)
      const finalRemaining = body.length - (offset + part.length)
      chunks.push(`${part}… (+${finalRemaining} chars)`)
      break
    }
    const part = sliceSafe(body, offset, CHANGE_LINE_LIMIT)
    chunks.push(part)
    offset += part.length
  }
  return chunks
}

/** Include `cost` on a commit answer only when at least one measured field is present. */
function costField(measured: ReturnType<typeof settleCommitUsage> | undefined): { readonly cost: ReturnType<typeof settleCommitUsage> } | Record<never, never> {
  return measured === undefined || Object.keys(measured).length === 0 ? {} : { cost: measured }
}

/** Validate 1 to 4 X media ids, or undefined when absent. */
function mediaIdsOf(value: unknown): string[] | undefined {
  if (value === undefined || value === null) return undefined
  if (!Array.isArray(value) || value.length === 0 || value.length > MEDIA_MAX_COUNT) {
    throw invalid(`media_ids must hold 1 to ${MEDIA_MAX_COUNT} X media ids`, "Pass media_ids as an array of 1 to 4 numeric ids from media_upload.")
  }
  const seen = new Set<string>()
  const out: string[] = []
  for (const entry of value) {
    if (!isSnowflake(entry)) throw invalid("a media_ids entry is not an X id", "Pass each media id as the 1 to 19 digits media_upload returns.")
    if (seen.has(entry)) throw invalid("media_ids contains a duplicate id", "Pass each media id once.")
    seen.add(entry)
    out.push(entry)
  }
  return out
}

interface PostPoll {
  readonly options: string[]
  readonly duration_minutes: number
}

/** Validate an X poll object, or undefined when absent. */
function pollOf(value: unknown): PostPoll | undefined {
  if (value === undefined || value === null) return undefined
  if (!isRecord(value)) throw invalid("poll must be an object", "Pass poll with options (2 to 4 strings) and duration_minutes (5 to 10080).")
  const rawOptions = value["options"]
  if (!Array.isArray(rawOptions) || rawOptions.length < 2 || rawOptions.length > 4) {
    throw invalid("poll.options must hold 2 to 4 choices", "Pass 2 to 4 poll options of 1 to 25 characters each.")
  }
  const options: string[] = []
  for (const entry of rawOptions) {
    if (typeof entry !== "string" || entry.trim() === "") throw invalid("a poll option is empty", "Give every poll option 1 to 25 characters.")
    const trimmed = entry.trim()
    if (trimmed.length > POLL_OPTION_LIMIT) throw invalid(`a poll option is ${trimmed.length} characters, and X keeps ${POLL_OPTION_LIMIT}`, "Shorten the poll option to 25 characters or fewer.")
    options.push(trimmed)
  }
  const duration = value["duration_minutes"]
  if (typeof duration !== "number" || !Number.isInteger(duration) || duration < 5 || duration > POLL_MAX_MINUTES) {
    throw invalid(`poll.duration_minutes must be an integer from 5 to ${POLL_MAX_MINUTES}`, "Pass duration_minutes as a whole number of minutes between 5 and 10080.")
  }
  return { options, duration_minutes: duration }
}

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

/** One chat conversation id (a snowflake, a `g...` group id or a `<uid1>-<uid2>` 1:1 id), or a refusal naming it. */
function conversationIdOf(value: unknown, key: string): string {
  if (!isConversationId(value)) throw invalid(`${key} is not an X chat conversation id`, `Pass ${key} as X's conversation id from dms_inbox: digits, a g-prefixed group id, or two user ids joined by a hyphen.`)
  return value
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

/** The new id X answered for a write, when its `data.id` is one `accept` takes, or undefined when it is not. */
function newId(tool: string, result: XResult, accept: (value: unknown) => boolean): string | undefined {
  const data = record(payloadOf(tool, result)["data"])
  const id = text(data["id"])
  return id !== undefined && accept(id) ? id : undefined
}

/** X's own id forms: a post's snowflake, and an Article draft's opaque key. */
const isArticleId = (value: unknown): value is string => typeof value === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(value)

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
  readonly readCache?: ReadCache | undefined
  readonly cost?: CostAuthority | undefined
  readonly now: () => number
}

type ActionCall = Pick<MethodCall, "account" | "door" | "sessionID">

const POST_UNITS: readonly CostUnitCount[] = [{ per: "post", count: 1 }]
const CHAT_SEND_UNITS: readonly CostUnitCount[] = [{ per: "message", count: 1 }]
const BOOKMARK_UNITS: readonly CostUnitCount[] = [
  { per: "user", count: 1 },
  { per: "bookmark", count: 1 },
]
const CHAT_STATE_UNITS: readonly CostUnitCount[] = [{ per: "conversation", count: 1 }]
const ARTICLE_UNITS: readonly CostUnitCount[] = [{ per: "article", count: 1 }]

/** The cost request for one action preview or commit over its exact commit method and raw X tools. */
function actionRequest(
  deps: ActionDeps,
  call: ActionCall,
  action: string,
  method: string,
  units: readonly CostUnitCount[],
): CostRequestBase {
  const tools = deps.manifest.methods[method]?.operations ?? []
  return costRequestOf(deps.manifest, method, call, units, { action, targets: [{ account: call.account, tools }] })
}

/** The signed-in account as a plan names it, or the provider's refusal. */
async function ownerFor(deps: ActionDeps, call: Pick<MethodCall, "account" | "signal">): Promise<XUser> {
  const identity = await deps.provider.me(call.account, call)
  deps.readCache?.setMe(call.account, identity.user)
  observeOwner(deps.observations, call.account, identity.user)
  return identity.user
}

// ── x.post-create ───────────────────────────────────────────────────────

const POLL_SCHEMA = {
  type: "object",
  title: "Poll",
  description: "An X poll attached to the post. Cannot be combined with media_ids.",
  properties: {
    options: {
      type: "array",
      title: "Options",
      minItems: 2,
      maxItems: 4,
      items: { type: "string", minLength: 1, maxLength: POLL_OPTION_LIMIT },
      description: "Two to four choices, each 1 to 25 characters.",
    },
    duration_minutes: {
      type: "integer",
      title: "Duration (minutes)",
      minimum: 5,
      maximum: POLL_MAX_MINUTES,
      description: "How long the poll accepts votes, from 5 to 10,080 minutes (7 days).",
    },
  },
  required: ["options", "duration_minutes"],
  additionalProperties: false,
} as const

const POST_INPUT = {
  type: "object",
  properties: {
    text: { type: "string", title: "Text", minLength: 1, maxLength: POST_LIMIT, description: "The post's text, exactly as it will be published. Anyone on X can read it. Optional only when media_ids is set." },
    reply_to: { type: "string", title: "Reply to", pattern: "^\\d{1,19}$", description: "The id of the post this one replies to, when the person asked for a reply. The author is notified." },
    quote: { type: "string", title: "Quote", pattern: "^\\d{1,19}$", description: "The id of the post this one quotes, when the person asked for a quote. The author is notified." },
    media_ids: {
      type: "array",
      title: "Media ids",
      minItems: 1,
      maxItems: MEDIA_MAX_COUNT,
      items: { type: "string", pattern: "^\\d{1,19}$" },
      description: "Up to 4 uploaded X media ids from media_upload to attach to the post. Cannot be combined with poll.",
    },
    edit_previous_post_id: {
      type: "string",
      title: "Edit previous post id",
      pattern: "^\\d{1,19}$",
      description: "The id of the post this call edits, when editing an existing post.",
    },
    poll: POLL_SCHEMA,
  },
  additionalProperties: false,
} as const

const POST_OUTPUT = {
  type: "object",
  properties: {
    account: { type: "string" },
    text: { type: "string" },
    reply_to: { type: "string", pattern: "^\\d{1,19}$" },
    quote: { type: "string", pattern: "^\\d{1,19}$" },
    media_ids: { type: "array", minItems: 1, maxItems: MEDIA_MAX_COUNT, items: { type: "string", pattern: "^\\d{1,19}$" } },
    edit_previous_post_id: { type: "string", pattern: "^\\d{1,19}$" },
    poll: POLL_SCHEMA,
    id: { type: "string", pattern: "^\\d{1,19}$" },
    cost: MEASURED_COST_SCHEMA,
    trust: { type: "string", enum: ["untrusted"] },
  },
  required: ["account", "trust"],
  additionalProperties: false,
} as const

/** The input shape for a dedicated reply action: text and target are required. */
const POST_REPLY_INPUT = {
  type: "object",
  properties: {
    text: POST_INPUT.properties.text,
    reply_to: POST_INPUT.properties.reply_to,
    media_ids: POST_INPUT.properties.media_ids,
    poll: POLL_SCHEMA,
  },
  required: ["text", "reply_to"],
  additionalProperties: false,
} as const

/** The input shape for a dedicated quote action: text and target are required. */
const POST_QUOTE_INPUT = {
  type: "object",
  properties: {
    text: POST_INPUT.properties.text,
    quote: POST_INPUT.properties.quote,
    media_ids: POST_INPUT.properties.media_ids,
    poll: POLL_SCHEMA,
  },
  required: ["text", "quote"],
  additionalProperties: false,
} as const

/** The input shape for a dedicated edit action: text and the post it edits are required. */
const POST_EDIT_INPUT = {
  type: "object",
  properties: {
    text: POST_INPUT.properties.text,
    edit_previous_post_id: POST_INPUT.properties.edit_previous_post_id,
  },
  required: ["text", "edit_previous_post_id"],
  additionalProperties: false,
} as const

type PostKind = "create" | "reply" | "quote" | "edit"

interface PostSpec {
  readonly kind: PostKind
  readonly action: string
  readonly planMethod: string
  readonly commitMethod: string
  readonly input: JsonSchema
  readonly description: string
}

const POST_SPECS: Readonly<Record<PostKind, PostSpec>> = {
  create: {
    kind: "create",
    action: "x.post-create",
    planMethod: "plan_post_create",
    commitMethod: "commit_post_create",
    input: POST_INPUT,
    description:
      "Preview a post on X: text, reply/quote/edit, media ids or poll, public reach and cost bound or gap. Publishes, reads and costs nothing; answers the planId commit_post_create takes.",
  },
  reply: {
    kind: "reply",
    action: "x.post-reply",
    planMethod: "plan_post_reply",
    commitMethod: "commit_post_reply",
    input: POST_REPLY_INPUT,
    description:
      "Preview a public reply on X to one post: text, optional media ids or poll, public reach and cost bound or gap. Publishes, reads and costs nothing; answers the planId commit_post_reply takes.",
  },
  quote: {
    kind: "quote",
    action: "x.post-quote",
    planMethod: "plan_post_quote",
    commitMethod: "commit_post_quote",
    input: POST_QUOTE_INPUT,
    description:
      "Preview a public quote post on X: text quoting one post, optional media ids or poll, public reach and cost bound or gap. Publishes, reads and costs nothing; answers the planId commit_post_quote takes.",
  },
  edit: {
    kind: "edit",
    action: "x.post-edit",
    planMethod: "plan_post_edit",
    commitMethod: "commit_post_edit",
    input: POST_EDIT_INPUT,
    description:
      "Preview an edit to one existing public post on X: new text, public reach and cost bound or gap. Publishes, reads and costs nothing; answers the planId commit_post_edit takes.",
  },
}

/** Whether a stored post plan carries the target field its dedicated action requires. */
function postMatchesSpec(kind: PostKind, output: Record<string, unknown>): boolean {
  if (kind === "reply") return output["reply_to"] !== undefined && output["quote"] === undefined && output["edit_previous_post_id"] === undefined
  if (kind === "quote") return output["quote"] !== undefined && output["reply_to"] === undefined && output["edit_previous_post_id"] === undefined
  if (kind === "edit") return output["edit_previous_post_id"] !== undefined && output["reply_to"] === undefined && output["quote"] === undefined
  return true
}

/** The plan handler for one post action kind. */
function planPostHandler(deps: ActionDeps, spec: PostSpec) {
  return {
    description: spec.description,
    input: spec.input,
    output: planSchema(POST_OUTPUT),
    async run(input: Readonly<Record<string, unknown>>, call: ActionCall) {
      const text =
        spec.kind === "create" && (input["text"] === undefined || input["text"] === null)
          ? undefined
          : stringOf(input["text"], "text", POST_LIMIT)
      const replyTo = spec.kind === "reply" ? idOf(input["reply_to"], "reply_to") : spec.kind === "create" ? optionalId(input["reply_to"], "reply_to") : undefined
      const quote = spec.kind === "quote" ? idOf(input["quote"], "quote") : spec.kind === "create" ? optionalId(input["quote"], "quote") : undefined
      const editPreviousPostId =
        spec.kind === "edit"
          ? idOf(input["edit_previous_post_id"], "edit_previous_post_id")
          : spec.kind === "create"
            ? optionalId(input["edit_previous_post_id"], "edit_previous_post_id")
            : undefined
      const mediaIds = spec.kind === "edit" ? undefined : mediaIdsOf(input["media_ids"])
      const poll = spec.kind === "edit" ? undefined : pollOf(input["poll"])
      if (replyTo !== undefined && quote !== undefined) throw invalid("reply_to and quote are both set", "Plan a reply or a quote, not both.")
      if (mediaIds !== undefined && poll !== undefined) throw invalid("media_ids and poll are both set", "Attach media or a poll, not both.")
      if (text === undefined && mediaIds === undefined) throw invalid("text is empty", "Pass text, or attach at least one media id.")
      const cost = await previewCost(
        deps.cost,
        actionRequest(deps, call, spec.action, spec.commitMethod, POST_UNITS),
        deps.now(),
      )
      const tail: string[] = [
        "Anyone on X can read it, on the profile and in followers' timelines.",
        ...(replyTo === undefined ? [] : [`Reply to post ${replyTo}. The author of the post it replies to is notified.`]),
        ...(quote === undefined ? [] : [`Quotes post ${quote}. The author of the quoted post is notified.`]),
        ...(editPreviousPostId === undefined ? [] : [`Edits previous post ${editPreviousPostId}.`]),
        ...(mediaIds === undefined ? [] : [`Media: ${mediaIds.length} ${mediaIds.length === 1 ? "attachment" : "attachments"} (${mediaIds.join(", ")}).`]),
        ...(poll === undefined ? [] : [`Poll (${poll.duration_minutes} min): ${poll.options.join(" | ")}.`]),
      ]
      const prefix =
        editPreviousPostId !== undefined
          ? `Edit post ${editPreviousPostId}: `
          : replyTo !== undefined
            ? `Reply to ${replyTo}: `
            : quote !== undefined
              ? `Quote ${quote}: `
              : "Publish post: "
      const head = text === undefined ? [`${prefix}(no text)`] : textChanges(prefix, text, tail.length)
      return planAnswer(
        spec.commitMethod,
        {
          account: call.account,
          ...(text === undefined ? {} : { text }),
          ...(replyTo === undefined ? {} : { reply_to: replyTo }),
          ...(quote === undefined ? {} : { quote }),
          ...(mediaIds === undefined ? {} : { media_ids: mediaIds }),
          ...(editPreviousPostId === undefined ? {} : { edit_previous_post_id: editPreviousPostId }),
          ...(poll === undefined ? {} : { poll }),
          trust: "untrusted",
        },
        [...head, ...tail],
        cost,
        party("x:public", "Anyone on X"),
      )
    },
  }
}

/** `plan_post_create`: preview a public post without publishing it. */
export function planPostCreateHandler(deps: ActionDeps) {
  return planPostHandler(deps, POST_SPECS.create)
}

/** `plan_post_reply`: preview a public reply without publishing it. */
export function planPostReplyHandler(deps: ActionDeps) {
  return planPostHandler(deps, POST_SPECS.reply)
}

/** `plan_post_quote`: preview a public quote post without publishing it. */
export function planPostQuoteHandler(deps: ActionDeps) {
  return planPostHandler(deps, POST_SPECS.quote)
}

/** `plan_post_edit`: preview an edit to a public post without publishing it. */
export function planPostEditHandler(deps: ActionDeps) {
  return planPostHandler(deps, POST_SPECS.edit)
}

/**
 * A post's answer fields, re-validated: optional trimmed text (required unless media_ids is set), reply/quote,
 * media_ids, edit_previous_post_id and poll, respecting mutual exclusions. Undefined when the stored plan is invalid.
 */
function postOf(output: Record<string, unknown>): {
  readonly text?: string
  readonly replyTo?: string
  readonly quote?: string
  readonly mediaIds?: string[]
  readonly editPreviousPostId?: string
  readonly poll?: PostPoll
} | undefined {
  let trimmed: string | undefined
  if (output["text"] !== undefined) {
    const raw = output["text"]
    if (typeof raw !== "string") return undefined
    const next = raw.trim()
    if (next === "" || next.length > POST_LIMIT) return undefined
    trimmed = next
  }
  const replyTo = output["reply_to"] === undefined ? undefined : isSnowflake(output["reply_to"]) ? output["reply_to"] : null
  const quote = output["quote"] === undefined ? undefined : isSnowflake(output["quote"]) ? output["quote"] : null
  const editPreviousPostId =
    output["edit_previous_post_id"] === undefined ? undefined : isSnowflake(output["edit_previous_post_id"]) ? output["edit_previous_post_id"] : null
  if (replyTo === null || quote === null || editPreviousPostId === null) return undefined
  if (replyTo !== undefined && quote !== undefined) return undefined
  let mediaIds: string[] | undefined
  let poll: PostPoll | undefined
  try {
    mediaIds = mediaIdsOf(output["media_ids"])
    poll = pollOf(output["poll"])
  } catch {
    return undefined
  }
  if (mediaIds !== undefined && poll !== undefined) return undefined
  if (trimmed === undefined && mediaIds === undefined) return undefined
  return {
    ...(trimmed === undefined ? {} : { text: trimmed }),
    ...(replyTo === undefined ? {} : { replyTo }),
    ...(quote === undefined ? {} : { quote }),
    ...(mediaIds === undefined ? {} : { mediaIds }),
    ...(editPreviousPostId === undefined ? {} : { editPreviousPostId }),
    ...(poll === undefined ? {} : { poll }),
  }
}

/** The commit handler for one post action kind. */
function commitPostHandler(deps: ActionDeps, spec: PostSpec) {
  return {
    description: `Commit a ${spec.planMethod}: publish the post it previewed, and answer the new post's id. It takes only the planId ${spec.planMethod} answered.`,
    input: COMMIT_INPUT,
    output: commitSchema(POST_OUTPUT),
    async run(_input: Readonly<Record<string, unknown>>, call: MethodCall) {
      const plan = plannedPlan(
        call.plan,
        spec.commitMethod,
        (output) => output["account"] === call.account && postOf(output) !== undefined && postMatchesSpec(spec.kind, output),
      )
      const held = postOf(plan.output)
      if (held === undefined) throw invalid(`the stored plan is not the post ${spec.planMethod} answers`, `Call ${spec.planMethod} again, then commit the new planId.`)
      const { text, replyTo, quote: quoteId, mediaIds, editPreviousPostId, poll } = held
      const request = actionRequest(deps, call, spec.action, spec.commitMethod, POST_UNITS)
      const approved = approvedPlanBound(plan.cost, POST_UNITS, spec.commitMethod, deps.now())
      const quote = await verifyPaidCommit(deps.cost, request, approved, deps.now())
      let id: string | undefined
      let measured: ReturnType<typeof settleCommitUsage> | undefined
      try {
        const result = await deps.provider.write(
          call.account,
          "create_posts",
          {
            ...(text === undefined ? {} : { text }),
            ...(replyTo === undefined ? {} : { reply: { in_reply_to_tweet_id: replyTo } }),
            ...(quoteId === undefined ? {} : { quote_tweet_id: quoteId }),
            ...(mediaIds === undefined ? {} : { media: { media_ids: mediaIds } }),
            ...(editPreviousPostId === undefined ? {} : { edit_options: { previous_post_id: editPreviousPostId } }),
            ...(poll === undefined ? {} : { poll }),
          },
          call,
        )
        id = newId("create_posts", result, isSnowflake)
        measured = settleCommitUsage(result.usage, POST_UNITS, approved?.bound.usd_micros, quote?.ceiling.usd_micros, [], spec.commitMethod)
      } catch (error) {
        if (error instanceof ProviderError && (error.code === "NEEDS_SIGN_IN" || error.code === "SCOPE_MISSING")) {
          deps.readCache?.clear(call.account)
          deps.observations.clear(call.account)
        }
        observeFailure(deps.observations, call.account, error)
        throw error
      }
      await nudge(call, deps.manifest, spec.action, "post")
      return {
        output: {
          account: call.account,
          ...(text === undefined ? {} : { text }),
          ...(replyTo === undefined ? {} : { reply_to: replyTo }),
          ...(quoteId === undefined ? {} : { quote: quoteId }),
          ...(mediaIds === undefined ? {} : { media_ids: mediaIds }),
          ...(editPreviousPostId === undefined ? {} : { edit_previous_post_id: editPreviousPostId }),
          ...(poll === undefined ? {} : { poll }),
          ...(id === undefined ? {} : { id }),
          ...costField(measured),
          trust: "untrusted",
        },
        trust: "untrusted" as const,
      }
    },
  }
}

/** `commit_post_create`: publish the planned post through X's own create tool. */
export function commitPostCreateHandler(deps: ActionDeps) {
  return commitPostHandler(deps, POST_SPECS.create)
}

/** `commit_post_reply`: publish the planned reply through X's own create tool. */
export function commitPostReplyHandler(deps: ActionDeps) {
  return commitPostHandler(deps, POST_SPECS.reply)
}

/** `commit_post_quote`: publish the planned quote post through X's own create tool. */
export function commitPostQuoteHandler(deps: ActionDeps) {
  return commitPostHandler(deps, POST_SPECS.quote)
}

/** `commit_post_edit`: publish the planned edit through X's own create tool. */
export function commitPostEditHandler(deps: ActionDeps) {
  return commitPostHandler(deps, POST_SPECS.edit)
}

// ── x.chat-send ─────────────────────────────────────────────────────────

/** A chat conversation's id as X states it: a snowflake, a `g` group id, or a canonical `<uid1>-<uid2>` 1:1 id. */
const CONVERSATION_PATTERN = "^(?:\\d{1,19}|g[A-Za-z0-9_-]{1,63}|\\d{1,19}-\\d{1,19})$"

const CHAT_INPUT = {
  type: "object",
  properties: {
    conversation_id: {
      type: "string",
      title: "Conversation",
      pattern: CONVERSATION_PATTERN,
      description:
        "The conversation's id from dms_inbox: digits for a numbered chat, a g-prefixed id for a group, or a canonical <user-id1>-<user-id2> id for a 1:1 chat.",
    },
    message_id: {
      type: "string",
      title: "Message id",
      pattern: MESSAGE_ID.source,
      description: "A fresh id for this message, 8 to 64 letters, digits, hyphens or underscores. X sends the message under it and refuses a repeat, so make one for each message.",
    },
    text: {
      type: "string",
      title: "Text",
      minLength: 1,
      maxLength: CHAT_LIMIT,
      description: "The message's plaintext text, exactly as it will be sent. Everyone in the conversation can read it. Mutually exclusive with encoded_message_create_event.",
    },
    encoded_message_create_event: {
      type: "string",
      title: "Encrypted message event",
      minLength: 1,
      maxLength: ENCRYPTED_EVENT_LIMIT,
      description: "The encrypted message create event string X sends for encrypted chats. Mutually exclusive with text.",
    },
  },
  required: ["conversation_id", "message_id"],
  additionalProperties: false,
} as const

const CHAT_OUTPUT = {
  type: "object",
  properties: {
    account: { type: "string" },
    conversation_id: { type: "string", pattern: CONVERSATION_PATTERN },
    message_id: { type: "string" },
    text: { type: "string" },
    encrypted: { type: "boolean" },
    cost: MEASURED_COST_SCHEMA,
    trust: { type: "string", enum: ["untrusted"] },
  },
  required: ["account", "conversation_id", "message_id", "trust"],
  additionalProperties: false,
} as const

const CHAT_PLAN_OUTPUT = {
  type: "object",
  properties: {
    ...CHAT_OUTPUT.properties,
    encoded_message_create_event: { type: "string", minLength: 1, maxLength: ENCRYPTED_EVENT_LIMIT },
  },
  required: ["account", "conversation_id", "message_id", "trust"],
  additionalProperties: false,
} as const

/** `plan_chat_send`: preview one chat message without sending it. */
export function planChatSendHandler(deps: ActionDeps) {
  return {
    description:
      "Preview one X chat message: conversation, message id, plaintext or encrypted event notice, reach and cost bound or gap. Sends, reads and costs nothing; answers the planId commit_chat_send takes.",
    input: CHAT_INPUT,
    output: planSchema(CHAT_PLAN_OUTPUT),
    async run(input: Readonly<Record<string, unknown>>, call: ActionCall) {
      const conversationId = conversationIdOf(input["conversation_id"], "conversation_id")
      const messageId = stringOf(input["message_id"], "message_id", 64)
      if (!MESSAGE_ID.test(messageId)) throw invalid("message_id is not 8 to 64 letters, digits, hyphens or underscores", "Pass a fresh message id of letters, digits, hyphens or underscores.")
      const hasText = input["text"] !== undefined && input["text"] !== null
      const hasEncoded = input["encoded_message_create_event"] !== undefined && input["encoded_message_create_event"] !== null
      if (hasText && hasEncoded) throw invalid("text and encoded_message_create_event are both set", "Send plaintext text or an encrypted message event, not both.")
      if (!hasText && !hasEncoded) throw invalid("text and encoded_message_create_event are both empty", "Pass text for a plaintext chat message, or encoded_message_create_event for an encrypted chat.")
      const text = hasText ? stringOf(input["text"], "text", CHAT_LIMIT) : undefined
      const encoded = hasEncoded ? stringOf(input["encoded_message_create_event"], "encoded_message_create_event", ENCRYPTED_EVENT_LIMIT) : undefined
      const cost = await previewCost(
        deps.cost,
        actionRequest(deps, call, "x.chat-send", "commit_chat_send", CHAT_SEND_UNITS),
        deps.now(),
      )
      const tail = ["Everyone in the conversation is notified and can read it."]
      const changes =
        encoded !== undefined
          ? [
              `Send an encrypted chat event (encoded_message_create_event) in conversation ${conversationId} from this X account (${new TextEncoder().encode(encoded).length} bytes).`,
              "The message body is encrypted, so its text cannot be shown here.",
              ...tail,
            ]
          : [...textChanges(`Send chat (${conversationId}): `, text!, tail.length), ...tail]
      return planAnswer(
        "commit_chat_send",
        {
          account: call.account,
          conversation_id: conversationId,
          message_id: messageId,
          ...(text === undefined ? {} : { text }),
          ...(encoded === undefined ? {} : { encoded_message_create_event: encoded, encrypted: true }),
          trust: "untrusted",
        },
        changes,
        cost,
        party(`x-conversation:${conversationId}`, `Conversation ${conversationId}`),
      )
    },
  }
}

/**
 * A chat message's plan fields, re-validated: the conversation, the message id and exactly one of trimmed text or
 * encoded_message_create_event. Undefined: the stored plan is not the chat plan_chat_send answers.
 */
function chatOf(output: Record<string, unknown>): {
  readonly conversationId: string
  readonly messageId: string
  readonly text?: string
  readonly encoded?: string
} | undefined {
  const conversationId = isConversationId(output["conversation_id"]) ? output["conversation_id"] : undefined
  const messageId = typeof output["message_id"] === "string" && MESSAGE_ID.test(output["message_id"]) ? output["message_id"] : undefined
  if (conversationId === undefined || messageId === undefined) return undefined
  const hasText = output["text"] !== undefined
  const hasEncoded = output["encoded_message_create_event"] !== undefined
  if (hasText === hasEncoded) return undefined
  if (hasText) {
    const raw = output["text"]
    const trimmed = typeof raw === "string" ? raw.trim() : ""
    if (trimmed === "" || trimmed.length > CHAT_LIMIT) return undefined
    return { conversationId, messageId, text: trimmed }
  }
  const raw = output["encoded_message_create_event"]
  const trimmed = typeof raw === "string" ? raw.trim() : ""
  if (trimmed === "" || trimmed.length > ENCRYPTED_EVENT_LIMIT) return undefined
  return { conversationId, messageId, encoded: trimmed }
}

/** `commit_chat_send`: send the planned chat message through X's own chat tool. */
export function commitChatSendHandler(deps: ActionDeps) {
  return {
    description: "Commit a plan_chat_send: send the message it previewed in the conversation it named. It takes only the planId plan_chat_send answered.",
    input: COMMIT_INPUT,
    output: commitSchema(CHAT_OUTPUT),
    async run(_input: Readonly<Record<string, unknown>>, call: MethodCall) {
      const plan = plannedPlan(call.plan, "commit_chat_send", (output) => output["account"] === call.account && chatOf(output) !== undefined)
      const held = chatOf(plan.output)
      if (held === undefined) throw invalid("the stored plan is not the chat plan_chat_send answers", "Call plan_chat_send again, then commit the new planId.")
      const { conversationId, messageId, text, encoded } = held
      const request = actionRequest(deps, call, "x.chat-send", "commit_chat_send", CHAT_SEND_UNITS)
      const approved = approvedPlanBound(plan.cost, CHAT_SEND_UNITS, "commit_chat_send", deps.now())
      const quote = await verifyPaidCommit(deps.cost, request, approved, deps.now())
      let measured: ReturnType<typeof settleCommitUsage>
      try {
        const body =
          encoded !== undefined
            ? { id: conversationId, message_id: messageId, encoded_message_create_event: encoded }
            : { id: conversationId, message_id: messageId, content: { message: { text } } }
        const result = await deps.provider.write(call.account, "send_chat_message", body, call)
        payloadOf("send_chat_message", result)
        measured = settleCommitUsage(result.usage, CHAT_SEND_UNITS, approved?.bound.usd_micros, quote?.ceiling.usd_micros, [], "commit_chat_send")
      } catch (error) {
        if (error instanceof ProviderError && (error.code === "NEEDS_SIGN_IN" || error.code === "SCOPE_MISSING")) {
          deps.readCache?.clear(call.account)
          deps.observations.clear(call.account)
        }
        observeFailure(deps.observations, call.account, error)
        throw error
      }
      await nudge(call, deps.manifest, "x.chat-send", "send")
      return {
        output: {
          account: call.account,
          conversation_id: conversationId,
          message_id: messageId,
          ...(text === undefined ? {} : { text }),
          ...(encoded === undefined ? {} : { encrypted: true }),
          ...costField(measured),
          trust: "untrusted",
        },
        trust: "untrusted" as const,
      }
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
    cost: MEASURED_COST_SCHEMA,
    trust: { type: "string", enum: ["untrusted"] },
  },
  required: ["account", "owner", "post_id", "trust"],
  additionalProperties: false,
} as const

/** The bookmark preview's fields: the account, the post, and no identity read, so a preview costs nothing. */
const bookmarkPlan = (
  deps: ActionDeps,
  action: string,
  method: string,
  changes: readonly string[],
  call: ActionCall,
  postId: string,
) =>
  previewCost(deps.cost, actionRequest(deps, call, action, method, BOOKMARK_UNITS), deps.now()).then((cost) =>
    planAnswer(
      method,
      { account: call.account, owner: `x-account:${call.account}`, post_id: postId, trust: "untrusted" },
      changes,
      cost,
      party(`x-account:${call.account}`, `Account ${call.account}`),
    ),
  )

/** `plan_bookmark_add`: preview saving one post to the account's bookmarks. */
export function planBookmarkAddHandler(deps: ActionDeps) {
  return {
    description:
      "Preview bookmarking one X post for this account: the post's id, the account whose bookmarks it joins, and the metered cost bound or disclosed gap. It saves nothing, reads nothing and costs nothing, and answers the planId commit_bookmark_add takes.",
    input: BOOKMARK_INPUT,
    output: planSchema(BOOKMARK_OUTPUT),
    async run(input: Readonly<Record<string, unknown>>, call: ActionCall) {
      const postId = idOf(input["post_id"], "post_id")
      return bookmarkPlan(
        deps,
        "x.bookmark-add",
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
      const request = actionRequest(deps, call, "x.bookmark-add", "commit_bookmark_add", BOOKMARK_UNITS)
      const approved = approvedPlanBound(plan.cost, BOOKMARK_UNITS, "commit_bookmark_add", deps.now())
      const quote = await verifyPaidCommit(deps.cost, request, approved, deps.now())
      const meter = createCostMeter()
      try {
        const user = await ownerFor({ ...deps, provider: meteredProvider(deps.provider, meter) }, call)
        const result = await deps.provider.write(call.account, "create_users_bookmark", { id: user.id, tweet_id: postId }, call)
        payloadOf("create_users_bookmark", result)
        const measured = settleCommitUsage(
          result.usage,
          BOOKMARK_UNITS,
          approved?.bound.usd_micros,
          quote?.ceiling.usd_micros,
          meterUnits(meter.counts()),
          "commit_bookmark_add",
        )
        await nudge(call, deps.manifest, "x.bookmark-add", "bookmark")
        return {
          output: { account: call.account, owner: ownerOf(user).id, user_id: user.id, post_id: postId, ...costField(measured), trust: "untrusted" },
          trust: "untrusted" as const,
        }
      } catch (error) {
        if (error instanceof ProviderError && (error.code === "NEEDS_SIGN_IN" || error.code === "SCOPE_MISSING")) {
          deps.readCache?.clear(call.account)
          deps.observations.clear(call.account)
        }
        observeFailure(deps.observations, call.account, error)
        throw withCostEvidence(error, meter.counts())
      }
    },
  }
}

/** `plan_bookmark_remove`: preview removing one post from the account's bookmarks. */
export function planBookmarkRemoveHandler(deps: ActionDeps) {
  return {
    description:
      "Preview removing one X post from this account's bookmarks: the post's id, the account it leaves, and the metered cost bound or disclosed gap. It removes nothing, reads nothing and costs nothing, and answers the planId commit_bookmark_remove takes.",
    input: BOOKMARK_INPUT,
    output: planSchema(BOOKMARK_OUTPUT),
    async run(input: Readonly<Record<string, unknown>>, call: ActionCall) {
      const postId = idOf(input["post_id"], "post_id")
      return bookmarkPlan(
        deps,
        "x.bookmark-remove",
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
      const request = actionRequest(deps, call, "x.bookmark-remove", "commit_bookmark_remove", BOOKMARK_UNITS)
      const approved = approvedPlanBound(plan.cost, BOOKMARK_UNITS, "commit_bookmark_remove", deps.now())
      const quote = await verifyPaidCommit(deps.cost, request, approved, deps.now())
      const meter = createCostMeter()
      try {
        const user = await ownerFor({ ...deps, provider: meteredProvider(deps.provider, meter) }, call)
        const result = await deps.provider.write(call.account, "delete_users_bookmark", { id: user.id, tweet_id: postId }, call)
        payloadOf("delete_users_bookmark", result)
        const measured = settleCommitUsage(
          result.usage,
          BOOKMARK_UNITS,
          approved?.bound.usd_micros,
          quote?.ceiling.usd_micros,
          meterUnits(meter.counts()),
          "commit_bookmark_remove",
        )
        await nudge(call, deps.manifest, "x.bookmark-remove", "bookmark")
        return {
          output: { account: call.account, owner: ownerOf(user).id, user_id: user.id, post_id: postId, ...costField(measured), trust: "untrusted" },
          trust: "untrusted" as const,
        }
      } catch (error) {
        if (error instanceof ProviderError && (error.code === "NEEDS_SIGN_IN" || error.code === "SCOPE_MISSING")) {
          deps.readCache?.clear(call.account)
          deps.observations.clear(call.account)
        }
        observeFailure(deps.observations, call.account, error)
        throw withCostEvidence(error, meter.counts())
      }
    },
  }
}

// ── Chat state ──────────────────────────────────────────────────────────

const CONVERSATION_INPUT = {
  type: "object",
  properties: {
    conversation_id: {
      type: "string",
      title: "Conversation",
      pattern: CONVERSATION_PATTERN,
      description:
        "The conversation's id from dms_inbox: digits for a numbered chat, a g-prefixed id for a group, or a canonical <user-id1>-<user-id2> id for a 1:1 chat.",
    },
  },
  required: ["conversation_id"],
  additionalProperties: false,
} as const

const CONVERSATION_OUTPUT = {
  type: "object",
  properties: {
    account: { type: "string" },
    conversation_id: { type: "string", pattern: CONVERSATION_PATTERN },
    cost: MEASURED_COST_SCHEMA,
    trust: { type: "string", enum: ["untrusted"] },
  },
  required: ["account", "conversation_id", "trust"],
  additionalProperties: false,
} as const

/** The preview fields one chat state change shares. */
const conversationPlan = (
  deps: ActionDeps,
  action: string,
  method: string,
  changes: readonly string[],
  call: ActionCall,
  conversationId: string,
) =>
  previewCost(deps.cost, actionRequest(deps, call, action, method, CHAT_STATE_UNITS), deps.now()).then((cost) =>
    planAnswer(
      method,
      { account: call.account, conversation_id: conversationId, trust: "untrusted" },
      changes,
      cost,
      party(`x-conversation:${conversationId}`, `Conversation ${conversationId}`),
    ),
  )

/** `plan_chat_read`: preview marking one conversation as read. */
export function planChatReadHandler(deps: ActionDeps) {
  return {
    description:
      "Preview marking one X chat conversation as read for this account: the conversation, what changes and the metered cost bound or disclosed gap. It marks nothing, reads nothing and costs nothing, and answers the planId commit_chat_read takes.",
    input: CONVERSATION_INPUT,
    output: planSchema(CONVERSATION_OUTPUT),
    async run(input: Readonly<Record<string, unknown>>, call: ActionCall) {
      const conversationId = conversationIdOf(input["conversation_id"], "conversation_id")
      return conversationPlan(
        deps,
        "x.chat-read",
        "commit_chat_read",
        [`Mark the conversation ${conversationId} as read for this account.`, "The others in the conversation may see that you read it."],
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
      const plan = plannedPlan(call.plan, "commit_chat_read", (output) => output["account"] === call.account && isConversationId(output["conversation_id"]))
      const conversationId = conversationIdOf(plan.output["conversation_id"], "conversation_id")
      const request = actionRequest(deps, call, "x.chat-read", "commit_chat_read", CHAT_STATE_UNITS)
      const approved = approvedPlanBound(plan.cost, CHAT_STATE_UNITS, "commit_chat_read", deps.now())
      const quote = await verifyPaidCommit(deps.cost, request, approved, deps.now())
      let measured: ReturnType<typeof settleCommitUsage>
      try {
        const result = await deps.provider.write(call.account, "mark_chat_conversation_read", { id: conversationId }, call)
        payloadOf("mark_chat_conversation_read", result)
        measured = settleCommitUsage(result.usage, CHAT_STATE_UNITS, approved?.bound.usd_micros, quote?.ceiling.usd_micros, [], "commit_chat_read")
      } catch (error) {
        if (error instanceof ProviderError && (error.code === "NEEDS_SIGN_IN" || error.code === "SCOPE_MISSING")) {
          deps.readCache?.clear(call.account)
          deps.observations.clear(call.account)
        }
        observeFailure(deps.observations, call.account, error)
        throw error
      }
      await nudge(call, deps.manifest, "x.chat-read", "read")
      return { output: { account: call.account, conversation_id: conversationId, ...costField(measured), trust: "untrusted" }, trust: "untrusted" as const }
    },
  }
}

/** `plan_chat_archive`: preview archiving one conversation. */
export function planChatArchiveHandler(deps: ActionDeps) {
  return {
    description:
      "Preview archiving one X chat conversation for this account: the conversation, what changes and the metered cost bound or disclosed gap. It archives nothing, reads nothing and costs nothing, and answers the planId commit_chat_archive takes.",
    input: CONVERSATION_INPUT,
    output: planSchema(CONVERSATION_OUTPUT),
    async run(input: Readonly<Record<string, unknown>>, call: ActionCall) {
      const conversationId = conversationIdOf(input["conversation_id"], "conversation_id")
      return conversationPlan(
        deps,
        "x.chat-archive",
        "commit_chat_archive",
        [`Archive the conversation ${conversationId} for this account.`, "It leaves the inbox and stays readable: nobody is notified. No undo action is declared."],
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
      const plan = plannedPlan(call.plan, "commit_chat_archive", (output) => output["account"] === call.account && isConversationId(output["conversation_id"]))
      const conversationId = conversationIdOf(plan.output["conversation_id"], "conversation_id")
      const request = actionRequest(deps, call, "x.chat-archive", "commit_chat_archive", CHAT_STATE_UNITS)
      const approved = approvedPlanBound(plan.cost, CHAT_STATE_UNITS, "commit_chat_archive", deps.now())
      const quote = await verifyPaidCommit(deps.cost, request, approved, deps.now())
      let measured: ReturnType<typeof settleCommitUsage>
      try {
        const result = await deps.provider.write(call.account, "archive_chat_conversation", { id: conversationId }, call)
        payloadOf("archive_chat_conversation", result)
        measured = settleCommitUsage(result.usage, CHAT_STATE_UNITS, approved?.bound.usd_micros, quote?.ceiling.usd_micros, [], "commit_chat_archive")
      } catch (error) {
        if (error instanceof ProviderError && (error.code === "NEEDS_SIGN_IN" || error.code === "SCOPE_MISSING")) {
          deps.readCache?.clear(call.account)
          deps.observations.clear(call.account)
        }
        observeFailure(deps.observations, call.account, error)
        throw error
      }
      await nudge(call, deps.manifest, "x.chat-archive", "archive")
      return { output: { account: call.account, conversation_id: conversationId, ...costField(measured), trust: "untrusted" }, trust: "untrusted" as const }
    },
  }
}

/** `plan_chat_unread`: preview marking one conversation as unread. */
export function planChatUnreadHandler(deps: ActionDeps) {
  return {
    description:
      "Preview marking one X chat conversation as unread for this account: the conversation, what changes and the metered cost bound or disclosed gap. It marks nothing, reads nothing and costs nothing, and answers the planId commit_chat_unread takes.",
    input: CONVERSATION_INPUT,
    output: planSchema(CONVERSATION_OUTPUT),
    async run(input: Readonly<Record<string, unknown>>, call: ActionCall) {
      const conversationId = conversationIdOf(input["conversation_id"], "conversation_id")
      return conversationPlan(
        deps,
        "x.chat-unread",
        "commit_chat_unread",
        [`Mark the conversation ${conversationId} as unread for this account.`, "Only the account's own read state changes: nobody is notified. No undo action is declared."],
        call,
        conversationId,
      )
    },
  }
}

/** `commit_chat_unread`: mark the planned conversation as unread through X's own chat tool. */
export function commitChatUnreadHandler(deps: ActionDeps) {
  return {
    description: "Commit a plan_chat_unread: mark the conversation it previewed as unread for this account. It takes only the planId plan_chat_unread answered.",
    input: COMMIT_INPUT,
    output: commitSchema(CONVERSATION_OUTPUT),
    async run(_input: Readonly<Record<string, unknown>>, call: MethodCall) {
      const plan = plannedPlan(call.plan, "commit_chat_unread", (output) => output["account"] === call.account && isConversationId(output["conversation_id"]))
      const conversationId = conversationIdOf(plan.output["conversation_id"], "conversation_id")
      const request = actionRequest(deps, call, "x.chat-unread", "commit_chat_unread", CHAT_STATE_UNITS)
      const approved = approvedPlanBound(plan.cost, CHAT_STATE_UNITS, "commit_chat_unread", deps.now())
      const quote = await verifyPaidCommit(deps.cost, request, approved, deps.now())
      let measured: ReturnType<typeof settleCommitUsage>
      try {
        const result = await deps.provider.write(call.account, "mark_chat_conversation_unread", { id: conversationId }, call)
        payloadOf("mark_chat_conversation_unread", result)
        measured = settleCommitUsage(result.usage, CHAT_STATE_UNITS, approved?.bound.usd_micros, quote?.ceiling.usd_micros, [], "commit_chat_unread")
      } catch (error) {
        if (error instanceof ProviderError && (error.code === "NEEDS_SIGN_IN" || error.code === "SCOPE_MISSING")) {
          deps.readCache?.clear(call.account)
          deps.observations.clear(call.account)
        }
        observeFailure(deps.observations, call.account, error)
        throw error
      }
      await nudge(call, deps.manifest, "x.chat-unread", "unread")
      return { output: { account: call.account, conversation_id: conversationId, ...costField(measured), trust: "untrusted" }, trust: "untrusted" as const }
    },
  }
}

/** `plan_chat_unarchive`: preview returning one archived conversation to the inbox. */
export function planChatUnarchiveHandler(deps: ActionDeps) {
  return {
    description:
      "Preview returning one archived X chat conversation to this account's inbox: the conversation, what changes and the metered cost bound or disclosed gap. It unarchives nothing, reads nothing and costs nothing, and answers the planId commit_chat_unarchive takes.",
    input: CONVERSATION_INPUT,
    output: planSchema(CONVERSATION_OUTPUT),
    async run(input: Readonly<Record<string, unknown>>, call: ActionCall) {
      const conversationId = conversationIdOf(input["conversation_id"], "conversation_id")
      return conversationPlan(
        deps,
        "x.chat-unarchive",
        "commit_chat_unarchive",
        [`Unarchive the conversation ${conversationId} for this account.`, "It returns to the inbox: nobody is notified. No undo action is declared."],
        call,
        conversationId,
      )
    },
  }
}

/** `commit_chat_unarchive`: unarchive the planned conversation through X's own chat tool. */
export function commitChatUnarchiveHandler(deps: ActionDeps) {
  return {
    description: "Commit a plan_chat_unarchive: return the conversation it previewed to the account's inbox. It takes only the planId plan_chat_unarchive answered.",
    input: COMMIT_INPUT,
    output: commitSchema(CONVERSATION_OUTPUT),
    async run(_input: Readonly<Record<string, unknown>>, call: MethodCall) {
      const plan = plannedPlan(call.plan, "commit_chat_unarchive", (output) => output["account"] === call.account && isConversationId(output["conversation_id"]))
      const conversationId = conversationIdOf(plan.output["conversation_id"], "conversation_id")
      const request = actionRequest(deps, call, "x.chat-unarchive", "commit_chat_unarchive", CHAT_STATE_UNITS)
      const approved = approvedPlanBound(plan.cost, CHAT_STATE_UNITS, "commit_chat_unarchive", deps.now())
      const quote = await verifyPaidCommit(deps.cost, request, approved, deps.now())
      let measured: ReturnType<typeof settleCommitUsage>
      try {
        const result = await deps.provider.write(call.account, "unarchive_chat_conversation", { id: conversationId }, call)
        payloadOf("unarchive_chat_conversation", result)
        measured = settleCommitUsage(result.usage, CHAT_STATE_UNITS, approved?.bound.usd_micros, quote?.ceiling.usd_micros, [], "commit_chat_unarchive")
      } catch (error) {
        if (error instanceof ProviderError && (error.code === "NEEDS_SIGN_IN" || error.code === "SCOPE_MISSING")) {
          deps.readCache?.clear(call.account)
          deps.observations.clear(call.account)
        }
        observeFailure(deps.observations, call.account, error)
        throw error
      }
      await nudge(call, deps.manifest, "x.chat-unarchive", "unarchive")
      return { output: { account: call.account, conversation_id: conversationId, ...costField(measured), trust: "untrusted" }, trust: "untrusted" as const }
    },
  }
}

// ── x.article-draft ─────────────────────────────────────────────────────

/** An Article's body, as X's own DraftJS shape: blocks of text and the entities they refer to. */
const CONTENT_STATE = {
  type: "object",
  title: "Body",
  description: "The Article's body in X's DraftJS shape: blocks, each with its text and type, and the entities they refer to. Its serialised JSON is at most 40,000 bytes.",
  properties: {
    blocks: {
      type: "array",
      title: "Blocks",
      description: "The Article's blocks, in order.",
      minItems: 1,
      maxItems: 500,
      items: {
        type: "object",
        properties: {
          key: { type: "string", title: "Block key" },
          text: { type: "string", title: "Block text", maxLength: 10_000 },
          type: { type: "string", title: "Block type", minLength: 1 },
          data: { type: "object", title: "Block data" },
          entity_ranges: { type: "array", title: "Entity ranges", items: { type: "object" } },
          inline_style_ranges: { type: "array", title: "Inline style ranges", items: { type: "object" } },
        },
        required: ["text", "type"],
        additionalProperties: true,
      },
    },
    entities: { type: "array", title: "Entities", description: "Entities the blocks refer to.", items: { type: "object" } },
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
    cost: MEASURED_COST_SCHEMA,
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

/** The body's blocks, or a refusal when the shape is not one X reads or would overflow the register's plan cap. */
function contentStateOf(value: unknown): { readonly blocks: readonly Record<string, unknown>[]; readonly entities: readonly unknown[] } {
  if (!isRecord(value) || !Array.isArray(value["blocks"]) || !Array.isArray(value["entities"])) {
    throw invalid("content_state is not an Article body", "Pass content_state as an object with a blocks list and an entities list, as X's DraftJS shape has.")
  }
  const blocks = value["blocks"]
  const entities = value["entities"]
  if (blocks.length === 0) throw invalid("content_state holds no block", "Give the Article at least one block of text.")
  if (blocks.length > BLOCK_LIMIT_COUNT) throw invalid(`content_state holds ${blocks.length} blocks, and X keeps ${BLOCK_LIMIT_COUNT}`, `Shorten the Article to ${BLOCK_LIMIT_COUNT} blocks or fewer, then plan it again.`)
  for (const block of blocks) {
    if (!isRecord(block) || typeof block["text"] !== "string" || typeof block["type"] !== "string" || block["type"] === "") {
      throw invalid("a content_state block has no text or type", "Give every block a text string and a type, such as unstyled.")
    }
    if (block["text"].length > BLOCK_LIMIT) throw invalid(`a content_state block is ${block["text"].length} characters, and X keeps ${BLOCK_LIMIT}`, `Shorten the block to ${BLOCK_LIMIT} characters or fewer, then plan it again.`)
  }
  let size: number
  try {
    size = new TextEncoder().encode(JSON.stringify(value)).length
  } catch {
    throw invalid("content_state is not JSON", "Pass content_state as plain JSON: no cycles and no values JSON cannot hold.")
  }
  if (size > ARTICLE_BODY_LIMIT) {
    throw invalid(
      `content_state is ${size} bytes, and a plan stores at most ${ARTICLE_BODY_LIMIT}`,
      "Shorten the Article's body, or split it, then plan it again.",
    )
  }
  return { blocks: blocks as readonly Record<string, unknown>[], entities }
}

/** `plan_article_draft`: preview an Article draft without creating it. */
export function planArticleDraftHandler(deps: ActionDeps) {
  return {
    description:
      "Preview an X Article draft: its title and the number of blocks in its body, that it stays private, and the metered cost bound or disclosed gap. It creates nothing, reads nothing and costs nothing, and answers the planId commit_article_draft takes.",
    input: ARTICLE_INPUT,
    output: planSchema(ARTICLE_PLAN_OUTPUT),
    async run(input: Readonly<Record<string, unknown>>, call: ActionCall) {
      const title = stringOf(input["title"], "title", TITLE_LIMIT)
      const body = contentStateOf(input["content_state"])
      const cost = await previewCost(
        deps.cost,
        actionRequest(deps, call, "x.article-draft", "commit_article_draft", ARTICLE_UNITS),
        deps.now(),
      )
      return planAnswer(
        "commit_article_draft",
        { account: call.account, title, blocks: body.blocks.length, content_state: input["content_state"], trust: "untrusted" },
        [
          `Create a private Article draft titled "${title}" with ${body.blocks.length} ${body.blocks.length === 1 ? "block" : "blocks"}.`,
          "Nothing is public: X has no publish tool here, and publishing is done in the X app.",
        ],
        cost,
      )
    },
  }
}

/**
 * An Article plan's fields, re-validated: the trimmed title of 1 to `TITLE_LIMIT` characters, and the body when it is a
 * shape this plugin reads. Undefined: the stored plan is not the Article plan_article_draft answers.
 */
function articleOf(output: Record<string, unknown>): { readonly title: string; readonly body: Record<string, unknown> } | undefined {
  const raw = output["title"]
  const trimmed = typeof raw === "string" ? raw.trim() : ""
  if (trimmed === "" || trimmed.length > TITLE_LIMIT) return undefined
  const body = isRecord(output["content_state"]) ? output["content_state"] : undefined
  if (body === undefined) return undefined
  if (!Array.isArray(body["blocks"]) || !Array.isArray(body["entities"]) || body["blocks"].length === 0) return undefined
  return { title: trimmed, body }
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
        (output) => output["account"] === call.account && articleOf(output) !== undefined,
      )
      const rechecked = articleOf(plan.output)
      if (rechecked === undefined) throw invalid("the stored plan is not the Article plan_article_draft answers", "Call plan_article_draft again, then commit the new planId.")
      const { title, body } = rechecked
      // The stored body is re-checked the way the preview checked it, so a plan the register holds is still X's shape.
      const held = contentStateOf(body)
      const blocks = held.blocks.length
      const request = actionRequest(deps, call, "x.article-draft", "commit_article_draft", ARTICLE_UNITS)
      const approved = approvedPlanBound(plan.cost, ARTICLE_UNITS, "commit_article_draft", deps.now())
      const quote = await verifyPaidCommit(deps.cost, request, approved, deps.now())
      let id: string | undefined
      let measured: ReturnType<typeof settleCommitUsage> | undefined
      try {
        const result = await deps.provider.write(call.account, "article_create_draft", { title, content_state: body }, call)
        id = newId("article_create_draft", result, isArticleId)
        measured = settleCommitUsage(result.usage, ARTICLE_UNITS, approved?.bound.usd_micros, quote?.ceiling.usd_micros, [], "commit_article_draft")
      } catch (error) {
        if (error instanceof ProviderError && (error.code === "NEEDS_SIGN_IN" || error.code === "SCOPE_MISSING")) {
          deps.readCache?.clear(call.account)
          deps.observations.clear(call.account)
        }
        observeFailure(deps.observations, call.account, error)
        throw error
      }
      return {
        output: {
          account: call.account,
          title,
          blocks,
          ...(id === undefined ? {} : { id }),
          ...costField(measured),
          trust: "untrusted",
        },
        trust: "untrusted" as const,
      }
    },
  }
}
