// The OAuth redirect one alias's sign-in carries: the nested `oauth` block, the flat options it replaces, and the
// `X_OAUTH_REDIRECT_URI` and `X_OAUTH_CALLBACK_PORT` environment pair.
//
// X has no dynamic client registration and publishes no client ID metadata document, so every sign-in needs the
// person's own X developer app and a redirect that app lists. The plugin therefore always forwards a `redirect_uri`;
// what this module adds is a hosted address and the local port a reverse proxy forwards to, plus a `callback_port` the
// earlier wiring dropped on the floor.
//
// Precedence, for one alias: `accounts.<alias>.oauth`, then `accounts.<alias>.redirectUri` and `callbackPort`, then
// top-level `oauth`, then the flat top-level `redirectUri` and `callbackPort`, then the environment pair, then the
// plugin's own loopback default.

/** Hosts that may be reached over plain http, because they are this machine. */
const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(["localhost", "127.0.0.1", "[::1]"])

/** The environment variables a host sets instead of writing `oauth.redirectUri` and `oauth.callbackPort` in a file. */
export const OAUTH_REDIRECT_ENV = "X_OAUTH_REDIRECT_URI"
export const OAUTH_PORT_ENV = "X_OAUTH_CALLBACK_PORT"

/** The keys a nested `oauth` block may carry. */
const OAUTH_KEYS: readonly string[] = ["redirectUri", "callbackPort"]

/** One sign-in's redirect settings, as the host takes them. */
export interface OAuthRedirect {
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
  if (url.search !== "" || url.hash !== "") return "must not carry a query or a fragment"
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
 * A nested `oauth` block as a checked pair, or undefined when it sets neither value. Both values travel together: a
 * `redirectUri` without the local port, or a port without the address a proxy forwards, is half a redirect.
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
  const uri = text(block["redirectUri"])
  const port = portOf(block["callbackPort"])
  if (uri === undefined && block["callbackPort"] === undefined) return undefined
  const next = `Set both redirectUri and callbackPort in ${where}, or neither.`
  if (uri === undefined) throw invalid(where, "sets callbackPort without redirectUri", next)
  const problem = redirectProblem(uri)
  if (problem !== undefined) throw invalid(`${where}.redirectUri`, problem, next)
  if (port === undefined) throw invalid(`${where}.callbackPort`, "must be a whole number from 1 to 65535, set beside redirectUri", next)
  return { redirectUri: uri, callbackPort: port }
}

/**
 * A flat `redirectUri` and `callbackPort` pair, which the earlier options already accepted and which keeps working
 * unchanged: `redirectUri` alone names the address, `callbackPort` alone names a loopback port, and only the pair sets a
 * `callback_port` to forward. A value of the wrong type is refused rather than ignored.
 */
function flatRedirectOf(uriValue: unknown, portValue: unknown, where: string): OAuthRedirect | undefined {
  const uri = text(uriValue)
  const port = portOf(portValue)
  if (uriValue !== undefined && uri === undefined) throw invalid(`${where}.redirectUri`, "must be a non-empty string", `Set ${where}.redirectUri to an absolute https URL, or remove it.`)
  if (portValue !== undefined && port === undefined) throw invalid(`${where}.callbackPort`, "must be a whole number from 1 to 65535", `Set ${where}.callbackPort to a port, or remove it.`)
  if (uri === undefined && port === undefined) return undefined
  if (uri !== undefined) {
    const problem = redirectProblem(uri)
    if (problem !== undefined) throw invalid(`${where}.redirectUri`, problem, `Set ${where}.redirectUri to an absolute https URL, or an http URL on localhost, 127.0.0.1 or [::1].`)
  }
  // A port with no address is not resolved here: the caller's own loopback default offsets it per alias, so two
  // aliases never share one port. A redirect with no port keeps the earlier meaning of naming the address alone.
  if (uri === undefined) return undefined
  return port === undefined ? { redirectUri: uri, callbackPort: 0 } : { redirectUri: uri, callbackPort: port }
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

/**
 * The redirect one alias's sign-in carries, in the documented precedence. Undefined when nothing is set, which is what
 * leaves the plugin's own loopback default in charge.
 */
export function oauthRedirectFrom(
  profile: Readonly<Record<string, unknown>> | undefined,
  options: Readonly<Record<string, unknown>> = {},
  env: Readonly<Record<string, string | undefined>> = process.env,
): OAuthRedirect | undefined {
  const own = profileOf(profile)
  const fromNested = redirectOf(own["oauth"], "accounts.<alias>.oauth")
  if (fromNested !== undefined) return fromNested
  const fromFlat = flatRedirectOf(own["redirectUri"], own["callbackPort"], "accounts.<alias>")
  if (fromFlat !== undefined) return fromFlat
  const fromTopNested = redirectOf(options["oauth"], "oauth")
  if (fromTopNested !== undefined) return fromTopNested
  const fromTopFlat = flatRedirectOf(options["redirectUri"], options["callbackPort"], "options")
  if (fromTopFlat !== undefined) return fromTopFlat
  return redirectFromEnv(env)
}

/** Whether a resolved redirect carries a `callback_port` worth forwarding: a port of 0 means the person set half a pair. */
export function forwardsCallbackPort(redirect: OAuthRedirect): boolean {
  return redirect.callbackPort > 0
}
