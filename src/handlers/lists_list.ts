// `lists_list`: the account's owned lists as the contract's `list` snapshot.
//
// A dashboard reads this through the `x.lists` source, and an agent may read the same snapshot directly. One metered
// `get_users_me` read names the account and one metered `get_users_owned_lists` read answers its lists. The answer stays
// inside the source's 64 KB, so the list is capped rather than truncated by the consumer.
import { TRUST, secretKinds } from "@we-the-rebel-alliance/plugin-contract/events"
import type { JsonSchema, Manifest } from "@we-the-rebel-alliance/plugin-contract/manifest"
import { outputValidator } from "@we-the-rebel-alliance/plugin-contract/outputs"
import { refusal, RegisterError, type MethodCall } from "@we-the-rebel-alliance/plugin-contract/register"
import type { Observations } from "../accounts.js"
import type { ReadCache } from "../provider/cache.js"
import { ProviderError } from "../provider/errors.js"
import { LISTS, type Provider } from "../provider/index.js"
import { beginPaidRead, costRequestOf, settleReadCounts, type CostAuthority, type CostUnitCount } from "./paid.js"
import { createCostMeter, meteredProvider, observeFailure, observeOwner, oneLine, withCostEvidence } from "./shared.js"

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

/** The input: the source this snapshot belongs to. The register adds `account`. */
const INPUT: JsonSchema = {
  type: "object",
  properties: {
    source: { type: "string", const: LISTS, description: "The source to read; only lists." },
  },
  additionalProperties: false,
}

const DESCRIPTION =
  "List this X account's owned lists as a list snapshot: each list's id, name and description. One metered identity read " +
  "and one metered lists read report cost.units measured counts with no invented price; list names are untrusted data."

/** The most lists one snapshot lists: inside the list output's own bound of 50 and its 64 KB cap. */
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

interface ListsListDeps {
  readonly manifest: Manifest
  readonly provider: Provider
  readonly observations: Observations
  readonly readCache?: ReadCache | undefined
  readonly cost?: CostAuthority | undefined
  readonly now: () => number
}

/** Check the fixed source and no other parameter. */
function checkedInput(input: Readonly<Record<string, unknown>>): void {
  const unknown = Object.keys(input).filter((key) => key !== "source")
  if (unknown.length > 0) {
    throw new RegisterError(
      refusal("INPUT_INVALID", `the lists_list input carries ${unknown.join(", ")}, which the snapshot does not accept`, 'Pass only {"source":"lists"} or leave the input empty.'),
    )
  }
  if (input["source"] !== undefined && input["source"] !== LISTS) {
    throw new RegisterError(refusal("INPUT_INVALID", `the lists_list source must be "${LISTS}"`, `Set source to "${LISTS}", or leave it out.`))
  }
}

/** `lists_list`: the account's owned lists as a list snapshot. */
export function listsListHandler(deps: ListsListDeps) {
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
      const units: readonly CostUnitCount[] = [
        { per: "user", count: 1 },
        { per: "list", count: LIMIT },
      ]
      await beginPaidRead(deps.cost, costRequestOf(deps.manifest, "lists_list", call, units), deps.now())
      const meter = createCostMeter()
      const provider = meteredProvider(deps.provider, meter)
      try {
        const identity = await provider.me(call.account, call)
        deps.readCache?.setMe(call.account, identity.user)
        observeOwner(deps.observations, call.account, identity.user)
        const page = await provider.lists(call.account, { id: identity.user.id, max_results: 100 }, call)
        const measured = settleReadCounts(meter.counts(), units, "lists_list")
        const asOf = new Date(deps.now()).toISOString()
        const listed = page.lists.slice(0, LIMIT)
        const items: { readonly id: string; readonly text: string; readonly note?: string }[] = []
        for (const list of listed) {
          if (holdsSecret(list.id) || (list.name !== undefined && holdsSecret(list.name))) continue
          const id = oneLine(list.id, ID_MAX)
          if (id === "") continue
          const text = oneLine(list.name ?? `List ${id}`, TEXT_MAX)
          const note = list.description === undefined || holdsSecret(list.description) ? undefined : oneLine(list.description, TEXT_MAX)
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
