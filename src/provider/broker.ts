// Host-neutral connector-token broker client for `mode: "broker"` X accounts.
//
// Delegates token resolution to `@we-the-rebel-alliance/plugin-contract/credentials`'s `createConnectorTokenAccessor`,
// keeping OAuth client secrets and refresh tokens strictly outside the VM (`Symbol.for("opencode.plugin.connectorToken")`
// or `OPENCODE_CONNECTOR_TOKEN_URL`). Never passes standalone `ctx.integration`, so broker mode refuses cleanly when the
// host connector bridge is absent and never falls back to OpenCode's local credential store.
import { randomUUID } from "node:crypto"
import { redactReason } from "@we-the-rebel-alliance/plugin-contract/accounts"
import {
  CONNECTOR_TOKEN_URL_ENV,
  createConnectorTokenAccessor,
  DEFAULT_CONNECTOR_TOKEN_SYMBOL,
  DEFAULT_RESOURCE_TOKEN_SYMBOL,
  type ConnectorTokenResult,
} from "@we-the-rebel-alliance/plugin-contract/credentials"
import { ProviderError } from "./errors.js"
import type { XResult } from "./parse.js"

/** The fixed connector kind requested from the host broker. Never overridden by account options. */
const X_BROKER_KIND = "x"

/** Proactive token refresh margin before expiry. */
const REFRESH_MARGIN_MS = 30_000

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]", "::1"])

/** Validate and normalize an optional top-level `connectorTokenEndpoint` URL (https, or loopback http only). */
export function validateConnectorTokenEndpoint(raw: string): string {
  const trimmed = raw.trim()
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    throw new Error("OPTIONS_INVALID: options.connectorTokenEndpoint must be a valid URL. Next step: use an https:// URL or a loopback http:// URL.")
  }
  if (parsed.protocol === "https:") return parsed.toString()
  if (parsed.protocol === "http:" && LOOPBACK_HOSTS.has(parsed.hostname)) return parsed.toString()
  throw new Error("OPTIONS_INVALID: options.connectorTokenEndpoint must use https:// (or http:// on loopback only). Next step: update or remove options.connectorTokenEndpoint.")
}

/** True when `createConnectorTokenAccessor` will dispatch over the HTTP broker endpoint rather than a symbol bridge. */
export function usesHttpConnectorEndpoint(
  endpoint: string | undefined,
  env: Readonly<Record<string, string | undefined>> = process.env,
): boolean {
  if (typeof endpoint === "string" && endpoint.trim() !== "") return true
  const envUrl = env[CONNECTOR_TOKEN_URL_ENV]
  return typeof envUrl === "string" && envUrl.trim() !== ""
}

/** True when the host exposes a connector-token bridge via `OPENCODE_CONNECTOR_TOKEN_URL`, `Symbol.for("opencode.plugin.connectorToken")`, or `.connectorToken` on `Symbol.for("opencode.plugin.resourceToken")`. */
export function hasHostConnectorToken(env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  if (usesHttpConnectorEndpoint(undefined, env)) return true
  try {
    const target = globalThis as unknown as Record<symbol, unknown>
    const found = target[Symbol.for(DEFAULT_CONNECTOR_TOKEN_SYMBOL)]
    if (typeof found === "function") return true
    if (typeof found === "object" && found !== null && !Array.isArray(found)) {
      const bridge = found as Record<string, unknown>
      if (typeof bridge["connectorToken"] === "function" || typeof bridge["token"] === "function") return true
    }
    const shared = target[Symbol.for(DEFAULT_RESOURCE_TOKEN_SYMBOL)]
    if (typeof shared === "object" && shared !== null && !Array.isArray(shared)) {
      if (typeof (shared as Record<string, unknown>)["connectorToken"] === "function") return true
    }
  } catch {
    return false
  }
  return false
}

const POLICY_DENIAL_RE = /(?:^|[^a-z])(principal_disabled|scope_not_allowed|unattended_ship_floor|access_denied|authority_denied)(?:$|[^a-z])/i
const UNCONFIGURED_RE = /not[\s_-]+(?:configured|set[\s_-]*up)|no\s+(?:oauth\s+)?client|missing\s+client|connector\s+(?:is\s+)?not[\s_-]+(?:configured|enabled|set[\s_-]*up)/i
const RATE_LIMIT_RE =
  /(?:\bHTTP\s*429\b|\banswered\s+429\b|\bstatus\s*[:=]?\s*429\b|\b429\s+too\s+many\s+requests\b|\btoo\s+many\s+requests\b|\brate[\s_-]*limit(?:ed|ing)?\b|\bslow[\s_-]*down\b|\boverloaded\b|\btoken\s+ceiling\s+reached\b|^\s*429\s*$)/i

