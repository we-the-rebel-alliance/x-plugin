/**
 * Model-free packed host proof for the programmatic X synthetic fixture.
 *
 * The packed tarball's `dist/index.js` entry is checked byte for byte against the committed bundle before the real
 * OpenCode 2.6.7 SDK host loads it. Every plugin callback runs against the fixture provider with model-free queue
 * activation (`resume: false`), and prompt errors propagate. The proof covers all 13 action pairs, including the local
 * revoke action with real host alias and connection state, exact attempts including failed extras, exact results and
 * complete state for both aliases, explicit permission decline, actual once approval, replay with zero second attempts,
 * account routing and cursor restarts for mentions, bookmarks and the home timeline. The pinned v0.8.3 conformance
 * worker is deliberately not invoked.
 */
import { createHash } from "node:crypto"
import { spawnSync } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { afterAll, beforeAll, describe, expect, test } from "vitest"
import type { Plugin } from "@opencode/plugin"
import { OpenCode } from "@opencode/sdk"
import type { PermissionRule } from "@we-the-rebel-alliance/plugin-contract/access"
import { manifest } from "../../src/manifest.js"
import { applyExpectedTransition, sameJson } from "../support/synthetic-effects.js"
import {
  X_EXPECTED_EFFECTS,
  X_FIXTURE_ALIASES,
  createXFixtureProvider,
  createXFixtureState,
  xSyntheticFixture,
  type XFixtureAttempt,
  type XFixtureProvider,
  type XFixtureState,
} from "../conformance/synthetic-fixture.js"

const OPEN: readonly PermissionRule[] = [{ action: "*", resource: "*", effect: "allow" }]
const ENV_KEYS = [
  "HOME",
  "XDG_CONFIG_HOME",
  "XDG_CACHE_HOME",
  "XDG_DATA_HOME",
  "XDG_STATE_HOME",
  "X_CLIENT_ID",
  "X_OAUTH_REDIRECT_URI",
  "X_OAUTH_CALLBACK_PORT",
] as const
const root = fileURLToPath(new URL("../..", import.meta.url))
const scratch = mkdtempSync(join(tmpdir(), "x-fixture-pack-"))
const directories: string[] = []

let packedEntry = ""
let packedHash = ""
let committedHash = ""
let packedEqualCommitted = false

beforeAll(() => {
  const committed = readFileSync(join(root, "dist", "index.js"))
  committedHash = createHash("sha256").update(committed).digest("hex")
  const packed = spawnSync("npm", ["pack", "--json", "--ignore-scripts", "--offline", "--pack-destination", scratch], {
    cwd: root,
    encoding: "utf8",
    env: { ...process.env, npm_config_update_notifier: "false" },
  })
  if (packed.error) throw packed.error
  if (packed.status !== 0) throw new Error(`npm pack failed (${String(packed.status)}):\n${packed.stderr}\n${packed.stdout}`)
  const parsed = JSON.parse(packed.stdout) as { readonly filename: string }[]
  const tarball = join(scratch, parsed[0]!.filename)
  const extracted = join(scratch, "extract")
  mkdirSync(extracted)
  const untar = spawnSync("tar", ["-xzf", tarball, "-C", extracted], { encoding: "utf8" })
  if (untar.error) throw untar.error
  if (untar.status !== 0) throw new Error(`tar failed (${String(untar.status)}):\n${untar.stderr}`)
  const packageDir = join(extracted, "package")
  packedEntry = join(packageDir, "dist", "index.js")
  const bytes = readFileSync(packedEntry)
  packedHash = createHash("sha256").update(bytes).digest("hex")
  packedEqualCommitted = bytes.equals(committed)
  symlinkSync(join(root, "node_modules"), join(packageDir, "node_modules"), "dir")
}, 120_000)

afterAll(() => {
  for (const directory of directories) rmSync(directory, { recursive: true, force: true })
  rmSync(scratch, { recursive: true, force: true })
})

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

type SdkHost = Awaited<ReturnType<typeof OpenCode.create>>
type RpcResult =
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false; readonly code: string; readonly message: string }

interface SyntheticConnection {
  readonly integrationID: string
  readonly account: string
  status: { readonly status: string; readonly message?: string }
}

interface IntegrationStatusCall {
  readonly integrationID: string
  readonly status: { readonly status: string; readonly message?: string }
}

interface HostHandle {
  readonly opencode: SdkHost
  readonly directory: string
  readonly connections: Map<string, SyntheticConnection>
  readonly integrationStatusCalls: IntegrationStatusCall[]
  rpc(method: string, input: unknown, sessionID: string): Promise<RpcResult>
  session(rules: readonly PermissionRule[]): Promise<string>
  close(): Promise<void>
}

