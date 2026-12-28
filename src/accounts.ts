// Accounts: one vendor MCP server per alias, and the profile that tells OpenCode which X app to sign in with.
//
// X's hosted MCP server holds the account's OAuth credential, so the contract's `mcp` mechanism applies: `x` for the
// `default` alias and `x-<alias>` for any other. X has no dynamic client registration, so every server entry carries
// the person's own X developer app as `oauth.client_id`; a native app uses PKCE and needs no secret, and a confidential
// app names the environment variable that holds its secret, never the secret itself.
import type { Plugin } from "@opencode/plugin"
import { accountName, type AccountProfile, type AccountSignal } from "@we-the-rebel-alliance/plugin-contract/accounts"
import type { Manifest, Owner } from "@we-the-rebel-alliance/plugin-contract/manifest"
import { forwardsCallbackPort, redirectChoiceFrom, type RedirectChoice } from "./oauth.js"
import { DEFAULT_DAILY_LIMITS, type DailyLimits } from "./provider/daily-budget.js"
import { hasHostConnectorToken, type BrokerTokenCache } from "./provider/broker.js"
import type { ServerState } from "./provider/errors.js"
import { FEEDS, PLUGIN, redirectUriFor, X_CALLBACK_PORT, X_ENDPOINT, X_REVOKE_URL, X_SCOPES } from "./provider/index.js"
import type { OwnerStore } from "./provider/owner-store.js"

/** How one X account alias authenticates: OpenCode MCP OAuth or host connector-token broker. */
type AccountAuthMode = "oauth" | "broker"

/**
 * Effective auth mode for one alias: explicit `mode` wins; any BYO developer app config (`clientId`, `X_CLIENT_ID`,
 * `clientSecretEnv`, `redirectUri`, `oauth`) stays on `"oauth"`; otherwise a managed host connector bridge selects
 * `"broker"`, and stock OpenCode stays on `"oauth"`.
 */
export function effectiveAuthMode(
  account: AccountProfile,
  options: Readonly<Record<string, unknown>>,
  env: Readonly<Record<string, string | undefined>> = process.env,
): AccountAuthMode {
  const profile = account.profile ?? {}
  const explicit = profile["mode"]
  if (explicit === "broker" || explicit === "oauth") return explicit
  const hasByoOAuth =
    text(profile["clientId"]) !== undefined ||
    text(profile["clientSecretEnv"]) !== undefined ||
    text(profile["redirectUri"]) !== undefined ||
    portOf(profile["callbackPort"]) !== undefined ||
    profile["oauth"] !== undefined ||
    text(options["clientId"]) !== undefined ||
    text(options["clientSecretEnv"]) !== undefined ||
    text(options["redirectUri"]) !== undefined ||
    portOf(options["callbackPort"]) !== undefined ||
    options["oauth"] !== undefined ||
    text(env["X_CLIENT_ID"]) !== undefined ||
    text(env["X_OAUTH_REDIRECT_URI"]) !== undefined ||
    text(env["X_OAUTH_CALLBACK_PORT"]) !== undefined
  if (hasByoOAuth) return "oauth"
  if (text(options["connectorTokenEndpoint"]) !== undefined || hasHostConnectorToken(env)) return "broker"
  return "oauth"
}

/** One X MCP server, as the host takes it. */
interface RemoteServer {
  readonly [key: string]: unknown
  readonly type: "remote"
  readonly url: string
  readonly oauth: {
    readonly client_id?: string
    readonly redirect_uri: string
    readonly callback_port?: number
    readonly scope: string
    readonly client_secret?: string
  }
}

const text = (value: unknown): string | undefined => (typeof value === "string" && value.trim() !== "" ? value.trim() : undefined)
const portOf = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 65535 ? value : undefined