/** Honest status sentence when the organisation's administrator has not entered an X OAuth client yet. */
export const X_NOT_CONFIGURED_REASON = "Your administrator has not set up X yet"
/** Next step paired with `X_NOT_CONFIGURED_REASON`. */
export const X_NOT_CONFIGURED_NEXT = "Ask your organisation's administrator to set up X, then read status again."

/** True when a connector-token refusal explicitly indicates the organisation has not configured X yet (never arbitrary 403s or policy denials). */
function isNotConfiguredRefusal(code: string, message: string): boolean {
  if (POLICY_DENIAL_RE.test(message)) return false
  return (code === "PERMISSION_DENIED" || code === "NEEDS_SIGN_IN") && UNCONFIGURED_RE.test(message)
}

/** Raised strictly when X's MCP transport answers HTTP 401, so only true transport auth rejections trigger a single token refresh. */
class BrokerHttp401Error extends ProviderError {
  constructor(tool: string) {
    super("NEEDS_SIGN_IN", `X's ${tool} rejected the access token (HTTP 401)`, "Sign in to X again in your workspace connector settings.")
  }
}

interface CachedBrokerToken {
  readonly token: string
  readonly expiresAtMs?: number
}

/** Options for the in-memory broker token cache. */
interface BrokerTokenCacheOptions {
  readonly endpoint?: string | undefined
  readonly orgId?: string | undefined
  readonly env?: Readonly<Record<string, string | undefined>> | undefined
  readonly fetch?: typeof globalThis.fetch | undefined
  readonly now?: (() => number) | undefined
  readonly scopes?: readonly string[] | undefined
}

/** In-memory cache of short-lived connector tokens keyed by `(alias, sessionID)`. */
export interface BrokerTokenCache {
  resolve(
    alias: string,
    options?: {
      readonly sessionID?: string | undefined
      readonly forceRefresh?: boolean | undefined
      readonly signal?: AbortSignal | undefined
    },
  ): Promise<string>
  /** Check whether this alias can obtain a token without calling any metered X endpoint. */
  status(
    alias: string,
    options?: {
      readonly sessionID?: string | undefined
      readonly signal?: AbortSignal | undefined
    },
  ): Promise<
    | { readonly ok: true }
    | { readonly ok: false; readonly notConfigured: true; readonly reason: string }
    | { readonly ok: false; readonly notConfigured: false; readonly state: "needs_sign_in" | "error"; readonly reason: string; readonly next?: string }
  >
  invalidate(alias: string, sessionID?: string): void
}

function normalizeExpiryMs(expiresAt: number | undefined, expiresIn: number | undefined, nowMs: number): number | undefined {
  if (expiresAt !== undefined && Number.isFinite(expiresAt)) {
    return expiresAt > 1e12 ? expiresAt : expiresAt * 1000
  }
  if (expiresIn !== undefined && Number.isFinite(expiresIn)) {
    return nowMs + Math.max(0, Math.floor(expiresIn)) * 1000
  }
  return undefined
}

function cacheKeyOf(alias: string, sessionID: string | undefined): string {
  return `${alias}\0${sessionID ?? ""}`
}

function scrubToken(message: string, token: string): string {
  const trimmed = token.trim()
  if (trimmed === "" || !message.includes(trimmed)) return message
  return message.split(trimmed).join("[redacted]")
}

function failureFromConnector(result: Extract<ConnectorTokenResult, { readonly ok: false }>, alias: string): ProviderError {
  const what = redactReason(result.what.trim() !== "" ? result.what : `the host could not issue a connector token for X (${alias})`)
  if (RATE_LIMIT_RE.test(result.what) || result.code === "RATE_LIMITED") {
    return new ProviderError("RATE_LIMITED", what, "Wait for the rate limit window to reset and try again.")
  }
  if (isNotConfiguredRefusal(result.code, result.what)) {
    return new ProviderError("NEEDS_SIGN_IN", X_NOT_CONFIGURED_REASON, X_NOT_CONFIGURED_NEXT)
  }
  if (result.code === "NEEDS_SIGN_IN") {
    return new ProviderError(
      "NEEDS_SIGN_IN",
      what,
      result.next.trim() !== "" ? redactReason(result.next) : `Authorise X for the account "${alias}" in your workspace connector settings, then try again.`,
    )
  }
  if (result.code === "PERMISSION_DENIED") {
    return new ProviderError("SCOPE_MISSING", what, result.next.trim() !== "" ? redactReason(result.next) : "Ask your workspace administrator to allow X access for this account.")
  }
  if (result.code === "INPUT_INVALID") {
    return new ProviderError("INPUT_INVALID", what, result.next.trim() !== "" ? redactReason(result.next) : "Check the X connector configuration and requested scopes.")
  }
  return new ProviderError("UNAVAILABLE", what, result.next.trim() !== "" ? redactReason(result.next) : "Try again; if it keeps failing, check the host connector broker.")
}

