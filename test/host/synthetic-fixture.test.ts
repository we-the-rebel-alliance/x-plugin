/**
 * Model-free packed host proof for the programmatic X synthetic fixture.
 *
 * The packed tarball's `dist/index.js` entry is checked byte for byte against the committed bundle before the real
 * OpenCode 2.6.7 SDK host loads it. Every callback runs against the fixture provider with model-free queue activation
 * (`resume: false`), and prompt errors propagate. The proof covers all 13 action pairs, full previews, exact attempts
 * and complete state, fresh permission asks for every protected call, local revoke refusal, replay and reopen without
 * recreating a connection, applied-write lost response and replay, all 44 raw MCP mutations through the registered
 * packed MCP guard and routing, and cursor continuation, terminal resumes, time filters and wrong-owner controls for
 * mentions, bookmarks and the timeline. The pinned v0.8.3 conformance worker is deliberately not invoked.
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
import { toolAction, type PermissionRule } from "@we-the-rebel-alliance/plugin-contract/access"
import { accountName } from "@we-the-rebel-alliance/plugin-contract/accounts"
import { manifest } from "../../src/manifest.js"
import { applyExpectedTransition, sameJson } from "../support/synthetic-effects.js"
import { expectedXAnswer } from "../support/synthetic-answers.js"
import {
  X_EXPECTED_EFFECTS,
  X_FIXTURE_ALIASES,
  X_MCP_TOOL_SPECS,
  X_PLUGIN_NAME,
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
const COST_NOTE = "X's effective per-call USD price depends on app type and UTC-day deduplication; the limit bounds metered units."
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
interface HostFailure {
  readonly tag?: string | undefined
  readonly type?: string | undefined
  readonly message: string
  readonly data?: unknown
  readonly error?: unknown
  readonly metadata?: unknown
}
type RpcResult =
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false; readonly failure: HostFailure }

interface SyntheticConnection {
  readonly integrationID: string
  readonly account: string
  status: { readonly status: string; readonly message?: string }
}

interface IntegrationStatusCall {
  readonly integrationID: string
  readonly status: { readonly status: string; readonly message?: string }
}

interface ObservedAsk {
  readonly id: string
  readonly sessionID: string
  readonly action: string
  readonly resources: readonly string[]
  readonly metadata?: Readonly<Record<string, unknown>> | undefined
  readonly source?: unknown
}

interface PermissionAnswerer {
  readonly decision: () => "once" | "reject"
  readonly replied: () => number
  readonly asks: () => readonly ObservedAsk[]
  readonly replies: () => readonly { readonly requestID: string; readonly decision: string }[]
  readonly errors: () => readonly string[]
  readonly stop: () => Promise<void>
}

interface HostHandle {
  readonly opencode: SdkHost
  readonly directory: string
  readonly simulatedConnections: Map<string, SyntheticConnection>
  readonly integrationStatusCalls: IntegrationStatusCall[]
  rpc(method: string, input: unknown, sessionID: string): Promise<RpcResult>
  invokeRaw(alias: "work" | "personal", tool: string, args: unknown, sessionID: string): Promise<RpcResult>
  session(rules: readonly PermissionRule[]): Promise<string>
  close(): Promise<void>
}

interface HostOptions {
  readonly provider: XFixtureProvider
  readonly directory?: string
  readonly options?: Readonly<Record<string, unknown>>
  readonly simulatedConnections?: Map<string, SyntheticConnection>
  readonly integrationStatusCalls?: IntegrationStatusCall[]
  readonly exposeRawTools?: boolean
}

function answerPermissions(
  opencode: SdkHost,
  sessionID: string,
  decision: "once" | "reject",
  options: { readonly beforeReply?: (ask: ObservedAsk) => void | Promise<void> } = {},
): PermissionAnswerer {
  let replied = 0
  let done = false
  const seen = new Set<string>()
  const asks: ObservedAsk[] = []
  const replies: { readonly requestID: string; readonly decision: string }[] = []
  const errors: string[] = []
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
      } catch (error) {
        errors.push(error instanceof Error ? error.message : String(error))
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
        const action = typeof row["action"] === "string" ? row["action"] : ""
        const resources = Array.isArray(row["resources"]) ? row["resources"].filter((entry): entry is string => typeof entry === "string") : []
        const metadata =
          typeof row["metadata"] === "object" && row["metadata"] !== null
            ? (row["metadata"] as Readonly<Record<string, unknown>>)
            : undefined
        const ask: ObservedAsk = {
          id,
          sessionID: typeof row["sessionID"] === "string" ? row["sessionID"] : sessionID,
          action,
          resources,
          ...(metadata === undefined ? {} : { metadata }),
          source: row["source"],
        }
        asks.push(ask)
        try {
          await options.beforeReply?.(ask)
        } catch (error) {
          errors.push(error instanceof Error ? error.message : String(error))
          await permission.reply({ sessionID, requestID: id, decision: "reject" }).catch(() => undefined)
          continue
        }
        try {
          await permission.reply({ sessionID, requestID: id, decision })
          replied += 1
          replies.push({ requestID: id, decision })
        } catch (error) {
          errors.push(error instanceof Error ? error.message : String(error))
        }
      }
      if (!done) await sleep(5)
    }
  })()
  return {
    decision: () => decision,
    replied: () => replied,
    asks: () => [...asks],
    replies: () => [...replies],
    errors: () => [...errors],
    async stop() {
      done = true
      await loop.catch((error) => {
        errors.push(error instanceof Error ? error.message : String(error))
      })
    },
  }
}

function hostFailure(error: unknown): HostFailure {
  const held = typeof error === "object" && error !== null ? (error as Record<string, unknown>) : {}
  const message = typeof held["message"] === "string" ? held["message"] : String(error)
  return {
    ...(typeof held["_tag"] === "string" ? { tag: held["_tag"] } : {}),
    ...(typeof held["type"] === "string" ? { type: held["type"] } : {}),
    message,
    ...(Object.hasOwn(held, "data") ? { data: held["data"] } : {}),
    ...(Object.hasOwn(held, "error") ? { error: held["error"] } : {}),
    ...(Object.hasOwn(held, "metadata") ? { metadata: held["metadata"] } : {}),
  }
}

async function startFixtureHost(config: HostOptions): Promise<HostHandle> {
  const directory = config.directory ?? mkdtempSync(join(tmpdir(), "x-fixture-host-"))
  if (config.directory === undefined) directories.push(directory)
  for (const part of ["home", "config", "cache", "data", "state"]) mkdirSync(join(directory, part), { recursive: true })
  const previous = new Map<string, string | undefined>()
  for (const key of ENV_KEYS) previous.set(key, process.env[key])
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
  const simulatedConnections = config.simulatedConnections ?? new Map<string, SyntheticConnection>()
  for (const alias of X_FIXTURE_ALIASES) {
    const name = accountName(X_PLUGIN_NAME, alias)
    if (!simulatedConnections.has(name)) {
      simulatedConnections.set(name, { integrationID: name, account: alias, status: { status: "connected" } })
    }
  }
  const integrationStatusCalls = config.integrationStatusCalls ?? []
  const pluginOptions = config.options ?? { access: "all", accounts: { work: {}, personal: {} } }
  const provider = config.provider
  const providerTools = await provider.ctx.tool.list()
  const providerExecutor = new Map(providerTools.map((tool) => [tool.id, tool.execute] as const))
  interface RawToolEntry {
    readonly id: string
    readonly name: string
    readonly description: string
    readonly input: Readonly<Record<string, unknown>>
    readonly output: Readonly<Record<string, unknown>>
    readonly options: Readonly<Record<string, unknown>>
    execute: (input: unknown, context: unknown) => Promise<unknown>
  }
  const rawTools = new Map<string, RawToolEntry>()
  if (config.exposeRawTools === true) {
    for (const alias of X_FIXTURE_ALIASES) {
      const server = accountName(X_PLUGIN_NAME, alias)
      for (const spec of X_MCP_TOOL_SPECS) {
        const id = toolAction(server, spec.name)
        const execute = providerExecutor.get(id)
        if (execute === undefined) throw new Error(`the fixture provider has no tool ${id}`)
        rawTools.set(id, {
          id,
          name: spec.name,
          description: `Synthetic MCP ${spec.name} on ${server}`,
          input: { type: "object", additionalProperties: true },
          output: {},
          options: { namespace: server.replace(/[^a-zA-Z0-9_-]/g, "_"), codemode: true },
          execute: (input, context) => execute(input, context),
        })
      }
    }
  }
  let rawCallSequence = 0
  const plugin: Plugin.Plugin = {
    id: definition.id,
    async setup(context) {
      const real = context as unknown as Record<string, unknown>
      const realTool = real["tool"] as Record<string, unknown>
      const tool = new Proxy(realTool, {
        get(target, property) {
          if (property === "list") return async () => provider.ctx.tool.list()
          if (property === "transform") {
            return async (callback: (editor: unknown) => void | Promise<void>) => {
              const realHandle = await (
                target["transform"] as (cb: (editor: unknown) => void | Promise<void>) => Promise<unknown>
              )((realEditor: unknown) => {
                const editor = realEditor as Record<string, unknown>
                const proxyEditor = {
                  list: () => {
                    const base = typeof editor["list"] === "function" ? (editor["list"] as () => readonly Record<string, unknown>[])() : []
                    return [...base, ...rawTools.values()]
                  },
                  get: (id: string) =>
                    rawTools.get(id) ?? (typeof editor["get"] === "function" ? (editor["get"] as (key: string) => unknown)(id) : undefined),
                  namespace: (namespace: unknown) =>
                    typeof editor["namespace"] === "function" ? (editor["namespace"] as (value: unknown) => void)(namespace) : undefined,
                  add: (entry: unknown) =>
                    typeof editor["add"] === "function" ? (editor["add"] as (value: unknown) => void)(entry) : undefined,
                  update: (id: string, update: (entry: Record<string, unknown>) => void) => {
                    const held = rawTools.get(id)
                    if (held !== undefined) {
                      const copy = { ...held }
                      update(copy as unknown as Record<string, unknown>)
                      rawTools.set(id, copy)
                      return
                    }
                    if (typeof editor["update"] === "function") {
                      ;(editor["update"] as (key: string, fn: (entry: Record<string, unknown>) => void) => void)(id, update)
                    }
                  },
                  remove: (id: string) => {
                    if (rawTools.delete(id)) return
                    if (typeof editor["remove"] === "function") (editor["remove"] as (key: string) => void)(id)
                  },
                }
                return callback(proxyEditor)
              })
              return realHandle
            }
          }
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
                status: simulatedConnections.get(name)?.status ?? { status: "connected" },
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
            const entry = simulatedConnections.get(integrationID)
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
          status: async (input: {
            readonly integrationID: string
            readonly status: { readonly status: string; readonly message?: string }
          }) => {
            const entry = simulatedConnections.get(input.integrationID)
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
        return { ok: false, failure: hostFailure(error) }
      }
    }
    const invokeRaw = async (alias: "work" | "personal", toolName: string, args: unknown, sessionID: string): Promise<RpcResult> => {
      const id = toolAction(accountName(X_PLUGIN_NAME, alias), toolName)
      const entry = rawTools.get(id)
      if (entry === undefined) {
        return { ok: false, failure: { tag: "HostFixture", type: "missing_raw_tool", message: `no registered raw tool ${id}` } }
      }
      rawCallSequence += 1
      try {
        const result = await entry.execute(args, {
          sessionID,
          agent: "build",
          messageID: "msg_raw_fixture",
          id: `call_raw_fixture_${rawCallSequence}`,
          signal: new AbortController().signal,
          codemode: false,
          progress: async () => undefined,
        })
        const value =
          typeof result === "object" && result !== null && "output" in result ? (result as { readonly output: unknown }).output : result
        return { ok: true, value }
      } catch (error) {
        return { ok: false, failure: hostFailure(error) }
      }
    }
    return {
      opencode,
      directory,
      simulatedConnections,
      integrationStatusCalls,
      rpc,
      invokeRaw,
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

function unknownCost(unit: "posts" | "calls", limit: number): Record<string, unknown> {
  return { kind: "unknown", unit, limit, note: COST_NOTE }
}

function expectedPreview(actionId: string, input: Readonly<Record<string, unknown>>): Record<string, unknown> {
  const trust = "untrusted"
  const publicReach = [{ id: "x:public", label: "Anyone on X" }]
  const publicTail = "Anyone on X can read it, on the profile and in followers' timelines."
  switch (actionId) {
    case "x.revoke":
      return {
        method: "revoke",
        output: { account: "work", revoked: true },
        changes: ['Revoke the X sign-in state for account "work" only.'],
        cost: { class: "free" },
        trust,
      }
    case "x.post-create":
      return {
        method: "commit_post_create",
        output: { account: "work", text: input["text"], trust },
        reaches: publicReach,
        changes: [`Publish post: ${String(input["text"])}`, publicTail],
        cost: unknownCost("posts", 1),
        trust,
      }
    case "x.post-reply":
      return {
        method: "commit_post_reply",
        output: { account: "work", text: input["text"], reply_to: input["reply_to"], trust },
        reaches: publicReach,
        changes: [
          `Reply to ${String(input["reply_to"])}: ${String(input["text"])}`,
          publicTail,
          `Reply to post ${String(input["reply_to"])}. The author of the post it replies to is notified.`,
        ],
        cost: unknownCost("posts", 1),
        trust,
      }
    case "x.post-quote":
      return {
        method: "commit_post_quote",
        output: { account: "work", text: input["text"], quote: input["quote"], trust },
        reaches: publicReach,
        changes: [
          `Quote ${String(input["quote"])}: ${String(input["text"])}`,
          publicTail,
          `Quotes post ${String(input["quote"])}. The author of the quoted post is notified.`,
        ],
        cost: unknownCost("posts", 1),
        trust,
      }
    case "x.post-edit":
      return {
        method: "commit_post_edit",
        output: { account: "work", text: input["text"], edit_previous_post_id: input["edit_previous_post_id"], trust },
        reaches: publicReach,
        changes: [
          `Edit post ${String(input["edit_previous_post_id"])}: ${String(input["text"])}`,
          publicTail,
          `Edits previous post ${String(input["edit_previous_post_id"])}.`,
        ],
        cost: unknownCost("posts", 1),
        trust,
      }
    case "x.chat-send": {
      const conversation = String(input["conversation_id"])
      return {
        method: "commit_chat_send",
        output: {
          account: "work",
          conversation_id: input["conversation_id"],
          message_id: input["message_id"],
          text: input["text"],
          trust,
        },
        reaches: [{ id: `x-conversation:${conversation}`, label: `Conversation ${conversation}` }],
        changes: [
          `Send chat (${conversation}): ${String(input["text"])}`,
          "Everyone in the conversation is notified and can read it.",
        ],
        cost: unknownCost("calls", 1),
        trust,
      }
    }
    case "x.bookmark-add":
    case "x.bookmark-remove": {
      const add = actionId === "x.bookmark-add"
      return {
        method: add ? "commit_bookmark_add" : "commit_bookmark_remove",
        output: { account: "work", owner: "x-account:work", post_id: input["post_id"], trust },
        reaches: [{ id: "x-account:work", label: "Account work" }],
        changes: add
          ? [
              `Save the post ${String(input["post_id"])} to this account's bookmarks.`,
              "Only the account sees its bookmarks: nobody is notified.",
            ]
          : [
              `Remove the post ${String(input["post_id"])} from this account's bookmarks.`,
              "Only the account's own list changes: nobody is notified, and the post stays on X.",
            ],
        cost: unknownCost("calls", 2),
        trust,
      }
    }
    case "x.chat-read":
    case "x.chat-archive":
    case "x.chat-unread":
    case "x.chat-unarchive": {
      const conversation = String(input["conversation_id"])
      const method =
        actionId === "x.chat-read"
          ? "commit_chat_read"
          : actionId === "x.chat-archive"
            ? "commit_chat_archive"
            : actionId === "x.chat-unread"
              ? "commit_chat_unread"
              : "commit_chat_unarchive"
      const line =
        actionId === "x.chat-read"
          ? "The others in the conversation may see that you read it."
          : actionId === "x.chat-archive"
            ? "It leaves the inbox and stays readable: nobody is notified. No undo action is declared."
            : actionId === "x.chat-unread"
              ? "Only the account's own read state changes: nobody is notified. No undo action is declared."
              : "It returns to the inbox: nobody is notified. No undo action is declared."
      const first =
        actionId === "x.chat-read"
          ? `Mark the conversation ${conversation} as read for this account.`
          : actionId === "x.chat-archive"
            ? `Archive the conversation ${conversation} for this account.`
            : actionId === "x.chat-unread"
              ? `Mark the conversation ${conversation} as unread for this account.`
              : `Unarchive the conversation ${conversation} for this account.`
      return {
        method,
        output: { account: "work", conversation_id: input["conversation_id"], trust },
        reaches: [{ id: `x-conversation:${conversation}`, label: `Conversation ${conversation}` }],
        changes: [first, line],
        cost: unknownCost("calls", 1),
        trust,
      }
    }
    case "x.article-draft": {
      const content = input["content_state"] as { readonly blocks: readonly unknown[] }
      const blocks = content.blocks.length
      return {
        method: "commit_article_draft",
        output: {
          account: "work",
          title: input["title"],
          blocks,
          content_state: input["content_state"],
          trust,
        },
        changes: [
          `Create a private Article draft titled "${String(input["title"])}" with ${blocks} ${blocks === 1 ? "block" : "blocks"}.`,
          "Nothing is public: X has no publish tool here, and publishing is done in the X app.",
        ],
        cost: unknownCost("calls", 1),
        trust,
      }
    }
    default:
      throw new Error(`no expected preview for ${actionId}`)
  }
}

function expectedActionResources(method: string, alias = "work"): readonly string[] {
  const operations = manifest.methods[method]?.operations
  if (operations === undefined || operations.length === 0) return [`${alias}:*`]
  return operations.map((operation) => `${alias}:${operation.replace(/^mcp:/, "")}`)
}

function asksOf(answerer: PermissionAnswerer, expectedAction: string, expectedResources: readonly string[] = ["*"]): ObservedAsk {
  expect(answerer.errors()).toEqual([])
  expect(answerer.asks()).toHaveLength(1)
  expect(answerer.replied()).toBe(1)
  const ask = answerer.asks()[0]!
  expect(ask.action).toBe(expectedAction)
  expect(ask.resources).toEqual(expectedResources)
  expect(answerer.replies()).toEqual([{ requestID: ask.id, decision: answerer.decision() }])
  return ask
}

const pageToken = (value: string): Record<string, unknown> => ({ ["pagination_token"]: value })

function frozenSnapshot<T>(value: T): T {
  const copy = structuredClone(value)
  const freeze = (item: unknown): void => {
    if (typeof item !== "object" || item === null) return
    for (const child of Object.values(item as Record<string, unknown>)) freeze(child)
    Object.freeze(item)
  }
  freeze(copy)
  return copy
}

const DECLINED_NEXT =
  "The person declined this change, or cannot be asked in this run. Do not ask again, do not try another tool for the same change, and do not look for another way. Tell the person it was not done."
const RECONCILIATION_NEXT =
  "Do not retry automatically. Reconcile the outcome from the provider, then use an authorised status lookup before deciding."

function declinedFailure(action: string): HostFailure {
  return {
    tag: "RpcError",
    type: "failed",
    message: `PERMISSION_DENIED: ${action} was refused: No reason was given. Next step: ${DECLINED_NEXT}`,
    data: { code: "PERMISSION_DENIED", next: DECLINED_NEXT },
  }
}

function cursorFailure(what: string): HostFailure {
  const next = "Call events_list without a cursor, with since, to start again."
  return {
    tag: "RpcError",
    type: "failed",
    message: `CURSOR_INVALID: ${what}. Next step: ${next}`,
    data: { code: "CURSOR_INVALID", next },
  }
}

function cursorCostFailure(what: string): HostFailure {
  const next = "Do not retry this call automatically. Call events_list without a cursor, with since, to start again."
  return {
    tag: "RpcError",
    type: "failed",
    message: `CURSOR_INVALID: before this refusal X reported 1 user; X's USD price for these units is unknown; ${what}. Next step: ${next}`,
    data: { code: "CURSOR_INVALID", next },
  }
}

function uncertainPlanFailure(planId: string): HostFailure {
  return {
    tag: "RpcError",
    type: "failed",
    message: `PLAN_USED: the plan '${planId}' has an uncertain outcome; do not retry or replace it automatically. Next step: ${RECONCILIATION_NEXT}`,
    data: { code: "PLAN_USED", next: RECONCILIATION_NEXT },
  }
}

const EXPECTED_OWNER = { id: "x:@anawork", label: "Ana Work (@anawork)" }

const EXPECTED_EVENT_9001 = {
  source: "mentions",
  account: "work",
  external_id: "9001",
  kind: "message",
  occurred_at: "2026-11-18T10:15:00.000Z",
  thread: "x-conversation:7001",
  actors: [{ role: "from", id: "x:@kaim", name: "Kai M" }],
  title: "The queue migration is on for Thursday. The runbook is in the shared space.",
  text: "The queue migration is on for Thursday. The runbook is in the shared space.",
  url: "https://x.com/i/status/9001",
  labels: ["mention"],
  ids: { post_id: "9001", author_id: "2002", conversation_id: "7001" },
  hash: "sha256:f45ae6e02a47ccc8afbeba9948d1c5c871e02133bbcca993a6e81a434d182803",
}
const EXPECTED_EVENT_9002 = {
  source: "mentions",
  account: "work",
  external_id: "9002",
  kind: "message",
  occurred_at: "2026-11-18T10:31:00.000Z",
  thread: "x-conversation:7001",
  actors: [{ role: "from", id: "x:@rowanv", name: "Rowan V" }],
  title: "Rehearsal passed. I will watch the lag after the switch.",
  text: "Rehearsal passed. I will watch the lag after the switch.",
  url: "https://x.com/i/status/9002",
  labels: ["mention"],
  ids: { post_id: "9002", author_id: "2003", conversation_id: "7001" },
  hash: "sha256:2ac5683a71e20310d2adeb53fee7a3110bfd36798e70dc168443eacba1e434f5",
}
const EXPECTED_EVENT_BOOKMARK_9101 = {
  source: "bookmarks",
  account: "work",
  external_id: "bookmark:9101",
  kind: "bookmark",
  occurred_at: "2026-11-19T08:40:00.000Z",
  thread: "x-conversation:7101",
  actors: [{ role: "from", id: "x:@kaim", name: "Kai M" }],
  title: "A bookmarked note on billing units.",
  text: "A bookmarked note on billing units.",
  url: "https://x.com/i/status/9101",
  labels: ["bookmark"],
  ids: { post_id: "9101", author_id: "2002", conversation_id: "7101" },
  hash: "sha256:19395ec43da8b09d1a005457851e17376bb64b9993cd512153bd8cb31ee6566f",
}
const EXPECTED_EVENT_BOOKMARK_9102 = {
  source: "bookmarks",
  account: "work",
  external_id: "bookmark:9102",
  kind: "bookmark",
  occurred_at: "2026-11-19T08:55:00.000Z",
  thread: "x-conversation:7102",
  actors: [{ role: "from", id: "x:@rowanv", name: "Rowan V" }],
  title: "A second bookmarked note on metering.",
  text: "A second bookmarked note on metering.",
  url: "https://x.com/i/status/9102",
  labels: ["bookmark"],
  ids: { post_id: "9102", author_id: "2003", conversation_id: "7102" },
  hash: "sha256:d3e6260265317e2a606edfc648ff8a84f1d6042d5489c9558bdccec71080e647",
}
const EXPECTED_EVENT_9201 = {
  source: "timeline",
  account: "work",
  external_id: "9201",
  kind: "message",
  occurred_at: "2099-01-01T09:05:00.000Z",
  thread: "x-conversation:7201",
  actors: [{ role: "from", id: "x:@kaim", name: "Kai M" }],
  title: "A timeline post about a release.",
  text: "A timeline post about a release.",
  url: "https://x.com/i/status/9201",
  labels: ["timeline"],
  ids: { post_id: "9201", author_id: "2002", conversation_id: "7201" },
  hash: "sha256:f7366e9f46f2a793a3c42afdc4ac7c0fff6ccf7ccfa6c86b1982586a28d7ea75",
}
const EXPECTED_EVENT_9202 = {
  source: "timeline",
  account: "work",
  external_id: "9202",
  kind: "message",
  occurred_at: "2099-01-01T09:20:00.000Z",
  thread: "x-conversation:7202",
  actors: [{ role: "from", id: "x:@rowanv", name: "Rowan V" }],
  title: "A second timeline post, with a link.",
  text: "A second timeline post, with a link.",
  url: "https://x.com/i/status/9202",
  labels: ["timeline"],
  ids: { post_id: "9202", author_id: "2003", conversation_id: "7202" },
  hash: "sha256:394b956ec6970a3887b9aa1816d3954ba797598ac53082eb152b1ee8d4361e8f",
}

interface CursorPageExpectation {
  readonly source: string
  readonly events: readonly unknown[]
  readonly more: boolean
  readonly cost: readonly { readonly per: string; readonly count: number }[]
  readonly gap?: { readonly reason: string; readonly since: string }
  readonly cursor?: string
}

function expectCursorPage(
  value: unknown,
  expected: CursorPageExpectation,
  beforeMs: number,
  afterMs: number,
): { readonly cursor: string; readonly asOf: string } {
  expect(typeof value, "events page is an object").toBe("object")
  expect(value, "events page is not null").not.toBeNull()
  expect(Array.isArray(value), "events page is not an array").toBe(false)
  const page = value as Record<string, unknown>
  const asOf = page["asOf"]
  expect(typeof asOf, "events page asOf").toBe("string")
  expect(asOf, "events page asOf ISO UTC").toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
  const time = Date.parse(asOf as string)
  expect(time, "events page asOf at or after call start").toBeGreaterThanOrEqual(beforeMs)
  expect(time, "events page asOf at or before call end").toBeLessThanOrEqual(afterMs)
  const cursor = page["cursor"]
  expect(typeof cursor, "events page cursor").toBe("string")
  expect((cursor as string).length, "events page cursor is not empty").toBeGreaterThan(0)
  if (expected.cursor !== undefined) expect(cursor, "events page exact cursor").toBe(expected.cursor)
  const expectedEnvelope: Readonly<Record<string, unknown>> = {
    source: expected.source,
    account: "work",
    owner: EXPECTED_OWNER,
    events: expected.events,
    cursor,
    more: expected.more,
    trust: "untrusted",
    ...(expected.gap === undefined ? {} : { gap: expected.gap }),
    cost: { units: expected.cost },
    plugin: "@we-the-rebel-alliance/x-plugin",
    asOf,
  }
  expect(Object.keys(page).sort(), "events page complete own keys").toEqual(Object.keys(expectedEnvelope).sort())
  expect(page, "events page complete envelope").toEqual(expectedEnvelope)
  return { cursor: cursor as string, asOf: asOf as string }
}

function expectCompleteFailure(result: RpcResult, expected: HostFailure): void {
  expect(result.ok).toBe(false)
  if (result.ok) return
  expect(Object.keys(result.failure).sort(), "complete failure metadata keys").toEqual(Object.keys(expected).sort())
  expect(result.failure, "complete failure envelope").toEqual(expected)
}

function expectedRawEffect(tool: string, target: string, account: "work" | "personal" = "work"): {
  readonly operation: string
  readonly account: string
  readonly target: string
  readonly detail: { readonly tool: string }
} {
  return { operation: `x.${tool}`, account, target, detail: { tool } }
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

  test("drives all 12 non-revoke action pairs with full previews, fresh asks, exact attempts and complete state", { timeout: 300_000 }, async () => {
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
        if (!invalid.ok) expect(invalid.failure, action.id).toEqual({ tag: "RpcError", type: "rpc.invalid_input", message: "input: Unrecognized key: \"__undeclared_argument\"" })
        expect(provider.attempts, `${action.id} invalid preview attempts`).toEqual([])
        expect(provider.effects, `${action.id} invalid preview effects`).toEqual([])
        expect(provider.state, `${action.id} invalid preview state`).toEqual(initial)

        const preview = await host.rpc(action.preview, { account: "work", ...input }, allow)
        expect(preview.ok, `${action.id} preview: ${preview.ok ? "" : preview.failure.message}`).toBe(true)
        if (!preview.ok) continue
        expect(provider.attempts, `${action.id} preview attempts`).toEqual([])
        expect(provider.effects, `${action.id} preview effects`).toEqual([])
        expect(provider.state, `${action.id} preview state`).toEqual(initial)
        const previewRecord = preview.value as { readonly planId?: unknown } & Record<string, unknown>
        const { planId, ...previewAnswer } = previewRecord
        expect(typeof planId, action.id).toBe("string")
        expect(String(planId).length, action.id).toBeGreaterThan(0)
        expect(previewAnswer, `${action.id} full preview`).toEqual(expectedPreview(action.id, input))

        const commitAction = `x.${action.commit}`
        const askSession = await host.session([...OPEN, { action: commitAction, resource: "*", effect: "ask" }])
        const commitAnswerer = answerPermissions(host.opencode, askSession, "once", {
          beforeReply: async () => {
            expect(provider.attempts, `${action.id} dispatched before approval`).toEqual([])
            expect(provider.effects, `${action.id} recorded an effect before approval`).toEqual([])
            expect(provider.state, `${action.id} changed state before approval`).toEqual(initial)
          },
        })
        let commit: RpcResult
        try {
          commit = await host.rpc(action.commit, { planId }, askSession)
        } finally {
          await commitAnswerer.stop()
        }
        asksOf(commitAnswerer, commitAction, expectedActionResources(action.commit))
        expect(commitAnswerer.replies()).toEqual([{ requestID: commitAnswerer.asks()[0]!.id, decision: "once" }])
        expect(commit.ok, `${action.id} commit: ${commit.ok ? "" : commit.failure.message}`).toBe(true)
        if (!commit.ok) continue
        const tool = actionTool[action.id]!
        const expectedEffect = X_EXPECTED_EFFECTS[action.commit]!
        const attempts = provider.attempts.map((attempt) => structuredClone(attempt))
        expect(attempts, `${action.id} exact attempts`).toEqual(expectedAttempts(action.id, input))
        expect(provider.effects, `${action.id} effects`).toEqual([
          {
            tool,
            account: "work",
            arguments: (attempts.at(-1)!.arguments as Record<string, unknown>),
            effect: { operation: expectedEffect.operation, account: "work", target: expectedEffect.target, detail: { tool } },
          },
        ])
        const expectedState = applyExpectedTransition(initial, expectedEffect.state)
        expect(provider.state, `${action.id} complete state`).toEqual(expectedState)
        expect((provider.state as unknown as XFixtureState).accounts.personal, `${action.id} sibling identity`).toEqual(initial.accounts.personal)
        expect(commit.value, `${action.id} exact result`).toEqual(expectedCommit(action.id, input))

        const attemptsAfter = structuredClone(provider.attempts)
        const effectsAfter = structuredClone(provider.effects)
        const stateAfter = structuredClone(provider.state)
        const replaySession = await host.session([...OPEN, { action: commitAction, resource: "*", effect: "ask" }])
        const replayAnswerer = answerPermissions(host.opencode, replaySession, "once", {
          beforeReply: async () => {
            expect(provider.attempts, `${action.id} replay dispatched before approval`).toEqual(attemptsAfter)
            expect(provider.effects, `${action.id} replay recorded before approval`).toEqual(effectsAfter)
            expect(provider.state, `${action.id} replay changed before approval`).toEqual(stateAfter)
          },
        })
        let replay: RpcResult
        try {
          replay = await host.rpc(action.commit, { planId }, replaySession)
        } finally {
          await replayAnswerer.stop()
        }
        asksOf(replayAnswerer, commitAction, expectedActionResources(action.commit))
        expect(replay.ok, `${action.id} replay`).toBe(true)
        if (replay.ok) expect(replay.value, `${action.id} replay result`).toEqual(commit.value)
        expect(provider.attempts, `${action.id} replay attempts`).toEqual(attemptsAfter)
        expect(provider.effects, `${action.id} replay effects`).toEqual(effectsAfter)
        expect(provider.state, `${action.id} replay state`).toEqual(stateAfter)
        expect(sameJson(provider.state, stateAfter), action.id).toBe(true)
      }
    } finally {
      await host.close()
    }
  })

  test("revokes one alias through the local host action with refusal, replay and reopen without recreating a connection", { timeout: 180_000 }, async () => {
    const provider = createXFixtureProvider()
    const location = mkdtempSync(join(tmpdir(), "x-fixture-revoke-"))
    directories.push(location)
    const simulatedConnections = new Map<string, SyntheticConnection>()
    const integrationStatusCalls: IntegrationStatusCall[] = []
    const host = await startFixtureHost({
      provider,
      directory: location,
      simulatedConnections,
      integrationStatusCalls,
    })
    const input = structuredClone(xSyntheticFixture.inputs["plan_revoke"]!)
    let planId = ""
    let commitValue: unknown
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
      const attemptsBefore = structuredClone(provider.attempts)
      const effectsBefore = structuredClone(provider.effects)

      const invalid = await host.rpc("plan_revoke", { account: "work", ...input, __undeclared_argument: "sentinel" }, allow)
      expect(invalid.ok).toBe(false)
      const preview = await host.rpc("plan_revoke", { account: "work", ...input }, allow)
      expect(preview.ok, preview.ok ? "" : preview.failure.message).toBe(true)
      if (!preview.ok) return
      const previewRecord = preview.value as { readonly planId?: unknown } & Record<string, unknown>
      const { planId: minted, ...previewAnswer } = previewRecord
      expect(typeof minted).toBe("string")
      expect(previewAnswer).toEqual(expectedPreview("x.revoke", input))
      planId = String(minted)
      expect(provider.attempts).toEqual(attemptsBefore)
      expect(provider.effects).toEqual(effectsBefore)
      expect(provider.state).toEqual(stateBefore)
      expect(integrationStatusCalls).toEqual([])
      expect(simulatedConnections.get("x-work")?.status).toEqual({ status: "connected" })
      expect(simulatedConnections.get("x-personal")?.status).toEqual({ status: "connected" })

      const ask = await host.session([...OPEN, { action: "x.revoke", resource: "*", effect: "ask" }])
      const refuser = answerPermissions(host.opencode, ask, "reject", {
        beforeReply: async () => {
          expect(provider.attempts).toEqual(attemptsBefore)
          expect(provider.effects).toEqual(effectsBefore)
          expect(provider.state).toEqual(stateBefore)
        },
      })
      let refused: RpcResult
      try {
        refused = await host.rpc("revoke", { planId }, ask)
      } finally {
        await refuser.stop()
      }
      asksOf(refuser, "x.revoke", ["work:*"])
      expect(refused.ok).toBe(false)
      if (!refused.ok) expect(refused.failure).toEqual(declinedFailure("x.revoke"))
      expect(provider.attempts).toEqual(attemptsBefore)
      expect(provider.effects).toEqual(effectsBefore)
      expect(provider.state).toEqual(stateBefore)
      expect(integrationStatusCalls).toEqual([])
      expect(simulatedConnections.get("x-work")?.status).toEqual({ status: "connected" })

      const approver = answerPermissions(host.opencode, ask, "once", {
        beforeReply: async () => {
          expect(provider.attempts).toEqual(attemptsBefore)
          expect(provider.effects).toEqual(effectsBefore)
          expect(provider.state).toEqual(stateBefore)
          expect(integrationStatusCalls).toEqual([])
        },
      })
      let commit: RpcResult
      try {
        commit = await host.rpc("revoke", { planId }, ask)
      } finally {
        await approver.stop()
      }
      asksOf(approver, "x.revoke", ["work:*"])
      expect(commit.ok, commit.ok ? "" : commit.failure.message).toBe(true)
      if (!commit.ok) return
      commitValue = commit.value
      expect(commitValue).toEqual({ output: { account: "work", revoked: true }, trust: "untrusted" })
      expect(provider.attempts).toEqual(attemptsBefore)
      expect(provider.effects).toEqual(effectsBefore)
      expect(provider.state).toEqual(stateBefore)
      expect(integrationStatusCalls).toEqual([
        { integrationID: "x-work", status: { status: "needs_auth", message: "X sign-in revoked for this alias. Sign in again." } },
      ])
      expect(simulatedConnections.get("x-work")?.status).toEqual({
        status: "needs_auth",
        message: "X sign-in revoked for this alias. Sign in again.",
      })
      expect(simulatedConnections.get("x-personal")?.status).toEqual({ status: "connected" })

      const replayRefuser = answerPermissions(host.opencode, ask, "reject")
      let refusedReplay: RpcResult
      try {
        refusedReplay = await host.rpc("revoke", { planId }, ask)
      } finally {
        await replayRefuser.stop()
      }
      asksOf(replayRefuser, "x.revoke", ["work:*"])
      expect(refusedReplay.ok).toBe(false)
      if (!refusedReplay.ok) expect(refusedReplay.failure).toEqual(declinedFailure("x.revoke"))
      expect(provider.attempts).toEqual(attemptsBefore)
      expect(provider.effects).toEqual(effectsBefore)
      expect(provider.state).toEqual(stateBefore)
      expect(integrationStatusCalls).toHaveLength(1)

      const replayApprover = answerPermissions(host.opencode, ask, "once")
      let replay: RpcResult
      try {
        replay = await host.rpc("revoke", { planId }, ask)
      } finally {
        await replayApprover.stop()
      }
      asksOf(replayApprover, "x.revoke", ["work:*"])
      expect(replay.ok, replay.ok ? "" : replay.failure.message).toBe(true)
      if (replay.ok) expect(replay.value).toEqual(commitValue)
      expect(provider.attempts).toEqual(attemptsBefore)
      expect(provider.effects).toEqual(effectsBefore)
      expect(provider.state).toEqual(stateBefore)
      expect(integrationStatusCalls).toHaveLength(1)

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
      expect(provider.effects).toEqual(effectsBefore)
      expect(provider.state).toEqual(stateBefore)
    } finally {
      await host.close()
    }

    const reopened = await startFixtureHost({
      provider,
      directory: location,
      simulatedConnections,
      integrationStatusCalls,
    })
    try {
      const allow = await reopened.session(OPEN)
      expect(simulatedConnections.get("x-work")?.status).toEqual({
        status: "needs_auth",
        message: "X sign-in revoked for this alias. Sign in again.",
      })
      expect(integrationStatusCalls).toHaveLength(1)
      const status = await reopened.rpc("status", {}, allow)
      expect(status.ok).toBe(true)
      if (status.ok) {
        const answer = status.value as {
          readonly state: string
          readonly accounts: readonly { readonly alias: string; readonly state: string; readonly owner?: { readonly id: string } }[]
        }
        expect(answer.state).toBe("needs_sign_in")
        expect(answer.accounts.map((entry) => [entry.alias, entry.state, entry.owner?.id])).toEqual([
          ["work", "needs_sign_in", undefined],
          ["personal", "ready", "x:@anapersonal"],
        ])
      }
      const list = await reopened.rpc("accounts_list", {}, allow)
      expect(list.ok).toBe(true)
      if (list.ok) {
        expect((list.value as { readonly accounts: readonly Record<string, unknown>[] }).accounts).toEqual([
          { account: "personal", userId: "1002", username: "anapersonal", name: "Ana Personal", active: true },
        ])
      }
      const attemptsBeforeReplay = structuredClone(provider.attempts)
      const effectsBeforeReplay = structuredClone(provider.effects)
      const stateBeforeReplay = structuredClone(provider.state)
      const askReplay = await reopened.session([...OPEN, { action: "x.revoke", resource: "*", effect: "ask" }])
      const answerer = answerPermissions(reopened.opencode, askReplay, "once", {
        beforeReply: async () => {
          expect(provider.attempts).toEqual(attemptsBeforeReplay)
          expect(provider.effects).toEqual(effectsBeforeReplay)
          expect(provider.state).toEqual(stateBeforeReplay)
        },
      })
      let replay: RpcResult
      try {
        replay = await reopened.rpc("revoke", { planId }, askReplay)
      } finally {
        await answerer.stop()
      }
      asksOf(answerer, "x.revoke", ["work:*"])
      expect(replay.ok, replay.ok ? "" : replay.failure.message).toBe(true)
      if (replay.ok) expect(replay.value).toEqual(commitValue)
      expect(provider.attempts).toEqual(attemptsBeforeReplay)
      expect(provider.effects).toEqual(effectsBeforeReplay)
      expect(provider.state).toEqual(stateBeforeReplay)
      expect(integrationStatusCalls).toHaveLength(1)
      expect(simulatedConnections.get("x-work")?.status).toEqual({
        status: "needs_auth",
        message: "X sign-in revoked for this alias. Sign in again.",
      })
    } finally {
      await reopened.close()
    }
  })

  test("declines, approves once, counts prompts and replays without a second provider attempt", { timeout: 120_000 }, async () => {
    const provider = createXFixtureProvider()
    const host = await startFixtureHost({ provider })
    try {
      const allow = await host.session(OPEN)
      const input = structuredClone(xSyntheticFixture.inputs["plan_bookmark_add"]!)
      const preview = await host.rpc("plan_bookmark_add", { account: "work", ...input }, allow)
      expect(preview.ok, preview.ok ? "" : preview.failure.message).toBe(true)
      if (!preview.ok) return
      const planId = (preview.value as { readonly planId?: unknown }).planId
      expect(typeof planId).toBe("string")
      expect(provider.attempts).toEqual([])
      expect(provider.effects).toEqual([])
      const initial = structuredClone(provider.state) as unknown as XFixtureState

      const ask = await host.session([...OPEN, { action: "x.commit_bookmark_add", resource: "*", effect: "ask" }])
      const rejecter = answerPermissions(host.opencode, ask, "reject", {
        beforeReply: async () => {
          expect(provider.attempts).toEqual([])
          expect(provider.effects).toEqual([])
          expect(provider.state).toEqual(initial)
        },
      })
      let declined: RpcResult
      try {
        declined = await host.rpc("commit_bookmark_add", { planId }, ask)
      } finally {
        await rejecter.stop()
      }
      asksOf(rejecter, "x.commit_bookmark_add", expectedActionResources("commit_bookmark_add"))
      expect(declined.ok).toBe(false)
      if (!declined.ok) expect(declined.failure).toEqual(declinedFailure("x.commit_bookmark_add"))
      expect(provider.attempts, "declined commit reached the provider").toEqual([])
      expect(provider.effects, "declined commit recorded an effect").toEqual([])
      expect(provider.state, "declined commit changed state").toEqual(initial)

      const approver = answerPermissions(host.opencode, ask, "once", {
        beforeReply: async () => {
          expect(provider.attempts).toEqual([])
          expect(provider.effects).toEqual([])
          expect(provider.state).toEqual(initial)
        },
      })
      let approved: RpcResult
      try {
        approved = await host.rpc("commit_bookmark_add", { planId }, ask)
      } finally {
        await approver.stop()
      }
      asksOf(approver, "x.commit_bookmark_add", expectedActionResources("commit_bookmark_add"))
      expect(approved.ok, approved.ok ? "" : approved.failure.message).toBe(true)
      if (!approved.ok) return
      expect(provider.attempts).toEqual(expectedAttempts("x.bookmark-add", input))
      expect(provider.effects).toEqual([
        {
          tool: "create_users_bookmark",
          account: "work",
          arguments: { id: "1001", tweet_id: "9201" },
          effect: { operation: "x.create_users_bookmark", account: "work", target: "9201", detail: { tool: "create_users_bookmark" } },
        },
      ])
      expect(approved.value).toEqual(expectedCommit("x.bookmark-add", input))
      const expectedState = applyExpectedTransition(initial, X_EXPECTED_EFFECTS["commit_bookmark_add"]!.state)
      expect(provider.state).toEqual(expectedState)
      const stateAfter = structuredClone(provider.state)
      const attemptsAfter = structuredClone(provider.attempts)
      const effectsAfter = structuredClone(provider.effects)

      const replaySession = await host.session([...OPEN, { action: "x.commit_bookmark_add", resource: "*", effect: "ask" }])
      const rejectReplay = answerPermissions(host.opencode, replaySession, "reject", {
        beforeReply: async () => {
          expect(provider.attempts).toEqual(attemptsAfter)
          expect(provider.effects).toEqual(effectsAfter)
          expect(provider.state).toEqual(stateAfter)
        },
      })
      let refusedReplay: RpcResult
      try {
        refusedReplay = await host.rpc("commit_bookmark_add", { planId }, replaySession)
      } finally {
        await rejectReplay.stop()
      }
      asksOf(rejectReplay, "x.commit_bookmark_add", expectedActionResources("commit_bookmark_add"))
      expect(refusedReplay.ok).toBe(false)
      if (!refusedReplay.ok) expect(refusedReplay.failure).toEqual(declinedFailure("x.commit_bookmark_add"))
      expect(provider.attempts).toEqual(attemptsAfter)
      expect(provider.effects).toEqual(effectsAfter)
      expect(provider.state).toEqual(stateAfter)

      const allowReplay = answerPermissions(host.opencode, replaySession, "once", {
        beforeReply: async () => {
          expect(provider.attempts).toEqual(attemptsAfter)
          expect(provider.effects).toEqual(effectsAfter)
          expect(provider.state).toEqual(stateAfter)
        },
      })
      let allowedReplay: RpcResult
      try {
        allowedReplay = await host.rpc("commit_bookmark_add", { planId }, replaySession)
      } finally {
        await allowReplay.stop()
      }
      asksOf(allowReplay, "x.commit_bookmark_add", expectedActionResources("commit_bookmark_add"))
      expect(allowedReplay.ok, allowedReplay.ok ? "" : allowedReplay.failure.message).toBe(true)
      if (allowedReplay.ok) expect(allowedReplay.value).toEqual(approved.value)
      expect(provider.attempts).toEqual(attemptsAfter)
      expect(provider.effects).toEqual(effectsAfter)
      expect(provider.state).toEqual(stateAfter)
    } finally {
      await host.close()
    }
  })

  test("exercises all 44 raw mutations through the registered packed MCP guard with fresh asks and full ordered traces", { timeout: 300_000 }, async () => {
    const provider = createXFixtureProvider()
    const host = await startFixtureHost({
      provider,
      options: { access: "ask-changes", accounts: { work: {}, personal: {} } },
      exposeRawTools: true,
    })
    try {
      const session = await host.session([{ action: "*", resource: "*", effect: "ask" }])
      for (const spec of X_MCP_TOOL_SPECS.filter((entry) => entry.class !== "read")) {
        provider.reset()
        provider.clearLog()
        const request = frozenSnapshot(structuredClone(spec.arguments) as Record<string, unknown>)
        const initial = frozenSnapshot(provider.state) as unknown as XFixtureState
        const action = toolAction(accountName(X_PLUGIN_NAME, "work"), spec.name)
        const expected = X_EXPECTED_EFFECTS[`mcp:${spec.name}`]!
        const expectedEffect = frozenSnapshot(expectedRawEffect(spec.name, expected.target))
        const expectedAnswer = frozenSnapshot(expectedXAnswer(spec.name, request))
        const expectedAttemptsTrace = frozenSnapshot([
          { server: "x-work", account: "work", tool: spec.name, arguments: request, ok: true },
        ] satisfies readonly XFixtureAttempt[])
        const expectedEffects = frozenSnapshot([
          {
            tool: spec.name,
            account: "work",
            arguments: request,
            effect: expectedEffect,
          },
        ])
        const expectedState = frozenSnapshot(applyExpectedTransition(initial, expected.state))
        const requestForCall = (): Record<string, unknown> => structuredClone(request)

        const refuserBefore = answerPermissions(host.opencode, session, "reject", {
          beforeReply: async () => {
            expect(provider.attempts).toEqual([])
            expect(provider.effects).toEqual([])
            expect(provider.state).toEqual(initial)
          },
        })
        let refusedBefore: RpcResult
        try {
          refusedBefore = await host.invokeRaw("work", spec.name, requestForCall(), session)
        } finally {
          await refuserBefore.stop()
        }
        asksOf(refuserBefore, action)
        expect(refusedBefore.ok, `${spec.name} refused before write`).toBe(false)
        if (!refusedBefore.ok) expect(refusedBefore.failure).toEqual({ tag: "Permission.DeclinedError", message: "" })
        expect(provider.attempts).toEqual([])
        expect(provider.effects).toEqual([])
        expect(provider.state).toEqual(initial)

        const approver = answerPermissions(host.opencode, session, "once", {
          beforeReply: async () => {
            expect(provider.attempts).toEqual([])
            expect(provider.effects).toEqual([])
            expect(provider.state).toEqual(initial)
          },
        })
        let approved: RpcResult
        try {
          approved = await host.invokeRaw("work", spec.name, requestForCall(), session)
        } finally {
          await approver.stop()
        }
        asksOf(approver, action)
        expect(approver.replies()).toEqual([{ requestID: approver.asks()[0]!.id, decision: "once" }])
        expect(approved.ok, `${spec.name} approved: ${approved.ok ? "" : approved.failure.message}`).toBe(true)
        if (!approved.ok) continue
        expect(approved.value).toEqual(expectedAnswer)
        expect(provider.attempts, `${spec.name} full ordered trace`).toEqual(expectedAttemptsTrace)
        expect(provider.effects, `${spec.name} exact effects`).toEqual(expectedEffects)
        expect(provider.state, `${spec.name} complete state`).toEqual(expectedState)
        expect((provider.state as unknown as XFixtureState).accounts.personal).toEqual(initial.accounts.personal)

        const refuserAfter = answerPermissions(host.opencode, session, "reject", {
          beforeReply: async () => {
            expect(provider.attempts).toEqual(expectedAttemptsTrace)
            expect(provider.effects).toEqual(expectedEffects)
            expect(provider.state).toEqual(expectedState)
          },
        })
        let refusedAfter: RpcResult
        try {
          refusedAfter = await host.invokeRaw("work", spec.name, requestForCall(), session)
        } finally {
          await refuserAfter.stop()
        }
        asksOf(refuserAfter, action)
        expect(refusedAfter.ok, `${spec.name} refused after write`).toBe(false)
        if (!refusedAfter.ok) expect(refusedAfter.failure).toEqual({ tag: "Permission.DeclinedError", message: "" })
        expect(provider.attempts, `${spec.name} trace after refused replay`).toEqual(expectedAttemptsTrace)
        expect(provider.effects, `${spec.name} effects after refused replay`).toEqual(expectedEffects)
        expect(provider.state, `${spec.name} state after refused replay`).toEqual(expectedState)
      }

      provider.reset()
      provider.clearLog()
      const initial = frozenSnapshot(createXFixtureState())
      const personalRequest = frozenSnapshot({ user_id: "2003" })
      const personalAction = toolAction(accountName(X_PLUGIN_NAME, "personal"), "users_id_block")
      const personalExpectedAnswer = frozenSnapshot(expectedXAnswer("users_id_block", personalRequest))
      const personalExpectedAttempts = frozenSnapshot([
        { server: "x-personal", account: "personal", tool: "users_id_block", arguments: personalRequest, ok: true },
      ] satisfies readonly XFixtureAttempt[])
      const personalExpectedEffects = frozenSnapshot([
        {
          tool: "users_id_block",
          account: "personal",
          arguments: personalRequest,
          effect: expectedRawEffect("users_id_block", "2003", "personal"),
        },
      ])
      const personalExpectedState = frozenSnapshot(
        applyExpectedTransition(initial as unknown as Record<string, unknown>, {
          path: ["accounts", "personal", "blockedUsers"],
          before: ["2002"],
          after: ["2002", "2003"],
        }),
      )
      const personalSession = await host.session([{ action: "*", resource: "*", effect: "ask" }])
      const approver = answerPermissions(host.opencode, personalSession, "once", {
        beforeReply: async () => {
          expect(provider.attempts).toEqual([])
          expect(provider.effects).toEqual([])
          expect(provider.state).toEqual(initial as unknown as Record<string, unknown>)
        },
      })
      let approved: RpcResult
      try {
        approved = await host.invokeRaw("personal", "users_id_block", structuredClone(personalRequest), personalSession)
      } finally {
        await approver.stop()
      }
      asksOf(approver, personalAction)
      expect(approved.ok, approved.ok ? "" : approved.failure.message).toBe(true)
      if (approved.ok) expect(approved.value).toEqual(personalExpectedAnswer)
      expect(provider.attempts).toEqual(personalExpectedAttempts)
      expect(provider.effects).toEqual(personalExpectedEffects)
      expect(provider.state).toEqual(personalExpectedState)
      expect((provider.state as unknown as XFixtureState).accounts.work).toEqual(initial.accounts.work)
    } finally {
      await host.close()
    }
  })

  test("handles an applied write with a lost response and refuses its replay after reopen without dispatch", { timeout: 180_000 }, async () => {
    const provider = createXFixtureProvider()
    const location = mkdtempSync(join(tmpdir(), "x-fixture-lost-"))
    directories.push(location)
    const input = structuredClone(xSyntheticFixture.inputs["plan_post_create"]!)
    let planId = ""
    let appliedState: unknown
    const host = await startFixtureHost({ provider, directory: location })
    try {
      const allow = await host.session(OPEN)
      const preview = await host.rpc("plan_post_create", { account: "work", ...input }, allow)
      expect(preview.ok, preview.ok ? "" : preview.failure.message).toBe(true)
      if (!preview.ok) return
      planId = String((preview.value as { readonly planId?: unknown }).planId)
      const initial = structuredClone(provider.state) as unknown as XFixtureState
      const ask = await host.session([...OPEN, { action: "x.commit_post_create", resource: "*", effect: "ask" }])
      provider.loseNextWriteResponse("create_posts")
      const answerer = answerPermissions(host.opencode, ask, "once", {
        beforeReply: async () => {
          expect(provider.attempts).toEqual([])
          expect(provider.effects).toEqual([])
          expect(provider.state).toEqual(initial)
        },
      })
      let lost: RpcResult
      try {
        lost = await host.rpc("commit_post_create", { planId }, ask)
      } finally {
        await answerer.stop()
      }
      asksOf(answerer, "x.commit_post_create", expectedActionResources("commit_post_create"))
      expect(lost.ok).toBe(false)
      if (!lost.ok) {
        expect(lost.failure).toEqual({
          tag: "RpcError",
          type: "failed",
          message:
            "UNAVAILABLE: commit_post_create was dispatched, but its outcome could not be confirmed: X's create_posts failed: the synthetic X connection closed after the write was applie. Next step: Do not retry automatically. Reconcile the outcome from the provider, then use an authorised status lookup before deciding.",
          data: { code: "UNAVAILABLE", next: RECONCILIATION_NEXT },
        })
      }
      expect(provider.attempts).toEqual([
        {
          server: "x-work",
          account: "work",
          tool: "create_posts",
          arguments: { text: input["text"] },
          ok: false,
          error: "the synthetic X connection closed after the write was applied",
        },
      ])
      expect(provider.effects).toEqual([
        {
          tool: "create_posts",
          account: "work",
          arguments: { text: input["text"] },
          effect: { operation: "x.create_posts", account: "work", target: "9901", detail: { tool: "create_posts" } },
        },
      ])
      const expectedState = applyExpectedTransition(initial, X_EXPECTED_EFFECTS["commit_post_create"]!.state)
      expect(provider.state).toEqual(expectedState)
      appliedState = structuredClone(provider.state)
      const attemptsAfter = structuredClone(provider.attempts)
      const effectsAfter = structuredClone(provider.effects)

      const replaySession = await host.session([...OPEN, { action: "x.commit_post_create", resource: "*", effect: "ask" }])
      const replayAnswerer = answerPermissions(host.opencode, replaySession, "once", {
        beforeReply: async () => {
          expect(provider.attempts).toEqual(attemptsAfter)
          expect(provider.effects).toEqual(effectsAfter)
          expect(provider.state).toEqual(appliedState)
        },
      })
      let replay: RpcResult
      try {
        replay = await host.rpc("commit_post_create", { planId }, replaySession)
      } finally {
        await replayAnswerer.stop()
      }
      // A consumed uncertain plan refuses during plan preparation, before the permission gate and before any dispatch.
      expect(replayAnswerer.asks()).toEqual([])
      expect(replayAnswerer.replied()).toBe(0)
      expect(replayAnswerer.errors()).toEqual([])
      expect(replay.ok).toBe(false)
      if (!replay.ok) {
        expect(replay.failure).toEqual(uncertainPlanFailure(planId))
      }
      expect(provider.attempts).toEqual(attemptsAfter)
      expect(provider.effects).toEqual(effectsAfter)
      expect(provider.state).toEqual(appliedState)
    } finally {
      await host.close()
    }

    const reopened = await startFixtureHost({ provider, directory: location })
    try {
      const allow = await reopened.session(OPEN)
      const attemptsBefore = structuredClone(provider.attempts)
      const effectsBefore = structuredClone(provider.effects)
      const ask = await reopened.session([...OPEN, { action: "x.commit_post_create", resource: "*", effect: "ask" }])
      const answerer = answerPermissions(reopened.opencode, ask, "once", {
        beforeReply: async () => {
          expect(provider.attempts).toEqual(attemptsBefore)
          expect(provider.effects).toEqual(effectsBefore)
          expect(provider.state).toEqual(appliedState)
        },
      })
      let replay: RpcResult
      try {
        replay = await reopened.rpc("commit_post_create", { planId }, ask)
      } finally {
        await answerer.stop()
      }
      expect(answerer.asks()).toEqual([])
      expect(answerer.replied()).toBe(0)
      expect(answerer.errors()).toEqual([])
      expect(allow).toBeTruthy()
      expect(replay.ok).toBe(false)
      if (!replay.ok) expect(replay.failure).toEqual(uncertainPlanFailure(planId))
      expect(provider.attempts).toEqual(attemptsBefore)
      expect(provider.effects).toEqual(effectsBefore)
      expect(provider.state).toEqual(appliedState)
    } finally {
      await reopened.close()
    }
  })

  test("restarts the host for exact events, terminal cursors, time filters, ordered calls and all wrong-owner controls", { timeout: 300_000 }, async () => {
    const feeds = ["mentions", "bookmarks", "timeline"] as const
    type Feed = (typeof feeds)[number]
    type CostUnit = { readonly per: string; readonly count: number }
    const expectedEvents: Readonly<Record<Feed, readonly unknown[]>> = {
      mentions: [EXPECTED_EVENT_9001, EXPECTED_EVENT_9002],
      bookmarks: [EXPECTED_EVENT_BOOKMARK_9102, EXPECTED_EVENT_BOOKMARK_9101],
      timeline: [EXPECTED_EVENT_9201, EXPECTED_EVENT_9202],
    }
    const feedTool: Readonly<Record<Feed, string>> = {
      mentions: "get_users_mentions",
      bookmarks: "get_users_bookmarks",
      timeline: "get_users_timeline",
    }
    const userFields = { "user.fields": "username,name" }
    const postFields = "created_at,author_id,conversation_id,text,note_tweet"
    const feedFields = { expansions: "author_id", "post.fields": postFields, ...userFields }
    const timelineSince = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()
    const feedSince = "2026-11-01T00:00:00.000Z"
    const firstPageCosts: Readonly<Record<Feed, readonly CostUnit[]>> = {
      mentions: [
        { per: "post", count: 2 },
        { per: "author", count: 2 },
        { per: "user", count: 1 },
      ],
      bookmarks: [
        { per: "post", count: 1 },
        { per: "author", count: 1 },
        { per: "user", count: 1 },
      ],
      timeline: [
        { per: "post", count: 2 },
        { per: "author", count: 2 },
        { per: "user", count: 1 },
      ],
    }
    const secondPageCost: readonly CostUnit[] = [
      { per: "post", count: 1 },
      { per: "author", count: 1 },
      { per: "user", count: 1 },
    ]
    const terminalCosts: Readonly<Record<Feed, readonly CostUnit[]>> = {
      mentions: [{ per: "user", count: 1 }],
      bookmarks: [
        { per: "post", count: 1 },
        { per: "user", count: 1 },
      ],
      timeline: [{ per: "user", count: 1 }],
    }

    for (const feed of feeds) {
      const provider = createXFixtureProvider()
      const location = mkdtempSync(join(tmpdir(), `x-fixture-cursors-${feed}-`))
      directories.push(location)
      const since = feedSince
      const initialState = frozenSnapshot(createXFixtureState()) as unknown as Record<string, unknown>
      let firstCursor = ""
      let terminalCursor = ""
      let expectedFirstAttempts: readonly Record<string, unknown>[] = []
      let expectedResumeAttempts: readonly Record<string, unknown>[] = []

      const first = await startFixtureHost({ provider, directory: location })
      try {
        const allow = await first.session(OPEN)
        const firstStarted = Date.now()
        const page = await first.rpc("events_list", { account: "work", source: feed, since, limit: 1 }, allow)
        const firstEnded = Date.now()
        expect(page.ok, `${feed} first page: ${page.ok ? "" : page.failure.message}`).toBe(true)
        if (!page.ok) continue
        const firstExpectation: CursorPageExpectation = {
          source: feed,
          events: [expectedEvents[feed][0]],
          more: true,
          cost: firstPageCosts[feed],
          ...(feed === "timeline" ? { gap: { reason: "expired", since } } : {}),
        }
        const firstPage = expectCursorPage(page.value, firstExpectation, firstStarted, firstEnded)
        const firstExactExpectation: CursorPageExpectation = { ...firstExpectation, cursor: firstPage.cursor }
        firstCursor = firstPage.cursor
        expect(provider.effects).toEqual([])
        expect(provider.state).toEqual(initialState)

        const earlyMutations: readonly (readonly [string, (copy: Record<string, unknown>) => void])[] = [
          ["source", (copy) => { copy["source"] = feed === "mentions" ? "timeline" : "mentions" }],
          ["account", (copy) => { copy["account"] = "personal" }],
          ["owner", (copy) => { copy["owner"] = { id: "x:@wrong", label: "Wrong" } }],
          ["cost", (copy) => { copy["cost"] = { units: [{ per: "user", count: 1 }] } }],
          [
            "gap",
            (copy) => {
              if (Object.hasOwn(copy, "gap")) delete copy["gap"]
              else copy["gap"] = { reason: "expired", since }
            },
          ],
          ["asOf", (copy) => { copy["asOf"] = "1970-01-01T00:00:00.000Z" }],
          ["cursor", (copy) => { copy["cursor"] = "other-cursor" }],
          ["more", (copy) => { copy["more"] = false }],
          ["events", (copy) => { copy["events"] = [] }],
          [
            "event text",
            (copy) => {
              const events = copy["events"]
              if (Array.isArray(events) && typeof events[0] === "object" && events[0] !== null) {
                ;(events[0] as Record<string, unknown>)["text"] = "Tampered early event text."
              }
            },
          ],
          ["plugin", (copy) => { copy["plugin"] = "other-plugin" }],
          ["trust", (copy) => { copy["trust"] = "trusted" }],
          ["failed", (copy) => { copy["failed"] = [] }],
          ["refused", (copy) => { copy["refused"] = [] }],
          ["removals", (copy) => { copy["removals"] = [] }],
          ["scope", (copy) => { copy["scope"] = {} }],
        ]
        for (const [label, mutate] of earlyMutations) {
          const mutated = structuredClone(page.value) as Record<string, unknown>
          mutate(mutated)
          expect(
            () => expectCursorPage(mutated, firstExactExpectation, firstStarted, firstEnded),
            `${feed} rejects targeted early ${label} mutation`,
          ).toThrow()
        }

        expectedFirstAttempts =
          feed === "mentions"
            ? [
                { server: "x-work", account: "work", tool: "get_users_me", arguments: userFields, ok: true },
                { server: "x-work", account: "work", tool: feedTool[feed], arguments: { id: "1001", max_results: 1, ...feedFields, start_time: since }, ok: true },
                {
                  server: "x-work",
                  account: "work",
                  tool: feedTool[feed],
                  arguments: { id: "1001", max_results: 1, ...feedFields, start_time: since, ...pageToken("fixture-page-1") },
                  ok: true,
                },
              ]
            : feed === "timeline"
              ? [
                  { server: "x-work", account: "work", tool: "get_users_me", arguments: userFields, ok: true },
                  {
                    server: "x-work",
                    account: "work",
                    tool: feedTool[feed],
                    arguments: {
                      id: "1001",
                      max_results: 1,
                      ...feedFields,
                      start_time: new Date(Date.parse(firstPage.asOf) - 7 * 24 * 60 * 60 * 1000).toISOString(),
                    },
                    ok: true,
                  },
                  {
                    server: "x-work",
                    account: "work",
                    tool: feedTool[feed],
                    arguments: {
                      id: "1001",
                      max_results: 1,
                      ...feedFields,
                      start_time: new Date(Date.parse(firstPage.asOf) - 7 * 24 * 60 * 60 * 1000).toISOString(),
                      ...pageToken("fixture-page-1"),
                    },
                    ok: true,
                  },
                ]
              : [
                  { server: "x-work", account: "work", tool: "get_users_me", arguments: userFields, ok: true },
                  { server: "x-work", account: "work", tool: feedTool[feed], arguments: { id: "1001", max_results: 1, ...feedFields }, ok: true },
                ]
        expect(provider.attempts, `${feed} ordered first page calls`).toEqual(expectedFirstAttempts)
      } finally {
        await first.close()
      }

      const second = await startFixtureHost({ provider, directory: location })
      try {
        const allow = await second.session(OPEN)
        const resumedStarted = Date.now()
        const resumed = await second.rpc("events_list", { account: "work", source: feed, cursor: firstCursor, limit: 1 }, allow)
        const resumedEnded = Date.now()
        expect(resumed.ok, `${feed} resumed: ${resumed.ok ? "" : resumed.failure.message}`).toBe(true)
        if (!resumed.ok) continue
        const resumedPage = expectCursorPage(
          resumed.value,
          {
            source: feed,
            events: [expectedEvents[feed][1]],
            more: false,
            cost: secondPageCost,
          },
          resumedStarted,
          resumedEnded,
        )
        terminalCursor = resumedPage.cursor
        expect(terminalCursor, `${feed} terminal cursor advances`).not.toBe(firstCursor)
        expect(provider.effects).toEqual([])
        expect(provider.state).toEqual(initialState)
        expectedResumeAttempts =
          feed === "mentions"
            ? [
                { server: "x-work", account: "work", tool: "get_users_me", arguments: userFields, ok: true },
                {
                  server: "x-work",
                  account: "work",
                  tool: feedTool[feed],
                  arguments: { id: "1001", max_results: 1, ...feedFields, since_id: "9001", until_id: "9003" },
                  ok: true,
                },
              ]
            : feed === "timeline"
              ? [
                  { server: "x-work", account: "work", tool: "get_users_me", arguments: userFields, ok: true },
                  {
                    server: "x-work",
                    account: "work",
                    tool: feedTool[feed],
                    arguments: { id: "1001", max_results: 1, ...feedFields, since_id: "9201", until_id: "9203" },
                    ok: true,
                  },
                ]
              : [
                  { server: "x-work", account: "work", tool: "get_users_me", arguments: userFields, ok: true },
                  {
                    server: "x-work",
                    account: "work",
                    tool: feedTool[feed],
                    arguments: { id: "1001", max_results: 1, ...feedFields, ...pageToken("fixture-page-1") },
                    ok: true,
                  },
                ]
        const attemptsThroughResume = frozenSnapshot([...expectedFirstAttempts, ...expectedResumeAttempts])
        expect(provider.attempts, `${feed} ordered resume calls`).toEqual(attemptsThroughResume)

        const wrongAliasExpectation = cursorFailure(`the cursor was not issued by events_list for X's ${feed} and this account`)
        const wrongAlias = await second.rpc("events_list", { account: "personal", source: feed, cursor: firstCursor, limit: 1 }, allow)
        expectCompleteFailure(wrongAlias, wrongAliasExpectation)
        expect(provider.attempts, `${feed} wrong alias calls`).toEqual(attemptsThroughResume)
        expect(provider.effects).toEqual([])
        expect(provider.state).toEqual(initialState)
        if (!wrongAlias.ok) {
          const mutatedFailure: RpcResult = {
            ok: false,
            failure: { ...wrongAlias.failure, metadata: { injected: true } },
          }
          expect(() => expectCompleteFailure(mutatedFailure, wrongAliasExpectation), `${feed} rejects failure metadata mutation`).toThrow()
          const mutatedNext: RpcResult = {
            ok: false,
            failure: {
              ...wrongAlias.failure,
              data: { ...(wrongAlias.failure.data as Record<string, unknown>), next: "Tampered next step." },
            },
          }
          expect(() => expectCompleteFailure(mutatedNext, wrongAliasExpectation), `${feed} rejects failure data mutation`).toThrow()
        }

        const wrongAliasTerminal = await second.rpc("events_list", { account: "personal", source: feed, cursor: terminalCursor, limit: 1 }, allow)
        expectCompleteFailure(wrongAliasTerminal, wrongAliasExpectation)
        expect(provider.attempts, `${feed} wrong alias terminal calls`).toEqual(attemptsThroughResume)
        expect(provider.effects).toEqual([])
        expect(provider.state).toEqual(initialState)
      } finally {
        await second.close()
      }

      const third = await startFixtureHost({ provider, directory: location })
      try {
        const allow = await third.session(OPEN)
        const terminalStarted = Date.now()
        const terminal = await third.rpc("events_list", { account: "work", source: feed, cursor: terminalCursor, limit: 1 }, allow)
        const terminalEnded = Date.now()
        expect(terminal.ok, `${feed} terminal resume: ${terminal.ok ? "" : terminal.failure.message}`).toBe(true)
        if (!terminal.ok) continue
        expectCursorPage(
          terminal.value,
          {
            source: feed,
            events: [],
            more: false,
            cost: terminalCosts[feed],
          },
          terminalStarted,
          terminalEnded,
        )
        expect(provider.effects).toEqual([])
        expect(provider.state).toEqual(initialState)
        const expectedTerminalAttempts =
          feed === "bookmarks"
            ? [
                { server: "x-work", account: "work", tool: "get_users_me", arguments: userFields, ok: true },
                { server: "x-work", account: "work", tool: feedTool[feed], arguments: { id: "1001", max_results: 1, "post.fields": postFields }, ok: true },
              ]
            : [
                { server: "x-work", account: "work", tool: "get_users_me", arguments: userFields, ok: true },
                {
                  server: "x-work",
                  account: "work",
                  tool: feedTool[feed],
                  arguments: { id: "1001", max_results: 1, "post.fields": postFields, since_id: feed === "mentions" ? "9002" : "9202" },
                  ok: true,
                },
              ]
        expect(provider.attempts, `${feed} all ordered reads through final page`).toEqual([
          ...expectedFirstAttempts,
          ...expectedResumeAttempts,
          ...expectedTerminalAttempts,
        ])
      } finally {
        await third.close()
      }

      const ownerState = createXFixtureState()
      ;(ownerState.accounts.work.user as { id: string; username: string; name: string }).id = "1099"
      ;(ownerState.accounts.work.user as { id: string; username: string; name: string }).username = "anaother"
      ;(ownerState.accounts.work.user as { id: string; username: string; name: string }).name = "Ana Other"
      const ownerProvider = createXFixtureProvider(ownerState)
      const ownerLocation = mkdtempSync(join(tmpdir(), `x-fixture-owner-${feed}-`))
      directories.push(ownerLocation)
      const ownerHost = await startFixtureHost({ provider: ownerProvider, directory: ownerLocation })
      try {
        const allow = await ownerHost.session(OPEN)
        const beforeOwner = frozenSnapshot(ownerProvider.state)
        const ownerExpectedAttempts = [
          { server: "x-work", account: "work", tool: "get_users_me", arguments: userFields, ok: true },
        ]
        const wrongOwner = await ownerHost.rpc("events_list", { account: "work", source: feed, cursor: firstCursor, limit: 1 }, allow)
        expectCompleteFailure(wrongOwner, cursorCostFailure(`the cursor belongs to a different X account owner for alias "work"`))
        expect(ownerProvider.attempts, `${feed} wrong owner calls`).toEqual(ownerExpectedAttempts)
        expect(ownerProvider.effects).toEqual([])
        expect(ownerProvider.state).toEqual(beforeOwner)

        const wrongOwnerTerminal = await ownerHost.rpc("events_list", { account: "work", source: feed, cursor: terminalCursor, limit: 1 }, allow)
        expectCompleteFailure(wrongOwnerTerminal, cursorFailure(`the cursor belongs to a different X account owner for alias "work"`))
        expect(ownerProvider.attempts, `${feed} all owner reads through terminal refusal`).toEqual(ownerExpectedAttempts)
        expect(ownerProvider.effects).toEqual([])
        expect(ownerProvider.state).toEqual(beforeOwner)
      } finally {
        await ownerHost.close()
      }
    }

    const filteredCases = [
      {
        feed: "mentions" as const,
        since: "2026-11-18T10:20:00.000Z",
        expectedEvents: [EXPECTED_EVENT_9002],
        cost: [{ per: "post", count: 1 }, { per: "author", count: 1 }, { per: "user", count: 1 }],
        expectedFeedCallArgs: { id: "1001", max_results: 60, ...feedFields, start_time: "2026-11-18T10:20:00.000Z" },
      },
      {
        feed: "bookmarks" as const,
        since: "2026-11-19T08:50:00.000Z",
        expectedEvents: [EXPECTED_EVENT_BOOKMARK_9102],
        cost: [{ per: "post", count: 2 }, { per: "author", count: 2 }, { per: "user", count: 1 }],
        expectedFeedCallArgs: { id: "1001", max_results: 30, ...feedFields },
      },
      {
        feed: "timeline" as const,
        since: timelineSince,
        expectedEvents: [EXPECTED_EVENT_9201, EXPECTED_EVENT_9202],
        cost: [{ per: "post", count: 2 }, { per: "author", count: 2 }, { per: "user", count: 1 }],
        expectedFeedCallArgs: { id: "1001", max_results: 100, ...feedFields, start_time: timelineSince },
      },
    ]
    for (const entry of filteredCases) {
      const provider = createXFixtureProvider()
      const host = await startFixtureHost({ provider })
      try {
        const allow = await host.session(OPEN)
        const started = Date.now()
        const page = await host.rpc("events_list", { account: "work", source: entry.feed, since: entry.since }, allow)
        const ended = Date.now()
        expect(page.ok, `${entry.feed} filtered page: ${page.ok ? "" : page.failure.message}`).toBe(true)
        if (!page.ok) continue
        expectCursorPage(
          page.value,
          {
            source: entry.feed,
            events: entry.expectedEvents,
            more: false,
            cost: entry.cost,
          },
          started,
          ended,
        )
        expect(provider.effects).toEqual([])
        expect(provider.state).toEqual(frozenSnapshot(createXFixtureState()) as unknown as Record<string, unknown>)
        expect(provider.attempts, `${entry.feed} time filter ordered calls`).toEqual([
          { server: "x-work", account: "work", tool: "get_users_me", arguments: userFields, ok: true },
          { server: "x-work", account: "work", tool: feedTool[entry.feed], arguments: entry.expectedFeedCallArgs, ok: true },
        ])
      } finally {
        await host.close()
      }
    }
  })
})