function aliasRedirectUri(
  alias: string,
  profile: Readonly<Record<string, unknown>>,
  options: Readonly<Record<string, unknown>>,
  aliases: readonly string[],
): string {
  const perAliasUri = text(profile["redirectUri"])
  if (perAliasUri !== undefined) return perAliasUri
  const perAliasPort = portOf(profile["callbackPort"])
  if (perAliasPort !== undefined) return `http://127.0.0.1:${perAliasPort}/callback`
  const index = Math.max(0, aliases.indexOf(alias))
  const sharedUri = text(options["redirectUri"])
  if (sharedUri !== undefined) {
    if (index === 0 || aliases.length <= 1) return sharedUri
    try {
      const parsed = new URL(sharedUri)
      if ((parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost") && parsed.port !== "") {
        const port = Number(parsed.port)
        if (Number.isInteger(port) && port >= 1 && port + index <= 65535) {
          parsed.port = String(port + index)
          return parsed.toString()
        }
      }
    } catch {
      // Fall through to shared URI if non-loopback or unparseable.
    }
    return sharedUri
  }
  const sharedPort = portOf(options["callbackPort"]) ?? X_CALLBACK_PORT
  return redirectUriFor(alias, aliases, sharedPort)
}

/**
 * The MCP server config for one alias. An empty profile inherits top-level client config or `X_CLIENT_ID`, or leaves
 * `client_id` unset so host/dynamic OAuth configuration applies cleanly without breaking multi-alias registration. A
 * refused credential is never echoed: only the variable's name appears.
 *
 * A configured redirect travels with its `callback_port`, so a browser redirected to a hosted address reaches the local
 * listener. The earlier wiring computed a port and then dropped it; `callback_port` now reaches the host whenever the
 * person set the pair, and never for the plugin's own loopback default, whose port is already in the redirect. An alias
 * that names a flat `callbackPort` on its own keeps it, through `aliasRedirectUri`, so no lower step overrides it.
 *
 * `choice` is the alias's already-resolved redirect, which `setup` reads once for every alias before registering.
 */
export function serverConfig(
  account: AccountProfile,
  options: Readonly<Record<string, unknown>> = {},
  aliases: readonly string[] = [account.alias],
  choice?: RedirectChoice,
): RemoteServer {
  const profile = account.profile ?? {}
  const alias = account.alias
  const clientId = text(profile["clientId"]) ?? text(options["clientId"]) ?? text(process.env["X_CLIENT_ID"])
  const resolved = choice ?? redirectChoiceFrom(profile as Readonly<Record<string, unknown>>, options, process.env, alias)
  const configured = resolved.redirect
  // A loopback port the alias named on its own is the fallback's port, so it reaches `aliasRedirectUri` rather than
  // being replaced by the plugin's default.
  const fallback =
    resolved.loopbackPort === undefined
      ? aliasRedirectUri(alias, profile, options, aliases)
      : redirectUriFor(alias, aliases, resolved.loopbackPort)
  const redirect = configured === undefined ? fallback : configured.redirectUri
  const secretEnv = text(profile["clientSecretEnv"]) ?? text(options["clientSecretEnv"])
  let secret: string | undefined
  if (secretEnv !== undefined) {
    secret = text(process.env[secretEnv])
    if (secret === undefined) throw new Error(`options.accounts.${alias}.clientSecretEnv names ${secretEnv}, and that environment variable is not set`)
  }
  return {
    type: "remote",
    url: X_ENDPOINT,
    oauth: {
      ...(clientId === undefined ? {} : { client_id: clientId }),
      redirect_uri: redirect,
      ...(configured !== undefined && forwardsCallbackPort(configured) ? { callback_port: configured.callbackPort } : {}),
      scope: X_SCOPES.join(" "),
      ...(secret === undefined ? {} : { client_secret: secret }),
    },
  }
}

/**
 * Every alias's redirect, read and checked before any server registers. A bad `oauth` value on any alias throws here, so
 * `setup` fails atomically instead of registering the aliases before it and skipping the ones after.
 */
export function planRedirects(
  accounts: readonly AccountProfile[],
  options: Readonly<Record<string, unknown>>,
): Map<string, RedirectChoice> {
  const choices = new Map<string, RedirectChoice>()
  for (const account of accounts) {
    choices.set(account.alias, redirectChoiceFrom(account.profile ?? {}, options, process.env, account.alias))
  }
  return choices
}

/** The server a person signs in to for one alias. */
export const serverFor = (alias: string) => accountName(PLUGIN, alias)

/** The accounts option, when it cannot be read, as the register's OPTIONS_INVALID message. */
export function optionsError(problems: readonly string[]): Error {
  return new Error(`OPTIONS_INVALID: ${problems.join("; ")}. Next step: fix the plugin's accounts option.`)
}

/** The most X reads one events_list call may make, the account lookup included. */
export function maxCallsOf(manifest: Manifest, options: Readonly<Record<string, unknown>>): number {
  const schema = manifest.options["properties"] as Record<string, Record<string, unknown>> | undefined
  const declared = schema?.["maxCalls"] ?? {}
  const fallback = typeof declared["default"] === "number" ? declared["default"] : 4
  const value = options["maxCalls"]
  if (value === undefined) return fallback
  const minimum = typeof declared["minimum"] === "number" ? declared["minimum"] : 2
  const maximum = typeof declared["maximum"] === "number" ? declared["maximum"] : 20
  if (typeof value !== "number" || !Number.isInteger(value) || value < minimum || value > maximum) {
    throw new Error(`OPTIONS_INVALID: options.maxCalls must be a whole number from ${minimum} to ${maximum}. Next step: set it to a value in that range, or remove it.`)
  }
  return value
}

function parseDailyLimitsPatch(value: unknown, path: string): Partial<DailyLimits> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error(`OPTIONS_INVALID: ${path} must be an object with optional mentions, bookmarks and timeline keys. Next step: fix or remove ${path}.`)
  }
  const input = value as Readonly<Record<string, unknown>>
  const patch: { mentions?: number; bookmarks?: number; timeline?: number } = {}
  for (const key of Object.keys(input)) {
    if (!(FEEDS as readonly string[]).includes(key)) {
      throw new Error(`OPTIONS_INVALID: ${path}.${key} is not a supported feed. Next step: use only mentions, bookmarks or timeline.`)
    }
    const entry = input[key]
    if (entry === undefined) continue
    if (typeof entry !== "number" || !Number.isSafeInteger(entry) || entry < 0) {
      throw new Error(`OPTIONS_INVALID: ${path}.${key} must be a finite non-negative whole number. Next step: set it to 0 or a positive integer, or remove it.`)
    }
    if (key === "mentions" || key === "bookmarks" || key === "timeline") patch[key] = entry === 0 ? 0 : entry
  }
  return patch
}

