// `probe`: who is signed in for an alias, and nothing it reads.
//
// One metered `get_users_me` read names the account's owner. A caller that names a source gets its page name back, so a
// host binding a source can probe that source; no post, message or bookmark is read.
import { parseProbeInput, probeResult, PROBE_SCHEMA } from "@we-the-rebel-alliance/plugin-contract/events"
import type { Manifest } from "@we-the-rebel-alliance/plugin-contract/manifest"
import { refusal, RegisterError, type MethodCall } from "@we-the-rebel-alliance/plugin-contract/register"
import type { Observations } from "../accounts.js"
import type { ReadCache } from "../provider/cache.js"
import { ProviderError } from "../provider/errors.js"
import { DMS, FEEDS, LISTS, TRENDS, type Feed, type Provider } from "../provider/index.js"
import { beginPaidRead, costRequestOf, settleReadCounts, type CostAuthority, type CostUnitCount } from "./paid.js"
import { createCostMeter, meteredProvider, observeFailure, observeOwner, ownerOf, withCostEvidence } from "./shared.js"

/** Every source a probe names: the three feeds and the snapshot sources. */
const SOURCES = [...FEEDS, DMS, TRENDS, LISTS] as const

/** The probe's input: the source whose page name it answers. The register adds `account`. */
const PROBE_INPUT = {
  type: "object",
  properties: {
    source: {
      type: "string",
      enum: [...SOURCES],
      description: "The source to answer for: mentions, bookmarks, timeline, dms, trends or lists. Omit it for mentions.",
    },
  },
  additionalProperties: false,
} as const

const PROBE_DESCRIPTION =
  "Read which X account is signed in for this alias and its owner, and nothing else. It makes one metered user read, the " +
  "host asks before this call even under all, cost.units reports that user unit, and it reads no post, message or bookmark."

const isSource = (value: string): value is Feed | typeof DMS | typeof TRENDS | typeof LISTS => (SOURCES as readonly string[]).includes(value)

/** The `probe` handler. */
export function probeHandler(deps: {
  readonly manifest: Manifest
  readonly provider: Provider
  readonly observations: Observations
  readonly readCache?: ReadCache | undefined
  readonly cost?: CostAuthority | undefined
  readonly now: () => number
}) {
  return {
    description: PROBE_DESCRIPTION,
    input: PROBE_INPUT,
    output: PROBE_SCHEMA,
    async run(
      input: Readonly<Record<string, unknown>>,
      call: Pick<MethodCall, "account" | "door" | "sessionID" | "signal">,
    ) {
      const parsed = parseProbeInput(input)
      if (!parsed.ok) {
        throw new RegisterError(refusal("INPUT_INVALID", `the probe input is invalid: ${parsed.problems.join("; ")}`, "Pass only source, as probe's schema describes it."))
      }
      const source = parsed.value.source ?? FEEDS[0]
      if (!isSource(source)) {
        throw new RegisterError(refusal("SOURCE_UNKNOWN", `x has no source ${source}`, `Pass one of ${SOURCES.map((name) => `"${name}"`).join(", ")}, or leave "source" out.`))
      }
      const units: readonly CostUnitCount[] = [{ per: "user", count: 1 }]
      await beginPaidRead(deps.cost, costRequestOf(deps.manifest, "probe", call, units), deps.now())
      const meter = createCostMeter()
      const provider = meteredProvider(deps.provider, meter)
      try {
        const answer = await provider.me(call.account, call)
        deps.readCache?.setMe(call.account, answer.user)
        observeOwner(deps.observations, call.account, answer.user)
        const measured = settleReadCounts(meter.counts(), units, "probe")
        return probeResult(
          { source, account: call.account, owner: ownerOf(answer.user) },
          { cost: { units: measured } },
        )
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
