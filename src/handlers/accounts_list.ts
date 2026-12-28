// `accounts_list`: every signed-in X account alias, in options order, marked untrusted.
import type { AccountProfile } from "@we-the-rebel-alliance/plugin-contract/accounts"
import { TRUST } from "@we-the-rebel-alliance/plugin-contract/events"
import type { Manifest } from "@we-the-rebel-alliance/plugin-contract/manifest"
import type { MethodCall } from "@we-the-rebel-alliance/plugin-contract/register"
import { serverFor, type Observations } from "../accounts.js"
import type { ReadCache } from "../provider/cache.js"
import { ProviderError } from "../provider/errors.js"
import type { Provider } from "../provider/index.js"
import { beginPaidRead, costRequestOf, settleReadCounts, type CostAuthority, type CostUnitCount } from "./paid.js"
import { createCostMeter, EMPTY, meteredProvider, observeFailure, observeOwner } from "./shared.js"

const ACCOUNTS_SCHEMA = {
  type: "object",
  properties: {
    accounts: {
      type: "array",
      items: {
        type: "object",
        properties: {
          account: { type: "string", minLength: 1 },
          userId: { type: "string", minLength: 1 },
          username: { type: "string", minLength: 1 },
          name: { type: "string", minLength: 1 },
          active: { type: "boolean" },
        },
        required: ["account", "userId", "username", "active"],
        additionalProperties: false,
      },
    },
    cost: { type: "object" },
    trust: { type: "string", enum: [TRUST] },
  },
  required: ["accounts", "cost", "trust"],
  additionalProperties: false,
} as const

interface AccountsListDeps {
  readonly manifest: Manifest
  readonly profiles: readonly AccountProfile[]
  readonly provider: Provider
  readonly observations: Observations
  readonly readCache?: ReadCache | undefined
  readonly cost?: CostAuthority | undefined
  readonly broker?: { readonly isBroker: (alias: string) => boolean } | undefined
  readonly now: () => number
}

/** The `accounts_list` handler: reads each connected alias's X identity cleanly without failing on signed-out aliases. */
export function accountsListHandler(deps: AccountsListDeps) {
  return {
    description:
      "List every signed-in X account alias with its user id, handle, name and active state. It makes one metered user read per connected alias, the host asks before this call even under all, and cost.units reports those user units.",
    input: EMPTY,
    output: ACCOUNTS_SCHEMA,
    async run(_input: Readonly<Record<string, unknown>>, call: Pick<MethodCall, "account" | "door" | "sessionID" | "signal">) {
      call.signal.throwIfAborted()
      const isBroker = (alias: string) => deps.broker?.isBroker(alias) === true
      const hasOAuthAlias = deps.profiles.some((profile) => !isBroker(profile.alias))
      const servers = hasOAuthAlias ? await deps.provider.servers().catch(() => []) : []
      const byName = new Map(servers.map((server) => [server.name, server] as const))
      const attempted = deps.profiles.filter((profile) => {
        if (isBroker(profile.alias)) return true
        const state = byName.get(serverFor(profile.alias))
        const connected = state === undefined || state.status === "connected"
        // Keep the last verified owner in `owners.json` until an explicit auth error (`NEEDS_SIGN_IN`/`SCOPE_MISSING`) or `revoke`.
        if (!connected) deps.readCache?.clear(profile.alias)
        return connected
      })
      const targets = attempted.map((profile) => ({
        account: profile.alias,
        tools: deps.manifest.methods["accounts_list"]?.operations ?? [],
      }))
      const units: readonly CostUnitCount[] = [{ per: "user", count: attempted.length }]
      if (attempted.length > 0) {
        await beginPaidRead(
          deps.cost,
          costRequestOf(deps.manifest, "accounts_list", call, units, { targets }),
          deps.now(),
        )
      }
      const meter = createCostMeter()
      const provider = meteredProvider(deps.provider, meter)
      const accounts: Array<Record<string, unknown>> = []
      for (const profile of attempted) {
        try {
          const answer = await provider.me(profile.alias, call)
          deps.readCache?.setMe(profile.alias, answer.user)
          observeOwner(deps.observations, profile.alias, answer.user)
          accounts.push({
            account: profile.alias,
            userId: answer.user.id,
            username: answer.user.username,
            ...(answer.user.name === undefined ? {} : { name: answer.user.name }),
            active: true,
          })
        } catch (error) {
          if (error instanceof ProviderError && (error.code === "NEEDS_SIGN_IN" || error.code === "SCOPE_MISSING")) {
            deps.readCache?.clear(profile.alias)
            deps.observations.clear(profile.alias)
            observeFailure(deps.observations, profile.alias, error)
          }
          // A signed-out or unavailable alias is omitted; status reports its state.
        }
      }
      const measured = settleReadCounts(meter.counts(), units, "accounts_list")
      return { accounts, cost: { units: measured }, trust: TRUST }
    },
  }
}