/** Create an in-memory broker token cache backed by `createConnectorTokenAccessor`. */
export function createBrokerTokenCache(options: BrokerTokenCacheOptions = {}): BrokerTokenCache {
  const now = options.now ?? Date.now
  const scope = options.scopes !== undefined && options.scopes.length > 0 ? options.scopes.join(" ") : undefined
  const accessor = createConnectorTokenAccessor({
    ...(options.endpoint === undefined ? {} : { endpoint: options.endpoint }),
    ...(options.orgId === undefined ? {} : { orgId: options.orgId }),
    ...(options.env === undefined ? {} : { env: options.env }),
    ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
  })
  const cache = new Map<string, CachedBrokerToken>()
  const keyGenerations = new Map<string, number>()
  const aliasGenerations = new Map<string, number>()
  const refreshedKeyGen = new Map<string, number>()
  const refreshedKeyAliasGen = new Map<string, number>()

  const keyGenOf = (key: string) => keyGenerations.get(key) ?? 0
  const aliasGenOf = (alias: string) => aliasGenerations.get(alias) ?? 0

  async function request(
    alias: string,
    callOptions: {
      readonly sessionID?: string | undefined
      readonly forceRefresh?: boolean | undefined
      readonly signal?: AbortSignal | undefined
    } = {},
  ): Promise<ConnectorTokenResult> {
    const sessionID = callOptions.sessionID !== undefined && callOptions.sessionID !== "" ? callOptions.sessionID : undefined
    return accessor.token(X_BROKER_KIND, {
      account: alias,
      ...(sessionID === undefined ? {} : { sessionID }),
      ...(scope === undefined ? {} : { scope, scopes: options.scopes }),
      ...(callOptions.forceRefresh === true ? { forceRefresh: true } : {}),
      ...(callOptions.signal === undefined ? {} : { signal: callOptions.signal }),
    })
  }

  return {
    async resolve(alias, callOptions = {}) {
      const sessionID = callOptions.sessionID !== undefined && callOptions.sessionID !== "" ? callOptions.sessionID : undefined
      const key = cacheKeyOf(alias, sessionID)
      const keyGen = keyGenOf(key)
      const aliasGen = aliasGenOf(alias)
      const forceRefresh =
        callOptions.forceRefresh === true ||
        (refreshedKeyGen.get(key) ?? 0) < keyGen ||
        (refreshedKeyAliasGen.get(key) ?? 0) < aliasGen
      if (forceRefresh) {
        cache.delete(key)
      } else {
        const cached = cache.get(key)
        if (cached !== undefined && (cached.expiresAtMs === undefined || now() + REFRESH_MARGIN_MS < cached.expiresAtMs)) {
          return cached.token
        }
      }
      const result = await request(alias, {
        ...(sessionID === undefined ? {} : { sessionID }),
        ...(forceRefresh ? { forceRefresh: true } : {}),
        ...(callOptions.signal === undefined ? {} : { signal: callOptions.signal }),
      })
      if (!result.ok) {
        throw failureFromConnector(result, alias)
      }
      const expiresAtMs = normalizeExpiryMs(result.value.expiresAt, result.value.expiresIn, now())
      if (keyGenOf(key) !== keyGen || aliasGenOf(alias) !== aliasGen) {
        return result.value.accessToken
      }
      if (forceRefresh) {
        refreshedKeyGen.set(key, keyGen)
        refreshedKeyAliasGen.set(key, aliasGen)
      }
      if (expiresAtMs !== undefined && now() + REFRESH_MARGIN_MS < expiresAtMs) {
        cache.set(key, { token: result.value.accessToken, expiresAtMs })
      } else if (expiresAtMs === undefined) {
        cache.set(key, { token: result.value.accessToken })
      } else {
        cache.delete(key)
      }
      return result.value.accessToken
    },

    async status(alias, callOptions = {}) {
      try {
        await this.resolve(alias, callOptions)
        return { ok: true }
      } catch (error) {
        if (error instanceof ProviderError) {
          if (error.what === X_NOT_CONFIGURED_REASON) {
            return { ok: false, notConfigured: true, reason: X_NOT_CONFIGURED_REASON }
          }
          if (error.code === "NEEDS_SIGN_IN") {
            return { ok: false, notConfigured: false, state: "needs_sign_in", reason: error.what, next: error.next }
          }
          return { ok: false, notConfigured: false, state: "error", reason: error.what, next: error.next }
        }
        return { ok: false, notConfigured: false, state: "error", reason: redactReason(error instanceof Error ? error.message : String(error)) }
      }
    },

    invalidate(alias, sessionID) {
      if (sessionID !== undefined) {
        const key = cacheKeyOf(alias, sessionID === "" ? undefined : sessionID)
        cache.delete(key)
        keyGenerations.set(key, keyGenOf(key) + 1)
        return
      }
      const prefix = `${alias}\0`
      aliasGenerations.set(alias, aliasGenOf(alias) + 1)
      for (const existing of [...cache.keys()]) {
        if (existing.startsWith(prefix)) cache.delete(existing)
      }
      for (const existing of [...keyGenerations.keys()]) {
        if (existing.startsWith(prefix)) keyGenerations.delete(existing)
      }
      for (const existing of [...refreshedKeyGen.keys()]) {
        if (existing.startsWith(prefix)) refreshedKeyGen.delete(existing)
      }
      for (const existing of [...refreshedKeyAliasGen.keys()]) {
        if (existing.startsWith(prefix)) refreshedKeyAliasGen.delete(existing)
      }
    },
  }
}

