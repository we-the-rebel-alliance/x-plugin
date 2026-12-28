// `status`: the plugin's identity, host range, every alias and the agents its rules miss.
//
// No X read happens here, so status costs nothing. Each alias's state comes from OpenCode's own MCP server state and,
// after a call, from what the last provider read reported: a refused credential is `needs_sign_in`, with a redacted
// reason. The answer is the contract's `statusAnswer`, so no shape is copied. The one write is the account event the
// contract records when an alias changes state.
import { accountStatuses, createAccountTelemetry, redactReason, STATUS_SCHEMA, statusAnswer, type AccountProfile, type AccountSignal } from "@we-the-rebel-alliance/plugin-contract/accounts"
import type { Manifest } from "@we-the-rebel-alliance/plugin-contract/manifest"
import type { MethodCall } from "@we-the-rebel-alliance/plugin-contract/register"
import { serverFor, serverSignal, signalOf, type Observations } from "../accounts.js"
import { X_NOT_CONFIGURED_NEXT, X_NOT_CONFIGURED_REASON, type BrokerTokenCache } from "../provider/broker.js"
import type { Provider } from "../provider/index.js"
import type { ServerState } from "../provider/errors.js"
import { EMPTY } from "./shared.js"

const STATUS_DESCRIPTION =
  "Read the plugin's state: its host range, every X account alias with its sign-in state and owner, and the agents the " +
  "access rules do not cover. It makes no X read and costs nothing."

interface StatusDeps {
  readonly manifest: Manifest
  readonly version: string
  readonly hostVersion: string
  readonly profiles: readonly AccountProfile[]
  readonly provider: Provider
  readonly observations: Observations
  /** Why registering the accounts did not fully succeed; read at the call, never kept after it. */
  readonly problems: () => readonly string[]
  /** Optional host connector-token broker status checker for broker-mode aliases. */
  readonly broker?: { readonly isBroker: (alias: string) => boolean; readonly cache: BrokerTokenCache } | undefined
}

/** The `status` handler. */
export function statusHandler(deps: StatusDeps) {
  const accountEvents = createAccountTelemetry(deps.manifest, { version: deps.version })
  return {
    description: STATUS_DESCRIPTION,
    input: EMPTY,
    output: STATUS_SCHEMA,
    async run(
      _input: Readonly<Record<string, unknown>>,
      call: Pick<MethodCall, "traceparent" | "tracestate" | "unguardedAgents"> & { readonly sessionID?: string | undefined; readonly signal?: AbortSignal | undefined },
    ) {
      const problems = [...deps.problems()]
      const isBroker = (alias: string) => deps.broker?.isBroker(alias) === true
      const hasOAuthAlias = deps.profiles.some((profile) => !isBroker(profile.alias))
      let servers: readonly ServerState[] = []
      if (hasOAuthAlias) {
        try {
          servers = await deps.provider.servers()
        } catch (error) {
          problems.push(`the OpenCode MCP server list could not be read: ${redactReason(error instanceof Error ? error.message : String(error))}`)
        }
      }
      const byName = new Map(servers.map((server) => [server.name, server] as const))
      const signals: Record<string, AccountSignal | undefined> = {}
      const notConfiguredAliases = new Set<string>()
      const brokerNextSteps = new Map<string, string>()
      for (const profile of deps.profiles) {
        if (isBroker(profile.alias) && deps.broker !== undefined) {
          const check = await deps.broker.cache.status(profile.alias, {
            ...(call.sessionID === undefined ? {} : { sessionID: call.sessionID }),
            ...(call.signal === undefined ? {} : { signal: call.signal }),
          })
          const owner = deps.observations.ownerOf(profile.alias)
          if (check.ok) {
            signals[profile.alias] = signalOf({ state: "ready" }, deps.observations.failureOf(profile.alias), owner)
          } else if (check.notConfigured) {
            notConfiguredAliases.add(profile.alias)
            signals[profile.alias] = { state: "needs_sign_in", reason: X_NOT_CONFIGURED_REASON, ...(owner === undefined ? {} : { owner }) }
          } else if (check.state === "needs_sign_in") {
            signals[profile.alias] = { state: "needs_sign_in", reason: check.reason, ...(owner === undefined ? {} : { owner }) }
            if (check.next !== undefined && check.next.trim() !== "") brokerNextSteps.set(profile.alias, check.next)
          } else {
            signals[profile.alias] = { state: "error", reason: check.reason, ...(owner === undefined ? {} : { owner }) }
            problems.push(`Account "${profile.alias}": ${check.next ?? check.reason}`)
          }
          continue
        }
        signals[profile.alias] = signalOf(serverSignal(byName.get(serverFor(profile.alias))), deps.observations.failureOf(profile.alias), deps.observations.ownerOf(profile.alias))
      }
      const pending = new Set(
        deps.profiles
          .filter((profile) => !isBroker(profile.alias) && byName.get(serverFor(profile.alias))?.status === "pending" && deps.observations.failureOf(profile.alias) === undefined)
          .map((profile) => profile.alias),
      )
      const accounts = accountStatuses(deps.profiles, signals)
      // A server that is connecting says nothing about the account, so the recorder keeps the state it last saw.
      accountEvents.record(accounts.filter((account) => !pending.has(account.alias)), { traceparent: call.traceparent, tracestate: call.tracestate })
      const answer = statusAnswer({
        manifest: deps.manifest,
        version: deps.version,
        hostVersion: deps.hostVersion,
        accounts,
        problems,
        unguardedAgents: await call.unguardedAgents(),
      })
      if (pending.size > 0 && answer.state !== "error") {
        return { ...answer, state: "error", nextStep: "Ask again in a few seconds." }
      }
      if (problems.length === 0 && answer.state === "needs_sign_in") {
        const needing = accounts.find((account) => account.state === "needs_sign_in")
        if (needing !== undefined && notConfiguredAliases.has(needing.alias)) {
          return { ...answer, nextStep: X_NOT_CONFIGURED_NEXT }
        }
        if (needing !== undefined && isBroker(needing.alias)) {
          return {
            ...answer,
            nextStep: brokerNextSteps.get(needing.alias) ?? `Authorise X for the account "${needing.alias}" in your workspace connector settings, then read status again.`,
          }
        }
      }
      return answer
    },
  }
}
