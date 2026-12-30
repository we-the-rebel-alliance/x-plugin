// `dms_inbox`: the account's chat conversations as the contract's `inbox` snapshot.
//
// A dashboard reads this through the `x.dms` source, and an agent may read the same snapshot directly. One metered
// `get_chat_conversations` read answers the conversations, newest change first; each item is one conversation, named
// by its id and its last change. The answer stays inside the source's 64 KB, so a page of conversations is capped
// rather than truncated by the consumer.
import { TRUST, secretKinds } from "@we-the-rebel-alliance/plugin-contract/events"
import type { JsonSchema, Manifest } from "@we-the-rebel-alliance/plugin-contract/manifest"
import { outputValidator } from "@we-the-rebel-alliance/plugin-contract/outputs"
import { refusal, RegisterError, type MethodCall } from "@we-the-rebel-alliance/plugin-contract/register"
import type { Observations } from "../accounts.js"
import type { ReadCache } from "../provider/cache.js"
import { ProviderError } from "../provider/errors.js"
import type { Provider } from "../provider/index.js"
import { DMS } from "../provider/index.js"
import { beginPaidRead, costRequestOf, settleReadCounts, type CostAuthority, type CostUnitCount } from "./paid.js"
import { createCostMeter, meteredProvider, observeFailure, oneLine, withCostEvidence } from "./shared.js"

const INBOX = outputValidator("inbox")?.jsonSchema()
if (INBOX === undefined) throw new Error("the contract has no inbox output")

/** The snapshot envelope the consumer checks: the account, the inbox data, the read's moment and the trust mark. */
const SNAPSHOT: JsonSchema = {
  type: "object",
  properties: {
    account: { type: "string" },
    data: INBOX,
    asOf: { type: "string" },
    cost: { type: "object" },
    trust: { type: "string", const: TRUST },
  },
  required: ["account", "data", "asOf", "trust"],
  additionalProperties: false,
}

/** The input: the source this snapshot belongs to. The register adds `account`. */
const INPUT: JsonSchema = {
  type: "object",
  properties: {
    source: { type: "string", const: DMS, description: "The source to read; only dms." },
  },
  additionalProperties: false,
}

const DESCRIPTION =
  "List this X account's chat conversations as an inbox snapshot: each conversation's id, last change and unread " +
  "state, newest first. One metered conversations read follows the generated access rules, reports cost.units measured counts with " +
  "no invented price, and reads no message text."

/** The snapshot takes only its fixed source. It has no cursor, window, scope or page parameter. */
function checkedInput(input: unknown): void {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    throw new RegisterError(refusal("INPUT_INVALID", "the dms_inbox input must be an object", 'Pass {"source":"dms"}, or leave the input empty.'))
  }
  const record = input as Record<string, unknown>
  const unknown = Object.keys(record).filter((key) => key !== "source")
  if (unknown.length > 0) {
    throw new RegisterError(
      refusal("INPUT_INVALID", `the dms_inbox input carries ${unknown.join(", ")}, which the snapshot does not accept`, 'Pass only {"source":"dms"}; the snapshot takes no cursor, window, scope, limit or page parameter.'),
    )
  }
  if (record["source"] !== undefined && record["source"] !== DMS) {
    throw new RegisterError(refusal("INPUT_INVALID", `the dms_inbox source must be "${DMS}"`, `Set source to "${DMS}", or leave it out.`))
  }
}

/** The most conversations one snapshot lists: inside the inbox output's own bound of 30 and its 64 KB cap. */
const LIMIT = 25
/** The most bytes the whole snapshot may take: the source's declared `maxBytes`, the host's RPC cap. */
const MAX_BYTES = 65_536
/** The most characters an item's title keeps: the inbox output's own bound. */
const TITLE_MAX = 120

/** The fields the read asks for: the id, the two timestamps, the unread count, the group's name and the 1:1/group type. */
const FIELDS = {
  max_results: LIMIT,
  "chat_conversation.fields": ["id", "created_at", "updated_at", "unread", "group_name", "type"],
  "user.fields": ["username", "name"],
  expansions: ["participant_ids"],
} as const