function parseJsonRpcResponse(raw: string, contentType: string, requestId?: string): unknown {
  const trimmed = raw.trim()
  if (trimmed === "") return undefined
  if (contentType.toLowerCase().includes("text/event-stream") || trimmed.startsWith("data:") || trimmed.startsWith("event:")) {
    const dataLines: string[] = []
    for (const line of trimmed.split(/\r?\n/)) {
      if (line.startsWith("data:")) {
        const value = line.slice(5).trim()
        if (value !== "" && value !== "[DONE]") dataLines.push(value)
      }
    }
    let fallback: unknown
    let responseCandidate: unknown
    for (let i = dataLines.length - 1; i >= 0; i -= 1) {
      const candidate = dataLines[i]
      if (candidate === undefined) continue
      let parsed: unknown
      try {
        parsed = JSON.parse(candidate) as unknown
      } catch {
        continue
      }
      if (fallback === undefined) fallback = parsed
      if (isPlain(parsed) && ("result" in parsed || "error" in parsed)) {
        if (requestId !== undefined && parsed["id"] === requestId) return parsed
        if (responseCandidate === undefined) responseCandidate = parsed
      }
    }
    return responseCandidate ?? fallback
  }
  return JSON.parse(trimmed) as unknown
}

function isPlain(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function extractResultText(result: Record<string, unknown>): string | undefined {
  const content = result["content"]
  if (!Array.isArray(content)) return undefined
  for (const part of content) {
    if (isPlain(part) && part["type"] === "text" && typeof part["text"] === "string" && part["text"].trim() !== "") {
      return part["text"].trim()
    }
  }
  return undefined
}

/** Invoke one tool on X's hosted MCP endpoint using a short-lived broker bearer token. */
export async function callBrokerMcpTool(options: {
  readonly endpoint: string
  readonly token: string
  readonly tool: string
  readonly input: Readonly<Record<string, unknown>>
  readonly signal?: AbortSignal | undefined
  readonly fetch?: typeof globalThis.fetch | undefined
}): Promise<XResult> {
  const send = options.fetch ?? globalThis.fetch
  const requestId = randomUUID()
  const response = await send(options.endpoint, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      authorization: `Bearer ${options.token}`,
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: requestId,
      method: "tools/call",
      params: {
        name: options.tool,
        arguments: options.input,
      },
    }),
    redirect: "error",
    ...(options.signal === undefined ? {} : { signal: options.signal }),
  })
  const text = await response.text().catch(() => "")
  if (response.status === 401) {
    throw new BrokerHttp401Error(options.tool)
  }
  if (response.status === 403) {
    throw new ProviderError("SCOPE_MISSING", `X's ${options.tool} was refused (HTTP 403)`, "Add the required scope to the X app and sign in to that account again.")
  }
  if (response.status === 429) {
    throw new ProviderError("RATE_LIMITED", `X's ${options.tool} was rate-limited (HTTP 429)`, "Wait a short while, then call the method again.")
  }
  if (response.status < 200 || response.status >= 300) {
    throw new ProviderError("UNAVAILABLE", `X's ${options.tool} answered HTTP ${response.status}`, "Read the plugin's status and check X usage before planning a new call; do not retry automatically.")
  }
  let parsed: unknown
  try {
    parsed = parseJsonRpcResponse(text, response.headers.get("content-type") ?? "", requestId)
  } catch {
    throw new ProviderError("UNAVAILABLE", `X's ${options.tool} returned unreadable JSON`, "Read the plugin's status before trying again.")
  }
  if (!isPlain(parsed)) {
    throw new ProviderError("UNAVAILABLE", `X's ${options.tool} returned an unexpected MCP response`, "Read the plugin's status before trying again.")
  }
  const rpcError = parsed["error"]
  if (isPlain(rpcError)) {
    const rawMsg = typeof rpcError["message"] === "string" ? rpcError["message"] : "MCP error"
    const detail = redactReason(scrubToken(rawMsg, options.token))
    const lower = detail.toLowerCase()
    const code = /(?:^|\D)429\b|rate limit|too many requests/.test(lower)
      ? "RATE_LIMITED"
      : /(?:^|\D)401\b|unauthori[sz]ed|invalid[ _-]?token|token (?:expired|has expired)/.test(lower)
        ? "NEEDS_SIGN_IN"
        : /(?:^|\D)403\b|forbidden|scope/.test(lower)
          ? "SCOPE_MISSING"
          : "UNAVAILABLE"
    throw new ProviderError(code, `X's ${options.tool} failed: ${detail}`, code === "NEEDS_SIGN_IN" ? "Sign in to X again in your workspace connector settings." : "Read the plugin's status and check X usage before planning a new call; do not retry automatically.")
  }
  const result = parsed["result"]
  if (!isPlain(result)) {
    throw new ProviderError("UNAVAILABLE", `X's ${options.tool} returned no MCP result`, "Read the plugin's status before trying again.")
  }
  if (result["isError"] === true) {
    const detail = redactReason(scrubToken(extractResultText(result) ?? "tool error", options.token))
    const lower = detail.toLowerCase()
    const code = /(?:^|\D)429\b|rate limit|too many requests/.test(lower)
      ? "RATE_LIMITED"
      : /(?:^|\D)401\b|unauthori[sz]ed|invalid[ _-]?token|token (?:expired|has expired)/.test(lower)
        ? "NEEDS_SIGN_IN"
        : /(?:^|\D)403\b|forbidden|scope/.test(lower)
          ? "SCOPE_MISSING"
          : "UNAVAILABLE"
    throw new ProviderError(code, `X's ${options.tool} failed: ${detail}`, code === "NEEDS_SIGN_IN" ? "Sign in to X again in your workspace connector settings." : "Read the plugin's status and check X usage before planning a new call; do not retry automatically.")
  }
  const content = Array.isArray(result["content"]) ? (result["content"] as readonly { readonly type?: string; readonly text?: string }[]) : undefined
  const output = result["structuredContent"] ?? result["output"]
  return {
    ...(content === undefined ? {} : { content }),
    ...(output === undefined ? {} : { output }),
    ...(result["usage"] === undefined ? {} : { usage: result["usage"] }),
  }
}

