// The X provider: the host's own executors for the vendor's MCP server, one per account alias.
//
// X's hosted MCP server holds the OAuth credential. OpenCode registers one server per alias, named `x` for `default`
// and `x-<alias>` for another, and names each of its tools `<server>_<tool>`. This module looks the executor up by
// those names and runs it with the caller's context, so the session's rules apply and the plugin holds no token. It is
// the one place the endpoint, the scopes and a tool name are written.
import { randomUUID } from "node:crypto"
import { toolAction } from "@we-the-rebel-alliance/plugin-contract/access"
import { accountName, redactReason } from "@we-the-rebel-alliance/plugin-contract/accounts"
import type { ErrorCode } from "@we-the-rebel-alliance/plugin-contract/events"
import type { McpActionAllowance } from "@we-the-rebel-alliance/plugin-contract/register"
import { ProviderError, signInNext, type ServerState, type ServerStatus } from "./errors.js"
import { conversationsPage, listsPage, postsPage, record, text, trendsPage, userOf, type ConversationsPage, type ListsPage, type PostsPage, type TrendsPage, type XResult, type XUser } from "./parse.js"

/** The plugin's name, which derives every server and tool name. */
export const PLUGIN = "x"
/** X's hosted MCP server. Named once, here. */
export const X_ENDPOINT = "https://api.x.com/mcp"
/** Default starting port for loopback OAuth callbacks; distinct aliases offset from this port to avoid collisions. */
export const X_CALLBACK_PORT = 8766
/** X's OAuth 2.0 token revocation endpoint. */
export const X_REVOKE_URL = "https://api.x.com/2/oauth2/revoke"
/** The default callback for a single/first alias. */
export const X_REDIRECT_URI = `http://127.0.0.1:${X_CALLBACK_PORT}/callback`
/** Derive a distinct loopback callback URI per alias index so multiple aliases do not collide on one port. */
export function redirectUriFor(alias: string, aliases: readonly string[] = [alias], basePort = X_CALLBACK_PORT): string {
  const index = aliases.indexOf(alias)
  const port = basePort + Math.max(index, 0)
  return `http://127.0.0.1:${port}/callback`
}
/**
 * The scopes the plugin asks for. X's 401 names none, so they are pinned; `offline.access` is what makes X issue a
 * refresh token, and the write scopes are what the bookmark, post, Article, media and chat tools need.
 */
export const X_SCOPES: readonly string[] = [
  "tweet.read",
  "users.read",
  "follows.read",
  "like.read",
  "block.read",
  "list.read",
  "list.write",
  "space.read",
  "broadcast.read",
  "calls.read",
  "bookmark.read",
  "bookmark.write",
  "tweet.write",
  "media.write",
  "offline.access",
]

/** The events feeds, in the order a call without a source falls back to. */
export const FEEDS = ["mentions", "bookmarks", "timeline"] as const
export type Feed = (typeof FEEDS)[number]

/** The snapshot source: the account's chat conversations, one page at a time. */
export const DMS = "dms"
/** The snapshot source: worldwide or chosen-WOEID trends. */
export const TRENDS = "trends"
/** The snapshot source: the account's owned lists. */
export const LISTS = "lists"
/** The X read behind the direct-message inbox. Named once. */
const DMS_TOOL = "get_chat_conversations"
/** The X reads behind the trends and lists snapshots. Named once. */
const TRENDS_TOOL = "get_trends_by_woeid"
const LISTS_TOOL = "get_users_owned_lists"

/** The X read behind each feed. Named once; every handler and manifest operation uses these names. */
const FEED_TOOL: Readonly<Record<Feed, string>> = {
  mentions: "get_users_mentions",
  bookmarks: "get_users_bookmarks",
  timeline: "get_users_timeline",
}

/** What one read of X returned, for the page's metered cost. */
export interface ReadCounts {
  readonly posts: number
  readonly authors: number
  readonly users: number
}

/** One tool the host lists: the vendor's, keyed by its effective name. */
export interface ToolExecutor {
  readonly id: string
  execute(input: unknown, context: unknown): Promise<XResult>
}

/** Optional direct transport for broker-mode aliases whose short-lived bearer token comes from the host connector bridge. */
interface BrokerTransport {
  isBroker(account: string): boolean
  callTool(account: string, tool: string, input: Readonly<Record<string, unknown>>, call: unknown): Promise<XResult>
}

/** What the provider needs from the host: the tool list, optional broker transport, and MCP server states. */
export interface ProviderHost {
  readonly tools: { list(): Promise<readonly ToolExecutor[]> }
  readonly servers?: (() => Promise<readonly ServerState[]>) | undefined
  readonly broker?: BrokerTransport | undefined
}

