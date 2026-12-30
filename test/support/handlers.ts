// The handler table with a synthetic provider, and a `MethodCall` the handlers accept.
import { randomUUID } from "node:crypto"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { accountsOf, type AccountProfile } from "@we-the-rebel-alliance/plugin-contract/accounts"
import type { Bus, BusEventData, BusEventName } from "@we-the-rebel-alliance/plugin-contract/bus"
import type { MethodCall } from "@we-the-rebel-alliance/plugin-contract/register"
import { createObservations, dailyLimitsOf } from "../../src/accounts.js"
import { createHandlers } from "../../src/handlers/index.js"
import type { CostAuthority } from "../../src/handlers/paid.js"
import { createDailyBudget, type DailyBudget, type DailyLimits } from "../../src/provider/daily-budget.js"
import type { Provider } from "../../src/provider/index.js"
import { createOwnerStore } from "../../src/provider/owner-store.js"
import { manifest, VERSION } from "../../src/manifest.js"
import { createFakeX, type FakeX } from "./fake-x.js"
import { SYNTHETIC_COST_AUTHORITY } from "./paid.js"

// Every test file gets its own data and state roots, so status's account events and daily read limits never reach
// the machine's real home directories.
const data = mkdtempSync(join(tmpdir(), "x-plugin-data-"))
const state = mkdtempSync(join(tmpdir(), "x-plugin-state-"))
process.env["XDG_DATA_HOME"] = data
process.env["XDG_STATE_HOME"] = state
process.on("exit", () => {
  rmSync(data, { recursive: true, force: true })
  rmSync(state, { recursive: true, force: true })
})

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
  readonly dailyBudget: DailyBudget
  readonly dailyBudgetPath: string
  readonly profiles: readonly AccountProfile[]
  readonly sent: Sent[]
  call(account?: string, extra?: Partial<MethodCall>): MethodCall
}

/** The handler table for the two invented aliases, with a fixed clock and a recording bus. */
export function harness(
  options: {
    readonly accounts?: Record<string, Record<string, unknown>>
    readonly maxCalls?: number
    readonly dailyLimits?: Partial<DailyLimits>
    readonly dailyBudget?: DailyBudget
    readonly dailyBudgetPath?: string
    readonly ownerStorePath?: string
    readonly now?: () => number
    /** Synthetic cost authority with invented fixture pricing; `null` leaves it unwired like production. */
    readonly costAuthority?: CostAuthority | null
    /** The provider the handlers call; omitted, the synthetic fake X. */
    readonly provider?: Provider
    /** The synthetic fake X to reuse across a restart; omitted, a fresh one. */
    readonly fake?: FakeX
  } = {},
): Harness {
  const settings: Record<string, unknown> = {
    accounts: options.accounts ?? { work: {}, personal: {} },
    ...(options.dailyLimits === undefined ? {} : { dailyLimits: options.dailyLimits }),
  }
  const plan = accountsOf(manifest, settings)
  if (!plan.ok) throw new Error(plan.problems.join("; "))
  const resolvedLimits = dailyLimitsOf(settings, plan.value.accounts)
  const now = options.now ?? (() => NOW)
  const dailyBudgetPath = options.dailyBudgetPath ?? join(state, `daily-limits-${randomUUID()}.json`)
  const dailyBudget =
    options.dailyBudget ??
    createDailyBudget({
      defaults: resolvedLimits.defaults,
      byAlias: resolvedLimits.byAlias,
      filePath: dailyBudgetPath,
      now,
    })
  const observations = createObservations(
    options.ownerStorePath === undefined ? {} : { ownerStore: createOwnerStore({ filePath: options.ownerStorePath }) },
  )
  const fake = options.fake ?? createFakeX()
  const handlers = createHandlers({
    manifest,
    version: VERSION,
    hostVersion: "2.6.7",
    profiles: plan.value.accounts,
    provider: options.provider ?? fake,
    observations,
    dailyBudget,
    cost: options.costAuthority === null ? undefined : (options.costAuthority ?? SYNTHETIC_COST_AUTHORITY),
    maxCalls: options.maxCalls ?? 4,
    now,
    problems: () => [],
  })
  const sent: Sent[] = []
  return {
    handlers,
    fake,
    observations,
    dailyBudget,
    dailyBudgetPath,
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