/** Build the broker tool caller that retries at most once, strictly on HTTP 401 transport rejections. */
export function createBrokerToolCaller(options: {
  readonly endpoint: string
  readonly cache: BrokerTokenCache
  readonly fetch?: typeof globalThis.fetch | undefined
}): (account: string, tool: string, input: Readonly<Record<string, unknown>>, call: unknown) => Promise<XResult> {
  return async (account, tool, input, call) => {
    const ctxCall = call as { readonly sessionID?: string | undefined; readonly signal?: AbortSignal | undefined }
    const token = await options.cache.resolve(account, {
      ...(ctxCall.sessionID === undefined ? {} : { sessionID: ctxCall.sessionID }),
      ...(ctxCall.signal === undefined ? {} : { signal: ctxCall.signal }),
    })
    try {
      return await callBrokerMcpTool({
        endpoint: options.endpoint,
        token,
        tool,
        input,
        ...(ctxCall.signal === undefined ? {} : { signal: ctxCall.signal }),
        ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
      })
    } catch (error) {
      if (error instanceof BrokerHttp401Error && ctxCall.signal?.aborted !== true) {
        options.cache.invalidate(account, ctxCall.sessionID ?? "")
        const refreshed = await options.cache.resolve(account, {
          ...(ctxCall.sessionID === undefined ? {} : { sessionID: ctxCall.sessionID }),
          forceRefresh: true,
          ...(ctxCall.signal === undefined ? {} : { signal: ctxCall.signal }),
        })
        return callBrokerMcpTool({
          endpoint: options.endpoint,
          token: refreshed,
          tool,
          input,
          ...(ctxCall.signal === undefined ? {} : { signal: ctxCall.signal }),
          ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
        })
      }
      throw error
    }
  }
}
