// `trends_list`: X's trends for a WOEID as the contract's `list` snapshot.
//
// A dashboard reads this through the `x.trends` source, and an agent may read the same snapshot directly. One metered
// `get_trends_by_woeid` read answers the topics, worldwide by default (WOEID 1). The answer stays inside the source's
// 64 KB, so the list is capped rather than truncated by the consumer.
import { TRUST, secretKinds } from "@we-the-rebel-alliance/plugin-contract/events"
import type { JsonSchema, Manifest } from "@we-the-rebel-alliance/plugin-contract/manifest"
import { outputValidator } from "@we-the-rebel-alliance/plugin-contract/outputs"
import { refusal, RegisterError, type MethodCall } from "@we-the-rebel-alliance/plugin-contract/register"
import type { Observations } from "../accounts.js"
import type { ReadCache } from "../provider/cache.js"
import { ProviderError } from "../provider/errors.js"
import { TRENDS, type Provider } from "../provider/index.js"
import { beginPaidRead, costRequestOf, settleReadCounts, type CostAuthority, type CostUnitCount } from "./paid.js"
import { createCostMeter, meteredProvider, observeFailure, oneLine, withCostEvidence } from "./shared.js"

const LIST = outputValidator("list")?.jsonSchema()
if (LIST === undefined) throw new Error("the contract has no list output")

/** The snapshot envelope the consumer checks: the account, the list data, the read's moment and the trust mark. */
const SNAPSHOT: JsonSchema = {
  type: "object",
  properties: {
    account: { type: "string" },
    data: LIST,
    asOf: { type: "string" },
    cost: { type: "object" },
    trust: { type: "string", const: TRUST },
  },
  required: ["account", "data", "asOf", "trust"],
  additionalProperties: false,
}

/** The input: the source this snapshot belongs to and an optional numeric WOEID. The register adds `account`. */
const INPUT: JsonSchema = {
  type: "object",
  properties: {
    source: { type: "string", const: TRENDS, description: "The source to read; only trends." },
    woeid: { type: "integer", minimum: 1, maximum: 1_000_000_000, description: "The numeric WOEID to read; 1 is worldwide and the default." },
  },
  additionalProperties: false,
}

const DESCRIPTION =
  "List X trends for a numeric WOEID (1 is worldwide) as a list snapshot: each topic's name. One metered trends read " +
  "reports cost.units measured counts with no invented price, and topic names are untrusted data."

/** The most trends one snapshot lists: the list output's own bound of 50 and its 64 KB cap. */
const LIMIT = 50
/** The most bytes the whole snapshot may take: the source's declared `maxBytes`. */
const MAX_BYTES = 65_536
/** The text, note and id maxima the list output keeps. */
const TEXT_MAX = 200
const ID_MAX = 128

/** Whether a value holds a credential: an item that does is dropped rather than listed. */
const holdsSecret = (value: string): boolean => secretKinds(value).length > 0

/** The bytes a value's JSON takes, or Infinity when it cannot be serialised. */
function bytesOf(value: unknown): number {
  try {
    const text = JSON.stringify(value)
    return text === undefined ? Number.POSITIVE_INFINITY : new TextEncoder().encode(text).length
  } catch {
    return Number.POSITIVE_INFINITY
  }
}

interface TrendsListDeps {
  readonly manifest: Manifest
  readonly provider: Provider
  readonly observations: Observations
  readonly readCache?: ReadCache | undefined
  readonly cost?: CostAuthority | undefined
  readonly now: () => number
}

/** Check the fixed source and optional numeric WOEID. Returns the WOEID. */
function checkedInput(input: Readonly<Record<string, unknown>>): number {
  const unknown = Object.keys(input).filter((key) => key !== "source" && key !== "woeid")
  if (unknown.length > 0) {
    throw new RegisterError(
      refusal("INPUT_INVALID", `the trends_list input carries ${unknown.join(", ")}, which the snapshot does not accept`, 'Pass only {"source":"trends"} and optionally woeid.'),
    )
  }
  if (input["source"] !== undefined && input["source"] !== TRENDS) {
    throw new RegisterError(refusal("INPUT_INVALID", `the trends_list source must be "${TRENDS}"`, `Set source to "${TRENDS}", or leave it out.`))
  }
  const raw = input["woeid"]
  if (raw === undefined) return 1
  if (typeof raw !== "number" || !Number.isInteger(raw) || raw < 1 || raw > 1_000_000_000) {
    throw new RegisterError(refusal("INPUT_INVALID", "woeid must be a positive integer WOEID", "Pass a numeric WOEID such as 1 for worldwide, or leave woeid out."))
  }
  return raw
}

/** `trends_list`: X trends as a list snapshot. */
export function trendsListHandler(deps: TrendsListDeps) {
  return {
    description: DESCRIPTION,
    input: INPUT,
    output: SNAPSHOT,
    async run(
      input: Readonly<Record<string, unknown>>,
      call: Pick<MethodCall, "account" | "door" | "sessionID" | "signal">,
    ) {
      const woeid = checkedInput(input)
      call.signal.throwIfAborted()
      const units: readonly CostUnitCount[] = [{ per: "trend", count: LIMIT }]
      await beginPaidRead(deps.cost, costRequestOf(deps.manifest, "trends_list", call, units), deps.now())
      const meter = createCostMeter()
      const provider = meteredProvider(deps.provider, meter)
      try {
        const page = await provider.trends(call.account, { woeid }, call)
        const measured = settleReadCounts(meter.counts(), units, "trends_list")
        const asOf = new Date(deps.now()).toISOString()
        const listed = page.trends.slice(0, LIMIT)
        const items: { readonly id: string; readonly text: string; readonly note?: string }[] = []
        const seen = new Set<string>()
        for (const trend of listed) {
          if (holdsSecret(trend.name)) continue
          const text = oneLine(trend.name, TEXT_MAX)
          if (text === "") continue
          const id = uniqueId(oneLine(trend.name, ID_MAX), seen)
          if (id === undefined) continue
          seen.add(id)
          const note = trend.query === undefined || holdsSecret(trend.query) ? undefined : oneLine(trend.query, TEXT_MAX)
          items.push({ id, text, ...(note === undefined || note === "" ? {} : { note }) })
        }
        const cost = { units: measured }
        const answer = (chosen: typeof items) => ({
          account: call.account,
          data: { items: chosen, editable: false },
          asOf,
          cost,
          trust: TRUST,
        })
        let kept = items
        while (kept.length > 0 && bytesOf(answer(kept)) > MAX_BYTES) kept = kept.slice(0, kept.length - 1)
        return answer(kept)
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

/** A unique, non-empty trend id within the list output's id bound. */
function uniqueId(id: string, seen: Set<string>): string | undefined {
  if (id === "") return undefined
  if (!seen.has(id)) return id
  for (let suffix = 2; suffix < 1000; suffix += 1) {
    const candidate = `${id.slice(0, ID_MAX - 4)}#${suffix}`
    if (!seen.has(candidate)) return candidate
  }
  return undefined
}