interface HostOptions {
  readonly provider: XFixtureProvider
  readonly directory?: string
  readonly options?: Readonly<Record<string, unknown>>
}

function answerPermissions(
  opencode: SdkHost,
  sessionID: string,
  decision: "once" | "reject",
): { readonly replied: () => number; readonly actions: () => readonly string[]; readonly stop: () => Promise<void> } {
  let replied = 0
  let done = false
  const seen = new Set<string>()
  const actions: string[] = []
  const permission = (
    opencode as unknown as {
      readonly permission?: {
        list(input: { readonly sessionID: string }): Promise<unknown>
        reply(input: { readonly sessionID: string; readonly requestID: string; readonly decision: string }): Promise<unknown>
      }
    }
  ).permission
  const loop = (async () => {
    while (!done && permission !== undefined) {
      let listed: unknown
      try {
        listed = await permission.list({ sessionID })
      } catch {
        await sleep(5)
        continue
      }
      const rows = (
        Array.isArray(listed) ? listed : ((listed as { readonly data?: unknown[] } | undefined)?.data ?? [])
      ) as readonly Record<string, unknown>[]
      for (const row of rows) {
        const id = row["id"]
        if (typeof id !== "string" || seen.has(id)) continue
        seen.add(id)
        replied += 1
        if (typeof row["action"] === "string") actions.push(row["action"])
        await permission.reply({ sessionID, requestID: id, decision }).catch(() => undefined)
      }
      if (!done) await sleep(5)
    }
  })()
  return {
    replied: () => replied,
    actions: () => [...actions],
    async stop() {
      done = true
      await loop.catch(() => undefined)
    },
  }
}