/**
 * Resolved per-UTC-day unique-post limits: top-level `options.dailyLimits` overrides defaults (`60`/`30`/`100`), and
 * each alias's `options.accounts.<alias>.dailyLimits` overrides the top-level values for that alias. Every configured
 * object is strictly validated before any MCP server registers.
 */
export function dailyLimitsOf(
  options: Readonly<Record<string, unknown>>,
  accounts: readonly AccountProfile[] = [],
): { readonly defaults: DailyLimits; readonly byAlias: ReadonlyMap<string, DailyLimits> } {
  const topRaw = options["dailyLimits"]
  const topPatch = topRaw === undefined ? {} : parseDailyLimitsPatch(topRaw, "options.dailyLimits")
  const defaults: DailyLimits = {
    mentions: topPatch.mentions ?? DEFAULT_DAILY_LIMITS.mentions,
    bookmarks: topPatch.bookmarks ?? DEFAULT_DAILY_LIMITS.bookmarks,
    timeline: topPatch.timeline ?? DEFAULT_DAILY_LIMITS.timeline,
  }
  const byAlias = new Map<string, DailyLimits>()
  for (const account of accounts) {
    const profileRaw = account.profile?.["dailyLimits"]
    if (profileRaw === undefined) continue
    const patch = parseDailyLimitsPatch(profileRaw, `options.accounts.${account.alias}.dailyLimits`)
    byAlias.set(account.alias, {
      mentions: patch.mentions ?? defaults.mentions,
      bookmarks: patch.bookmarks ?? defaults.bookmarks,
      timeline: patch.timeline ?? defaults.timeline,
    })
  }
  return { defaults, byAlias }
}

/** A failure a read reported for one alias. */
interface ObservedFailure {
  readonly state: "needs_sign_in" | "error"
  readonly reason: string
}

/**
 * What the plugin learned about each alias after `register` returned: the owner a probe answered, and the last failure
 * a read reported. It is not access state and status never invents an alias: an entry is only written for an alias the
 * plugin has, and a successful probe clears the failure.
 */