/** One line of at most `max` characters, its control characters flattened and ending in `…`, never splitting a pair. */
function inboxLine(text: string, max: number): string {
  const clean = oneLine(text, max)
  return clean === "" ? "Conversation" : clean
}

/** Whether a title or an id holds a credential: an item that does is dropped rather than listed. */
const holdsSecret = (value: string): boolean => secretKinds(value).length > 0

/** When a conversation last changed, on the ISO form the inbox output keeps. */
const freshAt = (conversation: { readonly updated?: string }, asOf: string): string =>
  conversation.updated === undefined ? asOf : new Date(Date.parse(conversation.updated)).toISOString()

/** One inbox item, once its title is flattened and bounded and its text is known to hold no credential. */
interface InboxItem {
  readonly id: string
  readonly title: string
  readonly at: string
  readonly count?: number
  readonly important?: boolean
}

/** The bytes a value's JSON takes, or Infinity when it cannot be serialised. */
function bytesOf(value: unknown): number {
  try {
    const text = JSON.stringify(value)
    return text === undefined ? Number.POSITIVE_INFINITY : new TextEncoder().encode(text).length
  } catch {
    return Number.POSITIVE_INFINITY
  }
}

interface DmsInboxDeps {
  readonly manifest: Manifest
  readonly provider: Provider
  readonly observations: Observations
  readonly readCache?: ReadCache | undefined
  readonly cost?: CostAuthority | undefined
  readonly now: () => number
}

/** `dms_inbox`: the account's chat conversations as an `inbox` snapshot. */
export function dmsInboxHandler(deps: DmsInboxDeps) {
  return {
    description: DESCRIPTION,
    input: INPUT,
    output: SNAPSHOT,
    async run(
      input: Readonly<Record<string, unknown>>,
      call: Pick<MethodCall, "account" | "door" | "sessionID" | "signal">,
    ) {
      checkedInput(input)
      call.signal.throwIfAborted()
      const units: readonly CostUnitCount[] = [{ per: "conversation", count: LIMIT }]
      await beginPaidRead(deps.cost, costRequestOf(deps.manifest, "dms_inbox", call, units), deps.now())
      const meter = createCostMeter()
      const provider = meteredProvider(deps.provider, meter)
      try {
        const page = await provider.conversations(call.account, FIELDS, call)
        const measured = settleReadCounts(meter.counts(), units, "dms_inbox")
        const asOf = new Date(deps.now()).toISOString()
        const listed = page.conversations.slice(0, LIMIT)
        const sliced = page.conversations.length > LIMIT
        // An item whose title or id holds a credential is dropped, and the unread total is no longer known either.
        const items: InboxItem[] = listed.flatMap((conversation) => {
          const title = inboxLine(conversation.title ?? `Conversation ${conversation.id}`, TITLE_MAX)
          if (holdsSecret(conversation.id) || holdsSecret(title)) return []
          return [
            {
              id: conversation.id,
              title,
              at: freshAt(conversation, asOf),
              ...(conversation.unread === true ? { important: true } : {}),
            },
          ]
        })
        const dropped = sliced || items.length !== listed.length
        const counted = !dropped && listed.length > 0 && listed.every((conversation) => conversation.unread !== undefined)
        const unread = counted ? listed.filter((conversation) => conversation.unread === true).length : null
        const cost = { units: measured }
        // The whole envelope, not only `data`, stays inside the source's cap: an item is dropped until it fits, and a
        // snapshot that dropped one cannot claim the full count.
        const answer = (chosen: readonly InboxItem[], total: number | null) => ({
          account: call.account,
          data: { unread: total, unit: "conversations", label: "Chat", items: chosen },
          asOf,
          cost,
          trust: TRUST,
        })
        let kept = items
        while (kept.length > 0 && bytesOf(answer(kept, unread)) > MAX_BYTES) kept = kept.slice(0, kept.length - 1)
        const complete = kept.length === items.length && !dropped
        return answer(kept, complete ? unread : null)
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
