// `plan_revoke` and `revoke`: per-alias revocation of cached state and host sign-in state.
import { TRUST } from "@we-the-rebel-alliance/plugin-contract/events"
import { refusal, RegisterError, type MethodCall } from "@we-the-rebel-alliance/plugin-contract/register"
import type { Observations } from "../accounts.js"
import { EMPTY } from "./shared.js"

const REVOKE_OUTPUT_SCHEMA = {
  type: "object",
  properties: {
    account: { type: "string", minLength: 1 },
    revoked: { type: "boolean" },
    trust: { type: "string", enum: [TRUST] },
  },
  required: ["account", "revoked", "trust"],
  additionalProperties: false,
} as const

const PLAN_REVOKE_OUTPUT_SCHEMA = {
  type: "object",
  properties: {
    output: {
      type: "object",
      properties: {
        account: { type: "string", minLength: 1 },
      },
      required: ["account"],
      additionalProperties: false,
    },
    trust: { type: "string", enum: [TRUST] },
  },
  required: ["output", "trust"],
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
      return { output: { account: call.account }, trust: TRUST }
    },
  }
}

/** Commit revoking one X account alias: clears observations and marks or revokes the alias's session. */
export function revokeHandler(deps: RevokeDeps) {
  return {
    description: "Revoke the X sign-in state for one account alias after preview confirmation.",
    input: EMPTY,
    output: REVOKE_OUTPUT_SCHEMA,
    async run(_input: Readonly<Record<string, unknown>>, call: Pick<MethodCall, "account" | "plan" | "signal">) {
      if (call.plan === undefined) {
        throw new RegisterError(refusal("PLAN_INVALID", "revoke requires a preview plan", "Call plan_revoke first."))
      }
      deps.observations.clear(call.account)
      await deps.revokeAccount?.(call.account, call.signal)
      return { account: call.account, revoked: true, trust: TRUST }
    },
  }
}
