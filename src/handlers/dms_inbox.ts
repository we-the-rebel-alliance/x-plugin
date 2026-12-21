// `dms_inbox`: the account's chat conversations as the contract's `inbox` snapshot.
//
// A dashboard reads this through the `x.dms` source, and an agent may read the same snapshot directly. One billed
// `get_chat_conversations` read answers the conversations, newest change first; each item is one conversation, named
// by its id and its last change. The answer stays inside the source's 64 KB, so a page of conversations is capped
// rather than truncated by the consumer.
import { TRUST, secretKinds } from "@we-the-rebel-alliance/plugin-contract/events"
import type { JsonSchema } from "@we-the-rebel-alliance/plugin-contract/manifest"
import { outputValidator } from "@we-the-rebel-alliance/plugin-contract/outputs"
import type { Observations } from "../accounts.js"
import type { Provider } from "../provider/index.js"
import { DMS } from "../provider/index.js"
import { costUnits, observeFailure, oneLine } from "./shared.js"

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
  "count, newest change first. It makes one billed conversations read and reads no message. It answers the `inbox` " +
  "snapshot a collector binds to."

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

/** The bytes a value's JSON takes, or Infinity when it cannot be serialized. */
function bytesOf(value: unknown): number {
  try {
    const text = JSON.stringify(value)
    return text === undefined ? Number.POSITIVE_INFINITY : new TextEncoder().encode(text).length
  } catch {
    return Number.POSITIVE_INFINITY
  }
}

interface DmsInboxDeps {
  readonly provider: Provider
  readonly observations: Observations
  readonly now: () => number
}

/** `dms_inbox`: the account's chat conversations as an `inbox` snapshot. */
export function dmsInboxHandler(deps: DmsInboxDeps) {
  return {
    description: DESCRIPTION,
    input: INPUT,
    output: SNAPSHOT,
    async run(_input: Readonly<Record<string, unknown>>, call: { readonly account: string; readonly signal: AbortSignal }) {
      try {
        const page = await deps.provider.conversations(call.account, FIELDS, call)
        const asOf = new Date(deps.now()).toISOString()
        const listed = page.conversations.slice(0, LIMIT)
        // An item whose title or id holds a credential is dropped, and its count is no longer known either.
        const items: InboxItem[] = listed.flatMap((conversation) => {
          const title = inboxLine(conversation.title ?? `Conversation ${conversation.id}`, TITLE_MAX)
          if (holdsSecret(conversation.id) || holdsSecret(title)) return []
          return [
            {
              id: conversation.id,
              title,
              at: freshAt(conversation, asOf),
              ...(conversation.unread === undefined ? {} : { count: conversation.unread }),
              ...(conversation.unread === undefined || conversation.unread === 0 ? {} : { important: true }),
            },
          ]
        })
        const dropped = items.length !== listed.length
        const counted = !dropped && listed.length > 0 && listed.every((conversation) => conversation.unread !== undefined)
        const unread = counted ? listed.reduce((total, conversation) => total + (conversation.unread ?? 0), 0) : null
        const cost = costUnits({ posts: 0, authors: 0, users: 0, conversations: page.conversations_read })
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
        observeFailure(deps.observations, call.account, error)
        throw error
      }
    },
  }
}