/** The provider's three reads. A failure is a ProviderError in the contract's form. */
export interface Provider {
  /** Who is signed in for the alias: one metered user read, and no content. */
  me(account: string, call: unknown): Promise<{ readonly user: XUser; readonly cost: ReadCounts }>
  /** One page of a feed. */
  page(account: string, feed: Feed, input: Readonly<Record<string, unknown>>, call: unknown): Promise<PostsPage>
  /** One page of the account's chat conversations. */
  conversations(account: string, input: Readonly<Record<string, unknown>>, call: unknown): Promise<ConversationsPage>
  /** One page of trends for a numeric WOEID. */
  trends(account: string, input: Readonly<Record<string, unknown>>, call: unknown): Promise<TrendsPage>
  /** One page of the account's owned lists. */
  lists(account: string, input: Readonly<Record<string, unknown>>, call: unknown): Promise<ListsPage>
  /** Run one X tool that writes, and answer X's own result for the handler to read. */
  write(account: string, tool: string, input: Readonly<Record<string, unknown>>, call: unknown): Promise<XResult>
  /** OpenCode's MCP servers, or an empty list when the host has none to read. */
  servers(): Promise<readonly ServerState[]>
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value)
const redacted = (value: unknown) => redactReason(value instanceof Error ? value.message : String(value))

/** OpenCode's permission refusals, which must reach the register unchanged so it answers PERMISSION_DENIED. */
const permissionTag = (tag: unknown) => typeof tag === "string" && tag.startsWith("Permission.")

/** What the host says about an alias's server: a state, "unknown" when the list could not be read, or no entry. */
type ServerLookup = ServerState | "unknown" | undefined

/** The refusal for one tool that could not run, with its first line cut and redacted. */
function failure(tool: string, error: unknown, server: string, state: ServerLookup): ProviderError {
  if (permissionTag(isRecord(error) ? error["_tag"] : undefined)) throw error
  // A Tool.Error with a cause is a refused permission check, not X's own failure (4a's host behaviour).
  if (isRecord(error) && error["_tag"] === "Tool.Error" && error["error"] !== undefined) throw error
  const message = redacted(error)
  const lowered = message.toLowerCase()
  const next = (code: ErrorCode): string =>
    code === "NEEDS_SIGN_IN"
      ? signInNext(typeof state === "object" ? state.name : server)
      : code === "RATE_LIMITED"
        ? "Wait a short while, then call the method again."
        : code === "SCOPE_MISSING"
          ? "Add the scope to the X app and sign in to that account again."
          : "Read the plugin's status and check X usage before planning a new call; do not retry automatically."
  const code: ErrorCode = /(?:^|\D)429\b|rate limit|too many requests/.test(lowered)
    ? "RATE_LIMITED"
    : /(?:^|\D)401\b|unauthori[sz]ed|invalid[ _-]?token|token (?:expired|has expired|refresh)|needs[ _-]?auth|sign[ -]?in required|credential/.test(lowered)
      ? "NEEDS_SIGN_IN"
      : /(?:^|\D)403\b|forbidden|scope/.test(lowered)
        ? "SCOPE_MISSING"
        : "UNAVAILABLE"
  return new ProviderError(code, `X's ${tool} failed: ${message}`, next(code))
}

/** The refusal for a server that is not there, one the host cannot list, or one it says needs attention. */
function unreachable(tool: string, server: string, state: ServerLookup): ProviderError {
  if (state === "unknown") {
    return new ProviderError("UNAVAILABLE", `OpenCode could not list its MCP servers, so whether X's ${server} is available is unknown`, `Read the plugin's status, then check whether X is available; do not retry automatically.`)
  }
  if (state === undefined) {
    return new ProviderError("UNAVAILABLE", `OpenCode lists no X MCP server named ${server}, so ${tool} cannot run`, `Add the ${server} MCP server, sign in, then read the status.`)
  }
  if (state.status === "needs_auth") {
    const detail = state.error === undefined ? `${server} needs a sign-in` : `${server} needs a sign-in: ${redacted(state.error)}`
    return new ProviderError("NEEDS_SIGN_IN", detail, signInNext(server))
  }
  if (state.status === "disabled") {
    return new ProviderError("UNAVAILABLE", `the ${server} MCP server is disabled, so ${tool} cannot run`, `Enable ${server} in the person's MCP settings.`)
  }
  if (state.status === "failed") {
    return new ProviderError("UNAVAILABLE", `the ${server} MCP server failed: ${redacted(state.error ?? "the host gave no reason")}`, `Check the connection, then read the status.`)
  }
  return new ProviderError("UNAVAILABLE", `OpenCode has no X tool ${server}_${tool}, so the read cannot run`, `Wait for ${server} to finish connecting, then read the status.`)
}

