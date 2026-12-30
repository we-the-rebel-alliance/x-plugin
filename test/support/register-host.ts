// A synthetic executing host around the real `register` and the plugin's handlers: ephemeral signing keys, an
// independent single-use grant store, one mock permission gate, one mock RPC registration and the fake X. No real
// account, provider, key, network or host process is involved.
import { generateKeyPairSync } from "node:crypto"
import { act, type ActHost, type ActOutcome } from "@we-the-rebel-alliance/plugin-contract/act"
import { manifestHash } from "@we-the-rebel-alliance/plugin-contract/manifest"
import {
  createMcpActionAllowance,
  register,
  type McpActionAllowance,
  type RegisterContext,
  type Registration,
} from "@we-the-rebel-alliance/plugin-contract/register"
import { signGrant } from "@we-the-rebel-alliance/plugin-contract/grant"
import type { PermissionRule } from "@we-the-rebel-alliance/plugin-contract/access"
import type { CostAuthority } from "../../src/handlers/paid.js"
import { mkdirSync, mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { manifest, VERSION } from "../../src/manifest.js"
import { MCP_ROUTES } from "../../src/mcp-routes.js"
import { classifyMcpCall } from "../../src/mcp-classify.js"
import type { Provider } from "../../src/provider/index.js"
import { harness } from "./handlers.js"

const FIXTURE_NOW = 1_800_000_000
const FIXTURE_PACKAGE = "@we-the-rebel-alliance/x-plugin"
const FIXTURE_CONSUMER = "consumer:fixture"
let nextFixtureJti = 0

interface GuardEvent {
  readonly sessionID: string
  readonly agent?: string | undefined
  readonly action: string
  readonly resources: readonly string[]
  readonly metadata?: Record<string, unknown> | undefined
  readonly source?: { readonly type: "tool"; readonly messageID: string; readonly id: string } | undefined
  effect: "allow" | "deny" | "ask"
  message?: string | undefined
}

interface PendingAsk {
  readonly id: string
  readonly sessionID: string
  readonly action: string
  readonly callID?: string
}

interface RegisterFixtureOptions {
  readonly access?: "all" | "ask-changes" | "read-only"
  readonly permissionAssert?: (input: { readonly sessionID: string; readonly action: string; readonly source?: { readonly id?: string } }, askID: string) => Promise<void>
  /** Synthetic cost authority with invented fixture pricing; `null` leaves it unwired like production. */
  readonly costAuthority?: CostAuthority | null
  /** Synthetic host-signed grant wiring; `false` leaves it unwired like production `src/index.ts`. */
  readonly signedGrants?: boolean
  /** The provider the handlers call; omitted, the synthetic fake X. */
  readonly provider?: Provider | undefined
  /** The synthetic fake X to reuse across a restart; omitted, a fresh one. */
  readonly fake?: ReturnType<typeof harness>["fake"] | undefined
  /** An explicit durable execution journal path to reopen across a restart; omitted, a fresh removed directory. */
  readonly journalPath?: string | undefined
}

interface RegisterFixture {
  readonly fake: ReturnType<typeof harness>["fake"]
  readonly handlers: ReturnType<typeof harness>["handlers"]
  readonly observations: ReturnType<typeof harness>["observations"]
  readonly emitted: readonly { readonly event: string; readonly data: unknown }[]
  readonly replies: readonly string[]
  readonly host: ActHost
  readonly installed: { readonly package: string; readonly version: string; readonly directory: string; readonly manifest: typeof manifest; readonly hash: string }
  readonly allowance: McpActionAllowance
  evaluate(event: GuardEvent): Promise<void>
  signCommit(input: {
    readonly action: string
    readonly method: string
    readonly account: string
    readonly planId: string
    readonly consumer?: string
    readonly audit?: string
    readonly capability?: string
    readonly aud?: string
    readonly manifest?: string
    readonly jti?: string
    readonly iat?: number
    readonly exp?: number
    readonly input?: unknown
  }): string
  callRpc(method: string, input: unknown, options?: { readonly sessionID?: string; readonly grant?: string; readonly consumer?: string; readonly signal?: AbortSignal }): Promise<{ readonly ok: true; readonly value: unknown } | { readonly ok: false; readonly code: string; readonly message: string; readonly next?: string }>
  runAction(action: string, phase: "preview" | "commit", options?: { readonly input?: Readonly<Record<string, unknown>>; readonly planId?: string; readonly grantToken?: string; readonly account?: string; readonly signal?: AbortSignal; readonly consumer?: string }): Promise<ActOutcome>
  dispose(): Promise<void>
}

/** Build the real registration over a fresh fake X and a synthetic host. Every fixture gets its own durable journal directory, so a prior run never replays its grants or plans. */
export async function createRegisterFixture(options: RegisterFixtureOptions = {}): Promise<RegisterFixture> {
  const ownsJournalDir = options.journalPath === undefined
  const journalDir = ownsJournalDir ? mkdtempSync(join(tmpdir(), "x-fixture-journal-")) : undefined
  const journalPath = options.journalPath ?? join(journalDir!, "execution.sqlite")
  if (!ownsJournalDir) mkdirSync(dirname(journalPath), { recursive: true })
  const agents: { id: string; permissions: PermissionRule[] }[] = [
    { id: "build", permissions: [{ action: "*", resource: "*", effect: "allow" }] },
  ]
  const ownMethods = Object.keys(manifest.methods).filter((method) => !method.startsWith("mcp:"))
  const defaultFence: readonly PermissionRule[] = [
    { action: "*", resource: "*", effect: "deny" },
    ...ownMethods.map((method): PermissionRule => ({ action: `x.${method}`, resource: "*", effect: "allow" })),
    { action: "x_*", resource: "*", effect: "allow" },
    { action: "x-*", resource: "*", effect: "allow" },
  ]
  const sessions = new Map<string, { agent?: string; permissions: readonly PermissionRule[] }>([
    ["ses_act_fixture", { agent: "build", permissions: defaultFence }],
  ])
  let nextSession = 0
  const readSession = async (sessionID: string) => {
    const session = sessions.get(sessionID)
    if (session === undefined) throw new Error(`no session ${sessionID}`)
    return session
  }
  const readAgent = async (agentID: string) => {
    const agent = agents.find((entry) => entry.id === agentID)
    if (agent === undefined) throw new Error(`no agent ${agentID}`)
    return { data: { permissions: agent.permissions } }
  }
  const run = harness({
    ...(options.costAuthority === undefined ? {} : { costAuthority: options.costAuthority }),
    ...(options.provider === undefined ? {} : { provider: options.provider }),
    ...(options.fake === undefined ? {} : { fake: options.fake }),
  })
  const { privateKey, publicKey } = generateKeyPairSync("ed25519")
  const publicPem = publicKey.export({ type: "spki", format: "pem" })
  const kids = { keys: { host_fixture: publicPem } }
  const used = new Set<string>()
  const emitted: { readonly event: string; readonly data: unknown }[] = []
  const replies: string[] = []
  const pending = new Map<string, PendingAsk>()
  const evaluateHooks: ((event: GuardEvent) => void | Promise<void>)[] = []
  let askCount = 0
  let rpcHandlers: Record<string, (raw: unknown, call: unknown) => Promise<unknown>> = {}
  const context: RegisterContext = {
    options: { access: options.access ?? "all", accounts: { work: {}, personal: {} } },
    agent: {
      list: async () => ({ data: agents }),
      get: async (input: { readonly agentID: string }) => readAgent(input.agentID),
      transform: async (
        callback: (editor: {
          list(): typeof agents
          update(id: string, update: (agent: { permissions: PermissionRule[] }) => void): void
        }) => void,
      ) => {
        callback({
          list: () => agents,
          update: (id, update) => {
            const target = agents.find((agent) => agent.id === id)
            if (target !== undefined) update(target as never)
          },
        })
        return { dispose: async () => undefined }
      },
    },
    session: {
      get: async (input: { readonly sessionID: string }) => readSession(input.sessionID),
    },
    permission: {
      assert: async (input: { readonly sessionID: string; readonly action: string; readonly source?: { readonly id?: string } }) => {
        const id = `ask_${++askCount}`
        if (options.permissionAssert !== undefined) {
          pending.set(id, { id, sessionID: input.sessionID, action: input.action, ...(input.source?.id === undefined ? {} : { callID: input.source.id }) })
          try {
            await options.permissionAssert(input, id)
          } finally {
            pending.delete(id)
          }
          return
        }
        return undefined
      },
      hook: async (name: "evaluate", callback: (event: GuardEvent) => void | Promise<void>) => {
        if (name === "evaluate") evaluateHooks.push(callback)
        return { dispose: async () => undefined }
      },
      list: async () => [...pending.values()].map((ask) => ({ id: ask.id, source: { type: "tool" as const, messageID: "msg_rpc", id: ask.callID ?? ask.id } })),
      reply: async (input: { readonly requestID: string; readonly decision: "reject"; readonly message?: string }) => {
        replies.push(`${input.requestID}:${input.decision}`)
        pending.delete(input.requestID)
      },
    },
    tool: {
      list: async () => [],
      transform: async (callback: (editor: { namespace: () => undefined; add: () => undefined; list: () => readonly never[]; update: () => undefined }) => void) => {
        callback({ namespace: () => undefined, add: () => undefined, list: () => [], update: () => undefined })
        return { dispose: async () => undefined }
      },
    },
    rpc: {
      register: async (_definition: unknown, handlers: Record<string, (raw: unknown, call: unknown) => Promise<unknown>>) => {
        rpcHandlers = handlers as unknown as typeof rpcHandlers
        return {
          events: {
            emit: async (event: string, data: unknown) => {
              emitted.push({ event, data })
            },
          },
          dispose: async () => undefined,
        }
      },
    },
  } as unknown as RegisterContext

  const allowance = createMcpActionAllowance({ plugin: manifest.plugin.name, aliases: ["work", "personal"], manifest, routes: MCP_ROUTES })
  const registration: Registration = await register(context, manifest, run.handlers, {
    execution: { path: journalPath },
    telemetry: { version: VERSION },
    mcpGuard: { actions: allowance, classifyMcpCall },
    ...(options.signedGrants === false
      ? {}
      : {
          grant: {
            keys: kids,
            audience: FIXTURE_PACKAGE,
            store: {
              async consume(claims) {
                if (used.has(claims.jti)) return false
                used.add(claims.jti)
                return true
              },
            },
            now: () => FIXTURE_NOW,
          },
        }),
  })

  const installed = {
    package: FIXTURE_PACKAGE,
    version: VERSION,
    directory: process.cwd(),
    manifest,
    hash: manifestHash(manifest),
  }

  const host: ActHost = {
    async openSession(request) {
      const sessionID = `ses_act_${++nextSession}`
      sessions.set(sessionID, { agent: "build", permissions: request.rules })
      return { sessionID, close: async () => void sessions.delete(sessionID) }
    },
    async status() {
      return { accounts: [{ alias: "work", state: "ready" }, { alias: "personal", state: "ready" }] }
    },
    async call(request) {
      const handler = rpcHandlers[request.method]
      if (handler === undefined) throw new Error(`no RPC method ${request.method}`)
      const signal = request.signal ?? new AbortController().signal
      const raw: Record<string, unknown> = {
        sessionID: request.sessionID,
        input: request.input,
        ...(request.grant === undefined ? {} : { grant: request.grant }),
        ...(request.consumer === undefined ? {} : { consumer: request.consumer }),
        ...(request.traceparent === undefined ? {} : { traceparent: request.traceparent }),
        ...(request.tracestate === undefined ? {} : { tracestate: request.tracestate }),
      }
      return handler(raw, {
        signal,
        ...(request.traceparent === undefined ? {} : { traceparent: request.traceparent }),
        ...(request.tracestate === undefined ? {} : { tracestate: request.tracestate }),
        error: (_type: "failed", message: string, data: { readonly code: string; readonly next: string }) => {
          throw Object.assign(new Error(`${data.code}: ${message}`), { code: data.code, next: data.next, data })
        },
      })
    },
  }

  const callRpc: RegisterFixture["callRpc"] = async (method, input, callOptions = {}) => {
    const handler = rpcHandlers[method]
    if (handler === undefined) return { ok: false, code: "UNAVAILABLE", message: `no RPC method ${method}` }
    const signal = callOptions.signal ?? new AbortController().signal
    const raw: Record<string, unknown> = {
      sessionID: callOptions.sessionID ?? "ses_act_fixture",
      input,
      ...(callOptions.grant === undefined ? {} : { grant: callOptions.grant }),
      ...(callOptions.consumer === undefined ? {} : { consumer: callOptions.consumer }),
    }
    try {
      const value = await handler(raw, {
        signal,
        error: (_type: "failed", message: string, data: { readonly code: string; readonly next: string }) => {
          throw Object.assign(new Error(`${data.code}: ${message}`), { code: data.code, next: data.next, data })
        },
      })
      return { ok: true, value }
    } catch (error) {
      const record = error as { readonly code?: string; readonly message?: string; readonly next?: string; readonly data?: { readonly code?: string; readonly next?: string } }
      const next = record.next ?? record.data?.next
      return {
        ok: false,
        code: record.code ?? record.data?.code ?? "UNAVAILABLE",
        message: record.message ?? String(error),
        ...(next === undefined ? {} : { next }),
      }
    }
  }

  const signCommit: RegisterFixture["signCommit"] = (grantInput) => {
    return signGrant({
      key: privateKey,
      kid: "host_fixture",
      audience: grantInput.aud ?? FIXTURE_PACKAGE,
      consumer: grantInput.consumer ?? FIXTURE_CONSUMER,
      capability: grantInput.capability ?? `x.${grantInput.method}`,
      account: grantInput.account,
      act: grantInput.audit ?? grantInput.action,
      input: grantInput.input ?? { planId: grantInput.planId },
      manifest: grantInput.manifest ?? installed.hash,
      iat: grantInput.iat ?? FIXTURE_NOW - 5,
      exp: grantInput.exp ?? FIXTURE_NOW + 55,
      jti: grantInput.jti ?? `fixture_jti_${++nextFixtureJti}`,
      cfm: true,
    })
  }

  const runAction: RegisterFixture["runAction"] = async (action, phase, actionOptions = {}) => {
    const grant = {
      consumer: actionOptions.consumer ?? FIXTURE_CONSUMER,
      action,
      account: actionOptions.account ?? "work",
      manifestHash: installed.hash,
    }
    return act(host, {
      installed,
      action,
      grant,
      consumer: actionOptions.consumer ?? FIXTURE_CONSUMER,
      phase,
      ...(phase === "preview"
        ? { input: actionOptions.input ?? {} }
        : { planId: actionOptions.planId ?? "", ...(actionOptions.grantToken === undefined ? {} : { grantToken: actionOptions.grantToken }) }),
      ...(actionOptions.signal === undefined ? {} : { signal: actionOptions.signal }),
    })
  }

  return {
    fake: run.fake,
    handlers: run.handlers,
    observations: run.observations,
    emitted,
    replies,
    host,
    installed,
    allowance,
    async evaluate(event) {
      for (const hook of evaluateHooks) await hook(event)
    },
    signCommit,
    callRpc,
    runAction,
    async dispose() {
      await registration.dispose()
      if (journalDir !== undefined) rmSync(journalDir, { recursive: true, force: true })
    },
  }
}