async function startFixtureHost(config: HostOptions): Promise<HostHandle> {
  const directory = config.directory ?? mkdtempSync(join(tmpdir(), "x-fixture-host-"))
  if (config.directory === undefined) directories.push(directory)
  for (const part of ["home", "config", "cache", "data", "state"]) mkdirSync(join(directory, part), { recursive: true })
  const previous = new Map<string, string | undefined>()
  for (const key of ENV_KEYS) {
    previous.set(key, process.env[key])
  }
  process.env["HOME"] = join(directory, "home")
  process.env["XDG_CONFIG_HOME"] = join(directory, "config")
  process.env["XDG_CACHE_HOME"] = join(directory, "cache")
  process.env["XDG_DATA_HOME"] = join(directory, "data")
  process.env["XDG_STATE_HOME"] = join(directory, "state")
  delete process.env["X_CLIENT_ID"]
  delete process.env["X_OAUTH_REDIRECT_URI"]
  delete process.env["X_OAUTH_CALLBACK_PORT"]

  const loaded = (await import(pathToFileURL(packedEntry).href)) as { readonly default: Plugin.Plugin }
  const definition = loaded.default
  const servers = new Map<string, unknown>()
  const connections = new Map<string, SyntheticConnection>()
  const integrationStatusCalls: IntegrationStatusCall[] = []
  for (const alias of X_FIXTURE_ALIASES) {
    const name = `x-${alias}`
    connections.set(name, { integrationID: name, account: alias, status: { status: "connected" } })
  }
  const pluginOptions = config.options ?? {
    access: "all",
    accounts: { work: {}, personal: {} },
  }
  const provider = config.provider
  const plugin: Plugin.Plugin = {
    id: definition.id,
    async setup(context) {
      const real = context as unknown as Record<string, unknown>
      const realTool = real["tool"] as Record<string, unknown>
      const tool = new Proxy(realTool, {
        get(target, property) {
          if (property === "list") return async () => provider.ctx.tool.list()
          const value = Reflect.get(target, property)
          return typeof value === "function" ? value.bind(target) : value
        },
      })
      const realMcp = real["mcp"] as Record<string, unknown>
      const mcp = new Proxy(realMcp, {
        get(target, property) {
          if (property === "list") {
            return async () => ({
              data: [...servers.keys()].map((name) => ({
                name,
                integrationID: name,
                status: connections.get(name)?.status ?? { status: "connected" },
              })),
            })
          }
          if (property === "transform") {
            return async (callback: (editor: unknown) => void | Promise<void>) => {
              const added = new Set<string>()
              const editor = {
                list: () => [...servers.entries()],
                get: (name: string) => servers.get(name),
                set: (name: string, serverConfig: unknown) => {
                  servers.set(name, serverConfig)
                  added.add(name)
                },
                update: (name: string, update: (serverConfig: unknown) => void) => {
                  const held = servers.get(name)
                  if (held !== undefined) {
                    const copy = structuredClone(held)
                    update(copy)
                    servers.set(name, copy)
                  }
                },
                remove: (name: string) => {
                  servers.delete(name)
                  added.delete(name)
                },
              }
              await callback(editor)
              return {
                dispose: async () => {
                  for (const name of added) servers.delete(name)
                },
              }
            }
          }
          if (property === "reload") return async () => undefined
          const value = Reflect.get(target, property)
          return typeof value === "function" ? value.bind(target) : value
        },
      })
      const integration = {
        connection: {
          active: async (integrationID: string) => {
            const entry = connections.get(integrationID)
            return entry !== undefined && entry.status.status === "connected"
              ? { integrationID: entry.integrationID, account: entry.account }
              : undefined
          },
          resolve: async (connection: unknown) => {
            if (typeof connection !== "object" || connection === null) return undefined
            const account = (connection as { readonly account?: unknown }).account
            if (account !== "work" && account !== "personal") return undefined
            return {
              type: "oauth",
              access: `synthetic-x-${account}`,
              refresh: `synthetic-refresh-x-${account}`,
              metadata: { account },
            }
          },
          status: async (input: { readonly integrationID: string; readonly status: { readonly status: string; readonly message?: string } }) => {
            const entry = connections.get(input.integrationID)
            if (entry !== undefined) entry.status = input.status
            integrationStatusCalls.push({ integrationID: input.integrationID, status: input.status })
            return undefined
          },
        },
      }
      const proxy = new Proxy(context, {
        get(target, property) {
          if (property === "options") return pluginOptions
          if (property === "tool") return tool
          if (property === "mcp") return mcp
          if (property === "integration") return integration
          return Reflect.get(target, property)
        },
      })
      return definition.setup(proxy as never)
    },
  }
  const opencode = await OpenCode.create({
    plugins: [plugin],
    config: { directory },
    app: { name: "opencode", version: "2.6.7" },
    log: { level: "error", emit: () => undefined },
  })
  let opened = true
  const closeHost = async () => {
    if (!opened) return
    opened = false
    await opencode.close().catch(() => undefined)
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
  try {
    const activation = await opencode.sessions.create({ location: { directory }, agent: "build", permissions: OPEN })
    await opencode.sessions.prompt({
      sessionID: activation.id,
      text: "activate the synthetic fixture host",
      delivery: "queue",
      resume: false,
    })
    let active = false
    for (let attempt = 0; attempt < 200 && !active; attempt += 1) {
      const listed = await opencode.plugin.list({ location: { directory } }).catch(() => ({ data: [] as { id?: string }[] }))
      active = listed.data.some((entry: { id?: string }) => entry.id === definition.id)
      if (!active) await sleep(25)
    }
    if (!active) throw new Error("the synthetic fixture plugin did not activate")
    const rpc = async (method: string, input: unknown, sessionID: string): Promise<RpcResult> => {
      try {
        const answer = await opencode.rpc.call({
          rpcID: definition.id,
          method,
          input: { sessionID, input },
          location: { directory },
        })
        const value = typeof answer === "object" && answer !== null && "output" in answer ? (answer as { readonly output: unknown }).output : answer
        return { ok: true, value }
      } catch (error) {
        const held = error as { readonly message?: unknown; readonly data?: unknown; readonly code?: unknown }
        const data = typeof held?.data === "object" && held.data !== null ? (held.data as Record<string, unknown>) : {}
        const parts = [held?.message, data["message"], data["next"], String(error)].filter((part): part is string => typeof part === "string")
        const message = parts.join(" ")
        const code =
          typeof data["code"] === "string"
            ? data["code"]
            : typeof held?.code === "string"
              ? held.code
              : (/(?:^|\s)([A-Z][A-Z0-9_]+):/.exec(message)?.[1] ?? "UNAVAILABLE")
        return { ok: false, code, message }
      }
    }
    return {
      opencode,
      directory,
      connections,
      integrationStatusCalls,
      rpc,
      async session(rules) {
        const created = await opencode.sessions.create({ location: { directory }, agent: "build", permissions: rules })
        return created.id
      },
      close: closeHost,
    }
  } catch (error) {
    await closeHost()
    throw error
  }
}

const actionTool: Readonly<Record<string, string>> = {
  "x.post-create": "create_posts",
  "x.post-reply": "create_posts",
  "x.post-quote": "create_posts",
  "x.post-edit": "create_posts",
  "x.chat-send": "send_chat_message",
  "x.bookmark-add": "create_users_bookmark",
  "x.bookmark-remove": "delete_users_bookmark",
  "x.chat-read": "mark_chat_conversation_read",
  "x.chat-archive": "archive_chat_conversation",
  "x.article-draft": "article_create_draft",
  "x.chat-unread": "mark_chat_conversation_unread",
  "x.chat-unarchive": "unarchive_chat_conversation",
}

function expectedAttempts(actionId: string, input: Readonly<Record<string, unknown>>): readonly XFixtureAttempt[] {
  const base = { server: "x-work", account: "work", ok: true }
  switch (actionId) {
    case "x.post-create":
      return [{ ...base, tool: "create_posts", arguments: { text: input["text"] } }]
    case "x.post-reply":
      return [
        {
          ...base,
          tool: "create_posts",
          arguments: { text: input["text"], reply: { in_reply_to_tweet_id: input["reply_to"] } },
        },
      ]
    case "x.post-quote":
      return [{ ...base, tool: "create_posts", arguments: { text: input["text"], quote_tweet_id: input["quote"] } }]
    case "x.post-edit":
      return [
        {
          ...base,
          tool: "create_posts",
          arguments: { text: input["text"], edit_options: { previous_post_id: input["edit_previous_post_id"] } },
        },
      ]
    case "x.chat-send":
      return [
        {
          ...base,
          tool: "send_chat_message",
          arguments: {
            id: input["conversation_id"],
            message_id: input["message_id"],
            content: { message: { text: input["text"] } },
          },
        },
      ]
    case "x.bookmark-add":
      return [
        { ...base, tool: "get_users_me", arguments: { "user.fields": "username,name" } },
        { ...base, tool: "create_users_bookmark", arguments: { id: "1001", tweet_id: input["post_id"] } },
      ]
    case "x.bookmark-remove":
      return [
        { ...base, tool: "get_users_me", arguments: { "user.fields": "username,name" } },
        { ...base, tool: "delete_users_bookmark", arguments: { id: "1001", tweet_id: input["post_id"] } },
      ]
    case "x.chat-read":
      return [{ ...base, tool: "mark_chat_conversation_read", arguments: { id: input["conversation_id"] } }]
    case "x.chat-archive":
      return [{ ...base, tool: "archive_chat_conversation", arguments: { id: input["conversation_id"] } }]
    case "x.chat-unread":
      return [{ ...base, tool: "mark_chat_conversation_unread", arguments: { id: input["conversation_id"] } }]
    case "x.chat-unarchive":
      return [{ ...base, tool: "unarchive_chat_conversation", arguments: { id: input["conversation_id"] } }]
    case "x.article-draft":
      return [
        {
          ...base,
          tool: "article_create_draft",
          arguments: { title: input["title"], content_state: input["content_state"] },
        },
      ]
    default:
      throw new Error(`no expected attempts for ${actionId}`)
  }
}

function expectedCommit(actionId: string, input: Readonly<Record<string, unknown>>): unknown {
  const trust = "untrusted"
  switch (actionId) {
    case "x.post-create":
      return { output: { account: "work", text: input["text"], id: "9901", trust }, trust }
    case "x.post-reply":
      return { output: { account: "work", text: input["text"], reply_to: input["reply_to"], id: "9901", trust }, trust }
    case "x.post-quote":
      return { output: { account: "work", text: input["text"], quote: input["quote"], id: "9901", trust }, trust }
    case "x.post-edit":
      return {
        output: { account: "work", text: input["text"], edit_previous_post_id: input["edit_previous_post_id"], id: "9901", trust },
        trust,
      }
    case "x.chat-send":
      return {
        output: {
          account: "work",
          conversation_id: input["conversation_id"],
          message_id: input["message_id"],
          text: input["text"],
          trust,
        },
        trust,
      }
    case "x.bookmark-add":
    case "x.bookmark-remove":
      return { output: { account: "work", owner: "x:@anawork", user_id: "1001", post_id: input["post_id"], trust }, trust }
    case "x.chat-read":
    case "x.chat-archive":
    case "x.chat-unread":
    case "x.chat-unarchive":
      return { output: { account: "work", conversation_id: input["conversation_id"], trust }, trust }
    case "x.article-draft": {
      const content = input["content_state"] as { readonly blocks: readonly unknown[] }
      return { output: { account: "work", title: input["title"], blocks: content.blocks.length, id: "article_9501", trust }, trust }
    }
    default:
      throw new Error(`no expected commit for ${actionId}`)
  }
}

describe("the packed X synthetic fixture host proof", () => {
  test("packs the committed bundle byte for byte for the host entry", () => {
    expect(existsSync(packedEntry)).toBe(true)
    expect(packedEqualCommitted).toBe(true)
    expect(packedHash).toBe(committedHash)
    expect(packedHash).toMatch(/^[0-9a-f]{64}$/)
    const extractedPackage = JSON.parse(readFileSync(join(packedEntry, "..", "..", "package.json"), "utf8")) as { readonly version?: string }
    expect(extractedPackage.version).toBe("0.0.12")
  })

  test("drives all 12 non-revoke action pairs with exact attempts, results and complete state", { timeout: 240_000 }, async () => {
    const provider = createXFixtureProvider()
    const host = await startFixtureHost({ provider })
    try {
      const allow = await host.session(OPEN)
      for (const action of manifest.actions.filter((entry) => entry.id !== "x.revoke")) {
        provider.reset()
        provider.clearLog()
        const initial = structuredClone(provider.state) as unknown as XFixtureState
        const input = structuredClone(xSyntheticFixture.inputs[action.preview]!)
        const invalid = await host.rpc(action.preview, { account: "work", ...input, __undeclared_argument: "sentinel" }, allow)
        expect(invalid.ok, `${action.id} undeclared preview argument`).toBe(false)
        if (!invalid.ok) expect(invalid.message, action.id).toMatch(/INPUT_INVALID|breaks its schema|declared argument|unexpected|unrecognized|invalid/i)
        expect(provider.attempts, `${action.id} invalid preview attempts`).toEqual([])
        expect(provider.effects, `${action.id} invalid preview effects`).toEqual([])
        expect(provider.state, `${action.id} invalid preview state`).toEqual(initial)

        const preview = await host.rpc(action.preview, { account: "work", ...input }, allow)
        expect(preview.ok, `${action.id} preview: ${preview.ok ? "" : preview.message}`).toBe(true)
        if (!preview.ok) continue
        expect(provider.attempts, `${action.id} preview attempts`).toEqual([])
        expect(provider.effects, `${action.id} preview effects`).toEqual([])
        expect(provider.state, `${action.id} preview state`).toEqual(initial)
        const planId = (preview.value as { readonly planId?: unknown }).planId
        expect(typeof planId, action.id).toBe("string")

        const commit = await host.rpc(action.commit, { planId }, allow)
        expect(commit.ok, `${action.id} commit: ${commit.ok ? "" : commit.message}`).toBe(true)
        if (!commit.ok) continue
        const tool = actionTool[action.id]!
        const expectedEffect = X_EXPECTED_EFFECTS[action.commit]!
        const attempts = provider.attempts.map((attempt) => structuredClone(attempt))
        expect(attempts, `${action.id} exact attempts`).toEqual(expectedAttempts(action.id, input))
        expect(provider.effects, `${action.id} effect count`).toHaveLength(1)
        const recordedEffect = provider.effects[0]!
        expect(recordedEffect.tool, action.id).toBe(tool)
        expect(recordedEffect.account, action.id).toBe("work")
        expect(recordedEffect.effect, `${action.id} effect`).toEqual({
          operation: expectedEffect.operation,
          account: "work",
          target: expectedEffect.target,
          detail: { tool },
        })
        const expectedState = applyExpectedTransition(initial, expectedEffect.state)
        expect(provider.state, `${action.id} complete state`).toEqual(expectedState)
        expect((provider.state as unknown as XFixtureState).accounts.personal, `${action.id} sibling identity`).toEqual(initial.accounts.personal)
        expect(commit.value, `${action.id} exact result`).toEqual(expectedCommit(action.id, input))

        const attemptsAfter = provider.attempts.length
        const effectsAfter = provider.effects.length
        const stateAfter = structuredClone(provider.state)
        const replay = await host.rpc(action.commit, { planId }, allow)
        expect(replay.ok, `${action.id} replay`).toBe(true)
        if (replay.ok) expect(replay.value, `${action.id} replay result`).toEqual(commit.value)
        expect(provider.attempts, `${action.id} replay attempts`).toHaveLength(attemptsAfter)
        expect(provider.effects, `${action.id} replay effects`).toHaveLength(effectsAfter)
        expect(provider.state, `${action.id} replay state`).toEqual(stateAfter)
        expect(sameJson(provider.state, stateAfter), action.id).toBe(true)
      }
    } finally {
      await host.close()
    }
  })

  test("revokes one alias through the local host action with no provider call and complete alias state", { timeout: 120_000 }, async () => {
    const provider = createXFixtureProvider()
    const host = await startFixtureHost({ provider })
    try {
      const allow = await host.session(OPEN)
      const probeWork = await host.rpc("probe", { account: "work", source: "mentions" }, allow)
      expect(probeWork.ok).toBe(true)
      const probePersonal = await host.rpc("probe", { account: "personal", source: "mentions" }, allow)
      expect(probePersonal.ok).toBe(true)
      provider.clearLog()
      const statusBefore = await host.rpc("status", {}, allow)
      expect(statusBefore.ok).toBe(true)
      if (statusBefore.ok) {
        const answer = statusBefore.value as { readonly accounts: readonly { readonly alias: string; readonly state: string; readonly owner?: { readonly id: string } }[] }
        expect(answer.accounts.map((entry) => [entry.alias, entry.state, entry.owner?.id])).toEqual([
          ["work", "ready", "x:@anawork"],
          ["personal", "ready", "x:@anapersonal"],
        ])
      }
      const listBefore = await host.rpc("accounts_list", {}, allow)
      expect(listBefore.ok).toBe(true)
      if (!listBefore.ok) return
      const beforeAccounts = (listBefore.value as { readonly accounts: readonly Record<string, unknown>[] }).accounts
      expect(beforeAccounts).toEqual([
        { account: "work", userId: "1001", username: "anawork", name: "Ana Work", active: true },
        { account: "personal", userId: "1002", username: "anapersonal", name: "Ana Personal", active: true },
      ])
      const stateBefore = structuredClone(provider.state)
      const attemptsBefore = provider.attempts.length
      const effectsBefore = provider.effects.length

      const input = structuredClone(xSyntheticFixture.inputs["plan_revoke"]!)
      const invalid = await host.rpc("plan_revoke", { account: "work", ...input, __undeclared_argument: "sentinel" }, allow)
      expect(invalid.ok).toBe(false)
      const preview = await host.rpc("plan_revoke", { account: "work", ...input }, allow)
      expect(preview.ok, preview.ok ? "" : preview.message).toBe(true)
      if (!preview.ok) return
      const planId = (preview.value as { readonly planId?: unknown }).planId
      expect(typeof planId).toBe("string")
      expect(provider.attempts, "revoke preview attempted a provider call").toHaveLength(attemptsBefore)
      expect(provider.effects).toHaveLength(effectsBefore)
      const commit = await host.rpc("revoke", { planId }, allow)
      expect(commit.ok, commit.ok ? "" : commit.message).toBe(true)
      if (commit.ok) expect(commit.value).toEqual({ output: { account: "work", revoked: true }, trust: "untrusted" })
      expect(provider.attempts, "revoke called the provider").toHaveLength(attemptsBefore)
      expect(provider.effects, "revoke recorded a provider effect").toHaveLength(effectsBefore)
      expect(provider.state, "revoke changed provider state").toEqual(stateBefore)
      expect(host.integrationStatusCalls).toEqual([
        { integrationID: "x-work", status: { status: "needs_auth", message: "X sign-in revoked for this alias. Sign in again." } },
      ])
      expect(host.connections.get("x-work")?.status).toEqual({ status: "needs_auth", message: "X sign-in revoked for this alias. Sign in again." })
      expect(host.connections.get("x-personal")?.status).toEqual({ status: "connected" })

      const statusAfter = await host.rpc("status", {}, allow)
      expect(statusAfter.ok).toBe(true)
      if (statusAfter.ok) {
        const answer = statusAfter.value as {
          readonly state: string
          readonly accounts: readonly { readonly alias: string; readonly state: string; readonly owner?: { readonly id: string } }[]
        }
        expect(answer.state).toBe("needs_sign_in")
        expect(answer.accounts.map((entry) => [entry.alias, entry.state, entry.owner?.id])).toEqual([
          ["work", "needs_sign_in", undefined],
          ["personal", "ready", "x:@anapersonal"],
        ])
      }
      const listAfter = await host.rpc("accounts_list", {}, allow)
      expect(listAfter.ok).toBe(true)
      if (listAfter.ok) {
        const afterAccounts = (listAfter.value as { readonly accounts: readonly Record<string, unknown>[] }).accounts
        expect(afterAccounts).toEqual(beforeAccounts.filter((entry) => entry["account"] === "personal"))
        expect(afterAccounts).toEqual([{ account: "personal", userId: "1002", username: "anapersonal", name: "Ana Personal", active: true }])
      }
      expect(provider.effects, "post-revoke list recorded an effect").toHaveLength(effectsBefore)
      expect(provider.state, "post-revoke list changed provider state").toEqual(stateBefore)
      expect(provider.attempts.at(-1)).toMatchObject({ server: "x-personal", account: "personal", tool: "get_users_me", ok: true })
    } finally {
      await host.close()
    }
  })

  test("declines, approves once, counts prompts and replays without a second provider attempt", { timeout: 120_000 }, async () => {
    const provider = createXFixtureProvider()
    const host = await startFixtureHost({ provider })
    try {
      const allow = await host.session(OPEN)
      const ask = await host.session([...OPEN, { action: "x.commit_bookmark_add", resource: "*", effect: "ask" }])
      const input = structuredClone(xSyntheticFixture.inputs["plan_bookmark_add"]!)
      const preview = await host.rpc("plan_bookmark_add", { account: "work", ...input }, allow)
      expect(preview.ok, preview.ok ? "" : preview.message).toBe(true)
      if (!preview.ok) return
      const planId = (preview.value as { readonly planId?: unknown }).planId
      expect(typeof planId).toBe("string")
      expect(provider.attempts).toEqual([])
      expect(provider.effects).toEqual([])
      const initial = structuredClone(provider.state) as unknown as XFixtureState

      const rejecter = answerPermissions(host.opencode, ask, "reject")
      let declined: RpcResult
      try {
        declined = await host.rpc("commit_bookmark_add", { planId }, ask)
      } finally {
        await rejecter.stop()
      }
      expect(declined.ok).toBe(false)
      if (!declined.ok) expect(declined.code).toBe("PERMISSION_DENIED")
      expect(rejecter.replied()).toBe(1)
      expect(rejecter.actions()).toEqual(["x.commit_bookmark_add"])
      expect(provider.attempts, "declined commit reached the provider").toEqual([])
      expect(provider.effects, "declined commit recorded an effect").toEqual([])
      expect(provider.state, "declined commit changed state").toEqual(initial)

      const approver = answerPermissions(host.opencode, ask, "once")
      let approved: RpcResult
      try {
        approved = await host.rpc("commit_bookmark_add", { planId }, ask)
      } finally {
        await approver.stop()
      }
      expect(approved.ok, approved.ok ? "" : approved.message).toBe(true)
      if (!approved.ok) return
      expect(approver.replied()).toBe(1)
      expect(approver.actions()).toEqual(["x.commit_bookmark_add"])
      expect(provider.attempts).toEqual(expectedAttempts("x.bookmark-add", input))
      expect(provider.effects).toHaveLength(1)
      expect(approved.value).toEqual(expectedCommit("x.bookmark-add", input))
      const expectedState = applyExpectedTransition(initial, X_EXPECTED_EFFECTS["commit_bookmark_add"]!.state)
      expect(provider.state).toEqual(expectedState)
      const stateAfter = structuredClone(provider.state)
      const attemptsAfter = provider.attempts.length
      const effectsAfter = provider.effects.length

      const replaySession = await host.session([...OPEN, { action: "x.commit_bookmark_add", resource: "*", effect: "ask" }])
      const rejectReplay = answerPermissions(host.opencode, replaySession, "reject")
      let refusedReplay: RpcResult
      try {
        refusedReplay = await host.rpc("commit_bookmark_add", { planId }, replaySession)
      } finally {
        await rejectReplay.stop()
      }
      expect(refusedReplay.ok).toBe(false)
      if (!refusedReplay.ok) expect(refusedReplay.code).toBe("PERMISSION_DENIED")
      expect(rejectReplay.replied()).toBe(1)
      expect(provider.attempts, "rejected replay reached the provider").toHaveLength(attemptsAfter)
      expect(provider.effects, "rejected replay recorded an effect").toHaveLength(effectsAfter)
      expect(provider.state, "rejected replay changed state").toEqual(stateAfter)

      const allowedReplay = await host.rpc("commit_bookmark_add", { planId }, allow)
      expect(allowedReplay.ok, allowedReplay.ok ? "" : allowedReplay.message).toBe(true)
      if (allowedReplay.ok) expect(allowedReplay.value).toEqual(approved.value)
      expect(provider.attempts, "allowed replay reached the provider").toHaveLength(attemptsAfter)
      expect(provider.effects, "allowed replay recorded an effect").toHaveLength(effectsAfter)
      expect(provider.state, "allowed replay changed state").toEqual(stateAfter)
    } finally {
      await host.close()
    }
  })

  test("restarts the host and resumes mentions, bookmarks and timeline cursors with wrong alias and owner refusals", { timeout: 240_000 }, async () => {
    const provider = createXFixtureProvider()
    const location = mkdtempSync(join(tmpdir(), "x-fixture-cursors-"))
    directories.push(location)
    const feeds = ["mentions", "bookmarks", "timeline"] as const
    const expectedExternalIds: Readonly<Record<(typeof feeds)[number], readonly string[]>> = {
      mentions: ["9001", "9002"],
      bookmarks: ["bookmark:9101", "bookmark:9102"],
      timeline: ["9201", "9202"],
    }
    const feedTool: Readonly<Record<(typeof feeds)[number], string>> = {
      mentions: "get_users_mentions",
      bookmarks: "get_users_bookmarks",
      timeline: "get_users_timeline",
    }
    const captured = new Map<(typeof feeds)[number], { readonly cursor: string; readonly ids: string[] }>()
    const initialState = createXFixtureState()
    const first = await startFixtureHost({ provider, directory: location })
    try {
      const allow = await first.session(OPEN)
      for (const feed of feeds) {
        const page = await first.rpc(
          "events_list",
          { account: "work", source: feed, since: "2026-11-01T00:00:00.000Z", limit: 1 },
          allow,
        )
        expect(page.ok, `${feed} first page: ${page.ok ? "" : page.message}`).toBe(true)
        if (!page.ok) continue
        const value = page.value as { readonly events: readonly { readonly external_id: string }[]; readonly cursor: string }
        expect(value.events.length, `${feed} first page events`).toBeGreaterThan(0)
        expect(typeof value.cursor, feed).toBe("string")
        expect(value.cursor.length, feed).toBeGreaterThan(0)
        captured.set(feed, { cursor: value.cursor, ids: value.events.map((event) => event.external_id) })
      }
      expect(provider.effects).toEqual([])
      expect(provider.state).toEqual(initialState as unknown as Record<string, unknown>)
    } finally {
      await first.close()
    }

    for (const feed of feeds) {
      provider.clearLog()
      const second = await startFixtureHost({ provider, directory: location })
      try {
        const allow = await second.session(OPEN)
        const entry = captured.get(feed)!
        const resumed = await second.rpc("events_list", { account: "work", source: feed, cursor: entry.cursor, limit: 1 }, allow)
        expect(resumed.ok, `${feed} resumed: ${resumed.ok ? "" : resumed.message}`).toBe(true)
        if (!resumed.ok) continue
        const page = resumed.value as { readonly events: readonly { readonly external_id: string }[] }
        const secondIds = page.events.map((event) => event.external_id)
        expect(secondIds.length, `${feed} resumed page is empty`).toBeGreaterThan(0)
        expect(secondIds.some((id) => entry.ids.includes(id)), `${feed} repeated an earlier id`).toBe(false)
        expect([...entry.ids, ...secondIds].sort(), `${feed} lost ids`).toEqual([...expectedExternalIds[feed]].sort())
        expect(provider.effects).toEqual([])
        expect(provider.state).toEqual(initialState as unknown as Record<string, unknown>)
        expect(provider.attempts.every((attempt) => attempt.account === "work")).toBe(true)
        expect(new Set(provider.attempts.map((attempt) => attempt.tool))).toEqual(new Set(["get_users_me", feedTool[feed]]))

        provider.clearLog()
        const beforeCross = structuredClone(provider.state)
        const crossed = await second.rpc("events_list", { account: "personal", source: feed, cursor: entry.cursor, limit: 1 }, allow)
        expect(crossed.ok, `${feed} wrong alias cursor`).toBe(false)
        if (!crossed.ok) expect(crossed.code, feed).toBe("CURSOR_INVALID")
        expect(provider.attempts, `${feed} wrong alias attempts`).toEqual([])
        expect(provider.effects).toEqual([])
        expect(provider.state).toEqual(beforeCross)
      } finally {
        await second.close()
      }
    }

    const ownerState = createXFixtureState()
    ;(ownerState.accounts.work.user as { id: string; username: string; name: string }).id = "1099"
    ;(ownerState.accounts.work.user as { id: string; username: string; name: string }).username = "anaother"
    ;(ownerState.accounts.work.user as { id: string; username: string; name: string }).name = "Ana Other"
    const ownerProvider = createXFixtureProvider(ownerState)
    const ownerHost = await startFixtureHost({ provider: ownerProvider })
    try {
      const allow = await ownerHost.session(OPEN)
      const mentions = captured.get("mentions")!
      const beforeOwner = structuredClone(ownerProvider.state)
      const wrongOwner = await ownerHost.rpc("events_list", { account: "work", source: "mentions", cursor: mentions.cursor, limit: 1 }, allow)
      expect(wrongOwner.ok, "wrong owner cursor").toBe(false)
      if (!wrongOwner.ok) expect(wrongOwner.code).toBe("CURSOR_INVALID")
      expect(ownerProvider.attempts, "wrong owner attempts").toEqual([
        { server: "x-work", account: "work", tool: "get_users_me", arguments: { "user.fields": "username,name" }, ok: true },
      ])
      expect(ownerProvider.effects).toEqual([])
      expect(ownerProvider.state).toEqual(beforeOwner)
    } finally {
      await ownerHost.close()
    }
  })
})
