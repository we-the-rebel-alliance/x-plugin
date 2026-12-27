// `plan_revoke` and `revoke`: per-alias revocation of cached state and host sign-in state.
import { TRUST } from "@we-the-rebel-alliance/plugin-contract/events"
import { COMMIT_INPUT, type MethodCall } from "@we-the-rebel-alliance/plugin-contract/register"
import type { Observations } from "../accounts.js"
import type { ReadCache } from "../provider/cache.js"
import { PLAN_COST_SCHEMA } from "./paid.js"
import { EMPTY, plannedPlan } from "./shared.js"

const REVOKE_RESULT_SCHEMA = {
  type: "object",
  properties: {
    account: { type: "string", minLength: 1 },
    revoked: { type: "boolean" },
  },
  required: ["account", "revoked"],
  additionalProperties: false,
} as const

const REVOKE_OUTPUT_SCHEMA = {
  type: "object",
  properties: {
    output: REVOKE_RESULT_SCHEMA,
    trust: { type: "string", enum: [TRUST] },
  },
  required: ["output", "trust"],
  additionalProperties: false,
} as const

const PLAN_REVOKE_OUTPUT_SCHEMA = {
  type: "object",
  properties: {
    method: { type: "string", enum: ["revoke"] },
    output: REVOKE_RESULT_SCHEMA,
    changes: { type: "array", maxItems: 20, items: { type: "string", minLength: 1, maxLength: 500 } },
    cost: PLAN_COST_SCHEMA,
    trust: { type: "string", enum: [TRUST] },
  },
  required: ["method", "output", "changes", "cost", "trust"],
  additionalProperties: false,
} as const

interface RevokeDeps {
  readonly observations: Observations
  readonly readCache?: ReadCache | undefined
  readonly revokeAccount?: ((alias: string, signal: AbortSignal) => Promise<void>) | undefined
}

/** Preview revoking one X account alias. */
export function planRevokeHandler() {
  return {
    description: "Preview revoking the X sign-in state for one account alias.",
    input: EMPTY,
    output: PLAN_REVOKE_OUTPUT_SCHEMA,
    async run(_input: Readonly<Record<string, unknown>>, call: Pick<MethodCall, "account">) {
      return {
        method: "revoke",
        output: { account: call.account, revoked: true },
        changes: [`Revoke the X sign-in state for account "${call.account}" only.`],
        cost: { class: "free" },
        trust: TRUST,
      }
    },
  }
}

/** Commit revoking one X account alias: clears observations and marks or revokes the alias's session. */
export function revokeHandler(deps: RevokeDeps) {
  return {
    description: "Revoke the X sign-in state for one account alias after preview confirmation.",
    input: COMMIT_INPUT,
    output: REVOKE_OUTPUT_SCHEMA,
    async run(_input: Readonly<Record<string, unknown>>, call: Pick<MethodCall, "account" | "plan" | "signal">) {
      plannedPlan(call.plan, "revoke", (output) => output["account"] === call.account && output["revoked"] === true)
      call.signal.throwIfAborted()
      deps.observations.clear(call.account)
      deps.readCache?.clear(call.account)
      await deps.revokeAccount?.(call.account, call.signal)
      return { output: { account: call.account, revoked: true }, trust: TRUST }
    },
  }
}
