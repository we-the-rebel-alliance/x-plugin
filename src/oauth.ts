// The OAuth redirect one alias's sign-in carries: the nested `oauth` block, the flat options it replaces, and the
// `X_OAUTH_REDIRECT_URI` and `X_OAUTH_CALLBACK_PORT` environment pair.
//
// X has no dynamic client registration and publishes no client ID metadata document, so every sign-in needs the
// person's own X developer app and a redirect that app lists. The plugin therefore always forwards a `redirect_uri`;
// what this module adds is a hosted address and the local port a reverse proxy forwards to, plus a `callback_port` the
// earlier wiring dropped on the floor.
//
// Precedence, for one alias, and what each step owns:
//   1. `accounts.<alias>.oauth`            the whole pair, replacing the alias's flat values;
//   2. `accounts.<alias>.redirectUri`      the address, with `accounts.<alias>.callbackPort` as its forwarded port;
//   3. `accounts.<alias>.callbackPort`     a loopback port on its own, which no lower step may override;
//   4. top-level `oauth`                   the whole pair, for every alias that sets nothing of its own;
//   5. top-level flat `redirectUri` and `callbackPort`, the plugin's original per-alias loopback settings;
//   6. `X_OAUTH_REDIRECT_URI` with `X_OAUTH_CALLBACK_PORT`, set together;
//   7. the plugin's own per-alias loopback default, which offsets its port per alias index.
//
// The flat top-level step is resolved by `aliasRedirectUri` in `accounts.ts`, because that is what offsets a loopback
// redirect's port per alias so two aliases never collide. It still comes before the environment pair here, so a
// top-level address the person wrote outranks a variable their shell happens to carry.

/** Hosts that may be reached over plain http, because they are this machine. */
const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(["localhost", "127.0.0.1", "[::1]"])

/** The environment variables a host sets instead of writing `oauth.redirectUri` and `oauth.callbackPort` in a file. */
export const OAUTH_REDIRECT_ENV = "X_OAUTH_REDIRECT_URI"
export const OAUTH_PORT_ENV = "X_OAUTH_CALLBACK_PORT"

/** The keys a nested `oauth` block may carry. */
const OAUTH_KEYS: readonly string[] = ["redirectUri", "callbackPort"]

/** One sign-in's redirect settings, as the host takes them. A `callbackPort` of 0 means the person set half a pair. */
interface OAuthRedirect {
  readonly redirectUri: string
  readonly callbackPort: number
}

/** Why a redirect URI is unusable, or undefined when it is fine. Never echoes the value. */
export function redirectProblem(value: string): string | undefined {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return "must be an absolute URL"
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return "must use https: or http:"
  if (url.protocol === "http:" && !LOOPBACK_HOSTS.has(url.hostname)) return "must use https: unless it points at localhost, 127.0.0.1 or [::1]"
  if (url.username !== "" || url.password !== "") return "must not carry a user name or password"
  if (value.includes("?") || value.includes("#")) return "must not carry a query or a fragment"
  return undefined
}

const text = (value: unknown): string | undefined => (typeof value === "string" && value.trim() !== "" ? value.trim() : undefined)

const portOf = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 65535 ? value : undefined

/** A refusal in the contract's form; setup throws it, so a bad option registers no server. */
function invalid(where: string, message: string, next: string): Error {
  return new Error(`OPTIONS_INVALID: ${where} ${message}. Next step: ${next}`)
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value)

/**
 * A nested `oauth` block as a checked pair, or undefined when neither value is set. Both values travel together: a
 * `redirectUri` without the local port, or a port without the address a proxy forwards, is half a redirect.
 *
 * A `redirectUri` that is present but not a usable string fails here rather than falling through to a lower-precedence
 * setting, so a wrong value never silently changes where the browser is sent.
 */
function redirectOf(block: unknown, where: string): OAuthRedirect | undefined {
  if (block === undefined) return undefined
  if (!isRecord(block)) {
    throw invalid(where, "must be an object with redirectUri and callbackPort", `Set ${where} to { "redirectUri": "https://host/callback", "callbackPort": 8765 }, or remove it.`)
  }
  const unknown = Object.keys(block).find((key) => !OAUTH_KEYS.includes(key))
  if (unknown !== undefined) {
    throw invalid(`${where}.${unknown}`, "is not an oauth redirect option", `Remove it: ${where} accepts redirectUri and callbackPort.`)
  }
  const rawUri = block["redirectUri"]
  const rawPort = block["callbackPort"]
  if (rawUri === undefined && rawPort === undefined) return undefined
  const next = `Set both redirectUri and callbackPort in ${where}, or neither.`
  if (rawUri !== undefined && typeof rawUri !== "string") {
    throw invalid(`${where}.redirectUri`, "must be an absolute URL string", next)
  }
  if (typeof rawUri === "string" && rawUri.trim() === "") {
    throw invalid(`${where}.redirectUri`, "is empty, so it names no address", next)
  }
  if (typeof rawUri !== "string") {
    throw invalid(where, "sets callbackPort without redirectUri", next)
  }
  const uri = rawUri.trim()
  const problem = redirectProblem(uri)
  if (problem !== undefined) throw invalid(`${where}.redirectUri`, problem, next)
  const port = portOf(rawPort)
  if (port === undefined) throw invalid(`${where}.callbackPort`, "must be a whole number from 1 to 65535, set beside redirectUri", next)
  return { redirectUri: uri, callbackPort: port }
}

/**
 * A flat `redirectUri` as the alias wrote it, with the alias's flat `callbackPort` as its forwarded port when the two
 * are set together. A redirect alone keeps the earlier meaning of naming the address with no port to forward, which is
 * `callbackPort: 0` here; a port alone is returned separately, because it names a loopback port and nothing else.
 */
