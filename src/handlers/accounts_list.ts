// `accounts_list`: every signed-in X account alias, in options order, marked untrusted.
import type { AccountProfile } from "@we-the-rebel-alliance/plugin-contract/accounts"
import { TRUST } from "@we-the-rebel-alliance/plugin-contract/events"
import type { MethodCall } from "@we-the-rebel-alliance/plugin-contract/register"
import { serverFor, type Observations } from "../accounts.js"
import type { Provider } from "../provider/index.js"
import { EMPTY, observeOwner } from "./shared.js"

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
    trust: { type: "string", enum: [TRUST] },
  },
  required: ["accounts", "trust"],
  additionalProperties: false,
} as const

interface AccountsListDeps {
  readonly profiles: readonly AccountProfile[]
  readonly provider: Provider
  readonly observations: Observations
}

/** The `accounts_list` handler: reads each connected alias's X identity cleanly without failing on signed-out aliases. */
export function accountsListHandler(deps: AccountsListDeps) {
  return {
    description: "List every signed-in X account alias with its user id, handle, name and active state.",
    input: EMPTY,
    output: ACCOUNTS_SCHEMA,
    async run(_input: Readonly<Record<string, unknown>>, call: Pick<MethodCall, "signal">) {
      const servers = await deps.provider.servers().catch(() => [])
      const byName = new Map(servers.map((server) => [server.name, server] as const))
      const accounts: Array<Record<string, unknown>> = []
      for (const profile of deps.profiles) {
        const state = byName.get(serverFor(profile.alias))
        if (state !== undefined && state.status !== "connected") continue
        try {
          const answer = await deps.provider.me(profile.alias, call)
          observeOwner(deps.observations, profile.alias, answer.user)
          accounts.push({
            account: profile.alias,
            userId: answer.user.id,
            username: answer.user.username,
            ...(answer.user.name === undefined ? {} : { name: answer.user.name }),
            active: true,
          })
        } catch {
          // A signed-out or unavailable alias is omitted; status reports its state.
        }
      }
      return { accounts, trust: TRUST }
    },
  }
}
