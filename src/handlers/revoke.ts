// `plan_revoke` and `revoke`: per-alias revocation of cached state and host sign-in state.
import { TRUST } from "@we-the-rebel-alliance/plugin-contract/events"
import { COMMIT_INPUT, refusal, RegisterError, type MethodCall } from "@we-the-rebel-alliance/plugin-contract/register"
import type { Observations } from "../accounts.js"
import { EMPTY } from "./shared.js"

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
    cost: { type: "string" },
    trust: { type: "string", enum: [TRUST] },
  },
  required: ["method", "output", "changes", "cost", "trust"],
  additionalProperties: false,
} as const

interface RevokeDeps {
  readonly observations: Observations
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
        cost: "Revoking local sign-in state is free.",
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
      const plan = typeof call.plan === "object" && call.plan !== null && !Array.isArray(call.plan) ? (call.plan as Record<string, unknown>) : {}
      const output = typeof plan["output"] === "object" && plan["output"] !== null && !Array.isArray(plan["output"]) ? (plan["output"] as Record<string, unknown>) : {}
      if (plan["method"] !== "revoke" || output["account"] !== call.account) {
        throw new RegisterError(refusal("PLAN_INVALID", "revoke requires a preview plan for this account", "Call plan_revoke first."))
      }
      deps.observations.clear(call.account)
      await deps.revokeAccount?.(call.account, call.signal)
      return { output: { account: call.account, revoked: true }, trust: TRUST }
    },
  }
}