export interface Observations {
  setOwner(alias: string, owner: Owner): void
  setReady(alias: string): void
  setFailure(alias: string, state: "needs_sign_in" | "error", reason: string): void
  clear(alias: string): void
  ownerOf(alias: string): Owner | undefined
  failureOf(alias: string): ObservedFailure | undefined
}

/** A fresh observation store for one plugin instance, optionally backed by a durable owner cache. */
export function createObservations(options: { readonly ownerStore?: OwnerStore | undefined } = {}): Observations {
  const ownerStore = options.ownerStore
  const owners = new Map<string, Owner>(ownerStore?.getAll())
  const failures = new Map<string, ObservedFailure>()
  return {
    setOwner(alias, owner) {
      owners.set(alias, owner)
      ownerStore?.set(alias, owner)
    },
    setReady(alias) {
      failures.delete(alias)
    },
    setFailure(alias, state, reason) {
      failures.set(alias, { state, reason })
    },
    clear(alias) {
      owners.delete(alias)
      failures.delete(alias)
      ownerStore?.delete(alias)
    },
    ownerOf(alias) {
      return owners.get(alias)
    },
    failureOf(alias) {
      return failures.get(alias)
    },
  }
}

/** The signal one alias reports, from its last failure and the server state, or undefined when nothing is known. */
export function signalOf(server: AccountSignal | undefined, failure: ObservedFailure | undefined, owner: Owner | undefined): AccountSignal | undefined {
  const base = failure ?? server
  if (base === undefined) return undefined
  return {
    state: base.state,
    ...(owner === undefined ? {} : { owner }),
    ...(base.state === "ready" || base.reason === undefined ? {} : { reason: base.reason }),
  }
}

/** The account signal one MCP server state gives: `pending` is not ready, and `needs_auth` covers first or lapsed sign-in. */
export function serverSignal(state: ServerState | undefined): AccountSignal | undefined {
  if (state === undefined) return undefined
  if (state.status === "connected") return { state: "ready" }
  if (state.status === "pending") return { state: "error", reason: "the server is still connecting" }
  if (state.status === "needs_auth") return { state: "needs_sign_in", reason: state.error ?? `${state.name} needs a sign-in.` }
  if (state.status === "disabled") return { state: "error", reason: "the X MCP server is disabled" }
  return { state: "error", reason: state.error ?? "the X MCP server failed" }
}

/**
 * Revoke one alias's X OAuth token (when `clientId` is known) and mark only that alias's connection as needing
 * sign-in, leaving other aliases untouched.
 */
export async function revokeAliasConnection(
  ctx: Pick<Plugin.Context, "mcp" | "integration">,
  options: Readonly<Record<string, unknown>>,
  alias: string,
  signal: AbortSignal,
  send: typeof globalThis.fetch = globalThis.fetch,
  broker?: { readonly isBroker: (alias: string) => boolean; readonly cache: BrokerTokenCache },
): Promise<void> {
  signal.throwIfAborted()
  if (broker?.isBroker(alias) === true) {
    broker.cache.invalidate(alias)
    return
  }
  const serverName = serverFor(alias)
  const mcpListed = await ctx.mcp.list().catch(() => undefined)
  const server = mcpListed?.data.find((entry) => entry.name === serverName)
  const integrationID = text(server?.integrationID) ?? serverName
  const connection = await ctx.integration.connection.active(integrationID).catch(() => undefined)
  if (connection === undefined) return
  const resolved = await ctx.integration.connection.resolve(connection).catch(() => undefined)
  const accountsOpt = (options["accounts"] ?? {}) as Record<string, Record<string, unknown> | undefined>
  const clientId = text(accountsOpt[alias]?.["clientId"]) ?? text(options["clientId"]) ?? text(process.env["X_CLIENT_ID"])
  if (resolved?.type === "oauth" && resolved.access !== "" && clientId !== undefined) {
    const token = resolved.refresh !== "" ? resolved.refresh : resolved.access
    await send(X_REVOKE_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token, client_id: clientId }),
      signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
    }).catch(() => undefined)
  }
  await ctx.integration.connection
    .status({
      integrationID,
      connection,
      status: { status: "needs_auth", message: "X sign-in revoked for this alias. Sign in again." },
    })
    .catch(() => undefined)
}
