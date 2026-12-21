// `dms_inbox`: the account's chat conversations as the contract's `inbox` snapshot.
//
// A dashboard reads this through the `x.dms` source, and an agent may read the same snapshot directly. One billed
// `get_chat_conversations` read answers the conversations, newest change first; each item is one conversation, named
// by its id and its last change. The answer stays inside the source's 64 KB, so a page of conversations is capped
// rather than truncated by the consumer.
import { TRUST } from "@we-the-rebel-alliance/plugin-contract/events"
import type { JsonSchema } from "@we-the-rebel-alliance/plugin-contract/manifest"
import { outputValidator } from "@we-the-rebel-alliance/plugin-contract/outputs"
import type { Observations } from "../accounts.js"
import type { Provider } from "../provider/index.js"
import { DMS } from "../provider/index.js"
import { costUnits, observeFailure } from "./shared.js"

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

/** When a conversation last changed, on the ISO form the inbox output keeps. */
const freshAt = (conversation: { readonly updated?: string }, asOf: string): string =>
  conversation.updated === undefined ? asOf : new Date(Date.parse(conversation.updated)).toISOString()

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
        const page = await deps.provider.conversations(
          call.account,
          { max_results: LIMIT, "chat_conversation.fields": "id,created_at,updated_at", "user.fields": "username,name" },
          call,
        )
        const asOf = new Date(deps.now()).toISOString()
        const items = page.conversations.slice(0, LIMIT).map((conversation) => ({
          id: conversation.id,
          title: conversation.title ?? `Conversation ${conversation.id}`,
          at: freshAt(conversation, asOf),
          ...(conversation.unread === undefined ? {} : { count: conversation.unread }),
          ...(conversation.unread === undefined || conversation.unread === 0 ? {} : { important: true }),
        }))
        const counted = page.conversations.length > 0 && page.conversations.every((conversation) => conversation.unread !== undefined)
        const unread = counted ? page.conversations.reduce((total, conversation) => total + (conversation.unread ?? 0), 0) : null
        return {
          account: call.account,
          data: { unread, unit: "conversations", label: "Chat", items },
          asOf,
          cost: costUnits({ posts: 0, authors: 0, users: 0, conversations: page.conversations_read }),
          trust: TRUST,
        }
      } catch (error) {
        observeFailure(deps.observations, call.account, error)
        throw error
      }
    },
  }
}