/**
 * The tool context one handler call gives a vendor tool: the same session, agent, cancellation and progress, under a
 * fresh inner call id. OpenCode's Code Mode permission gate rewrites a nested call's source id to its enclosing
 * execute call id, so a fresh id lets the guard match this exact inner call so the commit asks once in total, while
 * direct calls to the vendor's own tool still ask every time.
 */
function toolContext(call: unknown, id: string): unknown {
  const base = typeof call === "object" && call !== null ? (call as Record<string, unknown>) : {}
  const progress = base["progress"]
  return {
    sessionID: base["sessionID"],
    agent: base["agent"],
    messageID: base["messageID"],
    id,
    signal: base["signal"],
    progress: (update: Readonly<Record<string, unknown>>) =>
      typeof progress === "function" ? (progress as (update: Readonly<Record<string, unknown>>) => Promise<void>)(update) : Promise.resolve(),
    codemode: base["door"] === "codemode",
  }
}

/** The provider over one plugin context. */
export function createProvider(host: ProviderHost, mcpAllowance?: McpActionAllowance): Provider {
  const serverOf = (account: string) => accountName(PLUGIN, account)

  async function states(): Promise<readonly ServerState[]> {
    if (host.servers === undefined) return []
    return host.servers()
  }

  async function stateOf(account: string): Promise<ServerLookup> {
    const name = serverOf(account)
    let listed: readonly ServerState[]
    try {
      listed = await states()
    } catch {
      return "unknown"
    }
    return listed.find((entry) => entry.name === name)
  }

  /** Run one X tool as the caller: through the host broker bearer token in broker mode, or the host's MCP executor otherwise. */
  async function execute(account: string, tool: string, input: Readonly<Record<string, unknown>>, call: unknown): Promise<XResult> {
    const context = call as { readonly signal: AbortSignal }
    context.signal.throwIfAborted()
    if (host.broker?.isBroker(account) === true) {
      try {
        const result = await host.broker.callTool(account, tool, input, call)
        context.signal.throwIfAborted()
        return result
      } catch (error) {
        if (context.signal.aborted) throw error
        if (error instanceof ProviderError) throw error
        throw failure(tool, error, serverOf(account), undefined)
      }
    }
    const server = serverOf(account)
    const id = `${server}_${tool}`
    const executor = (await host.tools.list()).find((entry) => entry.id === id)
    // A cancellation can land while the list is in flight, before any executor exists to abort.
    context.signal.throwIfAborted()
    if (executor === undefined) throw unreachable(tool, server, await stateOf(account))
    const innerId = `call_${randomUUID()}`
    const release = mcpAllowance?.dispatch(innerId, toolAction(server, tool))
    try {
      const result = await executor.execute(input, toolContext(call, innerId))
      context.signal.throwIfAborted()
      return result
    } catch (error) {
      if (context.signal.aborted) throw error
      throw failure(tool, error, server, await stateOf(account))
    } finally {
      release?.()
    }
  }

  return {
    async me(account, call) {
      const response = await execute(account, "get_users_me", { "user.fields": "username,name" }, call)
      const user = userOf("get_users_me", response)
      return { user, cost: { posts: 0, authors: 0, users: 1 } }
    },

    async page(account, feed, input, call) {
      const tool = FEED_TOOL[feed]
      return postsPage(tool, await execute(account, tool, input, call))
    },

    async conversations(account, input, call) {
      return conversationsPage(DMS_TOOL, await execute(account, DMS_TOOL, input, call))
    },

    async trends(account, input, call) {
      return trendsPage(TRENDS_TOOL, await execute(account, TRENDS_TOOL, input, call))
    },

    async lists(account, input, call) {
      return listsPage(LISTS_TOOL, await execute(account, LISTS_TOOL, input, call))
    },

    async write(account, tool, input, call) {
      return execute(account, tool, input, call)
    },

    servers: states,
  }
}

/** The MCP servers `ctx.mcp.list()` reports, narrowed to the fields the plugin reads. */
export function serverStates(list: unknown): readonly ServerState[] {
  const output = record(list)
  const data = Array.isArray(output["data"]) ? output["data"] : []
  const statuses: readonly ServerStatus[] = ["connected", "pending", "disabled", "failed", "needs_auth"]
  return data.flatMap((entry): ServerState[] => {
    if (!isRecord(entry)) return []
    const name = text(entry["name"])
    const state = entry["status"]
    if (name === undefined || !isRecord(state)) return []
    const status = text(state["status"])
    if (status === undefined || !(statuses as readonly string[]).includes(status)) return []
    const error = text(state["error"])
    return [{ name, status: status as ServerStatus, ...(error === undefined ? {} : { error }) }]
  })
}