function flatOf(uriValue: unknown, portValue: unknown, where: string): { readonly redirect?: OAuthRedirect; readonly loopbackPort?: number } {
  const uri = text(uriValue)
  if (uriValue !== undefined && uri === undefined) {
    throw invalid(`${where}.redirectUri`, "must be a non-empty string", `Set ${where}.redirectUri to an absolute https URL, or remove it.`)
  }
  if (portValue !== undefined && portOf(portValue) === undefined) {
    throw invalid(`${where}.callbackPort`, "must be a whole number from 1 to 65535", `Set ${where}.callbackPort to a port, or remove it.`)
  }
  const port = portOf(portValue)
  if (uri === undefined) return port === undefined ? {} : { loopbackPort: port }
  const problem = redirectProblem(uri)
  if (problem !== undefined) throw invalid(`${where}.redirectUri`, problem, `Set ${where}.redirectUri to an absolute https URL, or an http URL on localhost, 127.0.0.1 or [::1].`)
  return { redirect: { redirectUri: uri, callbackPort: port ?? 0 } }
}

/** The pair the environment names, or undefined when neither variable is set. */
function redirectFromEnv(env: Readonly<Record<string, string | undefined>>): OAuthRedirect | undefined {
  const uri = env[OAUTH_REDIRECT_ENV]?.trim() ?? ""
  const portText = env[OAUTH_PORT_ENV]?.trim() ?? ""
  if (uri === "" && portText === "") return undefined
  const next = `Set both ${OAUTH_REDIRECT_ENV} and ${OAUTH_PORT_ENV}, or unset both.`
  if (uri === "") throw invalid("options", `reads ${OAUTH_PORT_ENV} without ${OAUTH_REDIRECT_ENV}`, next)
  if (portText === "") throw invalid("options", `reads ${OAUTH_REDIRECT_ENV} without ${OAUTH_PORT_ENV}`, next)
  const problem = redirectProblem(uri)
  if (problem !== undefined) throw invalid(`the ${OAUTH_REDIRECT_ENV} value`, problem, next)
  const port = portOf(/^\d{1,5}$/u.test(portText) ? Number(portText) : undefined)
  if (port === undefined) throw invalid(`the ${OAUTH_PORT_ENV} value`, "must be a whole number from 1 to 65535", next)
  return { redirectUri: uri, callbackPort: port }
}

/** One alias's profile, when it holds an object. */
function profileOf(profile: Readonly<Record<string, unknown>> | undefined): Readonly<Record<string, unknown>> {
  return profile ?? {}
}

/** What one alias's resolution found: a redirect to forward, a loopback port the alias named, or neither. */
export interface RedirectChoice {
  readonly redirect?: OAuthRedirect
  /** A flat `accounts.<alias>.callbackPort` on its own: the alias's loopback port, which no lower step may override. */
  readonly loopbackPort?: number
}

/**
 * The redirect one alias's sign-in carries, in the documented precedence. `redirect` undefined with `loopbackPort`
 * undefined leaves the plugin's own per-alias loopback default in charge.
 */
export function redirectChoiceFrom(
  profile: Readonly<Record<string, unknown>> | undefined,
  options: Readonly<Record<string, unknown>> = {},
  env: Readonly<Record<string, string | undefined>> = process.env,
  alias = "default",
): RedirectChoice {
  const own = profileOf(profile)
  const fromNested = redirectOf(own["oauth"], `accounts.${alias}.oauth`)
  if (fromNested !== undefined) return { redirect: fromNested }
  const fromFlat = flatOf(own["redirectUri"], own["callbackPort"], `accounts.${alias}`)
  if (fromFlat.redirect !== undefined) return { redirect: fromFlat.redirect }
  // An alias's own flat port names its loopback port and outranks every lower step, so nothing below may replace it.
  if (fromFlat.loopbackPort !== undefined) return { loopbackPort: fromFlat.loopbackPort }
  const fromTopNested = redirectOf(options["oauth"], "oauth")
  if (fromTopNested !== undefined) return { redirect: fromTopNested }
  // Top-level flat settings outrank the environment pair. A pair the person wrote out is forwarded whole, with its
  // `callback_port`; a `redirectUri` or a `callbackPort` on its own is left to `aliasRedirectUri`, which offsets a
  // loopback redirect's port per alias, so returning here stops the environment from filling in what it does not own.
  const topFlat = flatOf(options["redirectUri"], options["callbackPort"], "options")
  if (topFlat.redirect !== undefined) {
    if (topFlat.redirect.callbackPort > 0) return { redirect: topFlat.redirect }
    return {}
  }
  if (topFlat.loopbackPort !== undefined) return {}
  const fromEnv = redirectFromEnv(env)
  if (fromEnv !== undefined) return { redirect: fromEnv }
  return {}
}

/** The redirect one alias's sign-in carries, or undefined when nothing above the plugin's loopback default is set. */
export function oauthRedirectFrom(
  profile: Readonly<Record<string, unknown>> | undefined,
  options: Readonly<Record<string, unknown>> = {},
  env: Readonly<Record<string, string | undefined>> = process.env,
  alias = "default",
): OAuthRedirect | undefined {
  return redirectChoiceFrom(profile, options, env, alias).redirect
}

/** Whether a resolved redirect carries a `callback_port` worth forwarding: a port of 0 means the person set half a pair. */
export function forwardsCallbackPort(redirect: OAuthRedirect): boolean {
  return redirect.callbackPort > 0
}
