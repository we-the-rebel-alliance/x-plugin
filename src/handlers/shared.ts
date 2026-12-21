// What the plugin's own methods share: an empty input, the owner a probe and a page name, and the observation a
// provider failure leaves for status.
import { redactReason } from "@we-the-rebel-alliance/plugin-contract/accounts"
import { TRUST } from "@we-the-rebel-alliance/plugin-contract/events"
import type { Owner } from "@we-the-rebel-alliance/plugin-contract/manifest"
import { refusal, RegisterError } from "@we-the-rebel-alliance/plugin-contract/register"
import type { Observations } from "../accounts.js"
import { ProviderError } from "../provider/errors.js"
import type { XUser } from "../provider/parse.js"

/** An input that takes nothing. */
export const EMPTY = { type: "object", properties: {}, additionalProperties: false } as const

/** One line of at most `max` characters, ending in `…`, never splitting a surrogate pair. */
export function oneLine(text: string, max: number): string {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: a provider's text is untrusted, and its control characters are what this flattens
  const clean = text.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim()
  if (clean.length <= max) return clean
  let end = max - 1
  const code = clean.charCodeAt(end - 1)
  if (code >= 0xd800 && code <= 0xdbff) end -= 1
  return `${clean.slice(0, end)}…`
}

/** The owner a page and a probe name: `x:@handle`, labelled with the person's name when X returns one. */
export function ownerOf(user: XUser): Owner {
  return {
    id: `x:@${user.username.toLowerCase()}`,
    label: oneLine(user.name === undefined ? `@${user.username}` : `${user.name} (@${user.username})`, 200),
  }
}

/** Remember a provider failure for status: a refused credential is `needs_sign_in`, anything else is `error`. */
export function observeFailure(observations: Observations, alias: string, error: unknown): void {
  if (!(error instanceof ProviderError)) return
  const reason = redactReason(error.what)
  observations.setFailure(alias, error.code === "NEEDS_SIGN_IN" ? "needs_sign_in" : "error", reason)
}

/** Remember a successful identity read: the owner, and no outstanding failure. */
export function observeOwner(observations: Observations, alias: string, user: XUser): void {
  observations.setOwner(alias, ownerOf(user))
  observations.setReady(alias)
}

/** The contract's cost for one page or probe: the counts X returned, per its price units. */
export function costUnits(counts: { readonly posts: number; readonly authors: number; readonly users: number; readonly conversations?: number }): { units: { per: string; count: number }[] } {
  return {
    units: [
      ...(counts.posts > 0 ? [{ per: "post", count: counts.posts }] : []),
      ...(counts.authors > 0 ? [{ per: "author", count: counts.authors }] : []),
      ...(counts.users > 0 ? [{ per: "user", count: counts.users }] : []),
      ...((counts.conversations ?? 0) > 0 ? [{ per: "conversation", count: counts.conversations ?? 0 }] : []),
    ],
  }
}

// ── Actions ─────────────────────────────────────────────────────────────

/** A plan answer's shape: the method that commits it, the preview's output, and the confirm fields §8 names. */
interface PlanAnswer {
  readonly method: string
  readonly output: Record<string, unknown>
  readonly reaches?: readonly { readonly id: string; readonly label?: string }[]
  readonly changes?: readonly string[]
  readonly cost?: string
  readonly trust: typeof TRUST
}

/** One confirm field a preview names: who a change reaches. */
const PARTY_SCHEMA = {
  type: "object",
  properties: { id: { type: "string", minLength: 1, maxLength: 320 }, label: { type: "string", maxLength: 200 } },
  required: ["id"],
  additionalProperties: false,
} as const

/** The confirm fields every preview carries, beside its own output. */
export const PLAN_FIELDS = {
  reaches: { type: "array", minItems: 1, maxItems: 20, items: PARTY_SCHEMA },
  changes: { type: "array", maxItems: 20, items: { type: "string", minLength: 1, maxLength: 500 } },
  cost: { type: "string" },
  trust: { type: "string", enum: [TRUST] },
} as const

/** A plan's answer as the commit handler receives it, or PLAN_INVALID: a plan another method answered is never committed. */
export function plannedPlan(value: unknown, method: string, shape: (output: Record<string, unknown>) => boolean): PlanAnswer {
  const plan = typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
  const output = typeof plan["output"] === "object" && plan["output"] !== null && !Array.isArray(plan["output"]) ? (plan["output"] as Record<string, unknown>) : {}
  const refuse = () =>
    new RegisterError(refusal("PLAN_INVALID", `the stored plan is not the preview plan_${method} answered`, `Call plan_${method} again, then commit the new planId.`))
  if (plan["method"] !== method || !shape(output)) throw refuse()
  const reaches = Array.isArray(plan["reaches"]) ? (plan["reaches"] as readonly { readonly id: string }[]) : undefined
  const changes = Array.isArray(plan["changes"]) ? (plan["changes"] as readonly string[]) : undefined
  const cost = typeof plan["cost"] === "string" ? plan["cost"] : undefined
  return {
    method,
    output,
    ...(reaches === undefined ? {} : { reaches }),
    ...(changes === undefined ? {} : { changes }),
    ...(cost === undefined ? {} : { cost }),
    trust: TRUST,
  }
}

/** The plan answer, with the confirm fields a preview carries; `reaches` is left out when a change reaches nobody. */
export function planAnswer(
  method: string,
  output: Record<string, unknown>,
  changes: readonly string[],
  cost: string,
  reaches?: readonly { readonly id: string; readonly label?: string }[],
): PlanAnswer {
  return { method, output, ...(reaches === undefined || reaches.length === 0 ? {} : { reaches }), changes, cost, trust: TRUST }
}

/** A post id or a chat conversation id: X's snowflake form, 1 to 19 digits. */
const SNOWFLAKE = /^\d{1,19}$/
/** Whether `value` is an X snowflake id. */
export const isSnowflake = (value: unknown): value is string => typeof value === "string" && SNOWFLAKE.test(value)

/**
 * A chat conversation id, in the three forms X uses: a numeric snowflake, a group id (`g` then its body), or a
 * canonical 1:1 id, its two user ids joined by a hyphen.
 */
const CONVERSATION_ID = /^(?:\d{1,19}|g[A-Za-z0-9_-]{1,63}|\d{1,19}-\d{1,19})$/
/** Whether `value` is a chat conversation id in one of the three forms X uses. */
export const isConversationId = (value: unknown): value is string => typeof value === "string" && CONVERSATION_ID.test(value)

/** A refusal for an input this plugin will not pass to X. */
export const inputInvalid = (what: string, next: string): RegisterError => new RegisterError(refusal("INPUT_INVALID", what, next))
