// The handler table with a synthetic provider, and a `MethodCall` the handlers accept.
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { accountsOf, type AccountProfile } from "@we-the-rebel-alliance/plugin-contract/accounts"
import type { Bus, BusEventData, BusEventName } from "@we-the-rebel-alliance/plugin-contract/bus"
import type { MethodCall } from "@we-the-rebel-alliance/plugin-contract/register"
import { createObservations } from "../../src/accounts.js"
import { createHandlers } from "../../src/handlers/index.js"
import type { CostAuthority } from "../../src/handlers/paid.js"
import type { Provider } from "../../src/provider/index.js"
import { manifest, VERSION } from "../../src/manifest.js"
import { createFakeX, type FakeX } from "./fake-x.js"
import { SYNTHETIC_COST_AUTHORITY } from "./paid.js"

// Every test file gets its own data root, so status's account events never reach the machine's real log.
const data = mkdtempSync(join(tmpdir(), "x-plugin-data-"))
process.env["XDG_DATA_HOME"] = data
process.on("exit", () => rmSync(data, { recursive: true, force: true }))

/** Every page this suite records is read at this fixed moment. */
const NOW = Date.parse("2026-11-25T12:00:00.000Z")

/** One bus event a handler emitted. */
interface Sent {
  readonly event: BusEventName
  readonly data: BusEventData[BusEventName]
}

/** A bus that records what a handler emits, so a test can read the nudges a commit made. */
function recordingBus(sent: Sent[] = []): Bus {
  return {
    name: "x",
    async emit(event, data) {
      sent.push({ event, data })
      return { ok: true }
    },
  }
}

interface Harness {
  readonly handlers: ReturnType<typeof createHandlers>
  readonly fake: FakeX
  readonly observations: ReturnType<typeof createObservations>
  readonly profiles: readonly AccountProfile[]
  readonly sent: Sent[]
  call(account?: string, extra?: Partial<MethodCall>): MethodCall
}

/** The handler table for the two invented aliases, with a fixed clock and a recording bus. */
export function harness(
  options: {
    readonly accounts?: Record<string, Record<string, unknown>>
    readonly maxCalls?: number
    /** Synthetic cost authority with invented fixture pricing; `null` leaves it unwired like production. */
    readonly costAuthority?: CostAuthority | null
    /** The provider the handlers call; omitted, the synthetic fake X. */
    readonly provider?: Provider
  } = {},
): Harness {
  const settings = { accounts: options.accounts ?? { work: {}, personal: {} } }
  const plan = accountsOf(manifest, settings)
  if (!plan.ok) throw new Error(plan.problems.join("; "))
  const observations = createObservations()
  const fake = createFakeX()
  const handlers = createHandlers({
    manifest,
    version: VERSION,
    hostVersion: "2.6.7",
    profiles: plan.value.accounts,
    provider: options.provider ?? fake,
    observations,
    cost: options.costAuthority === null ? undefined : (options.costAuthority ?? SYNTHETIC_COST_AUTHORITY),
    maxCalls: options.maxCalls ?? 4,
    now: () => NOW,
    problems: () => [],
  })
  const sent: Sent[] = []
  return {
    handlers,
    fake,
    observations,
    profiles: plan.value.accounts,
    sent,
    call(account = "work", extra = {}) {
      return {
        sessionID: "ses_fixture",
        agent: "build",
        messageID: "msg_fixture",
        id: "call_fixture",
        signal: new AbortController().signal,
        progress: async () => undefined,
        account,
        bus: recordingBus(sent),
        unguardedAgents: async () => ({ ok: true, agents: [] }),
        door: "rpc",
        traceparent: "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01",
        ...extra,
      }
    },
  }
}
