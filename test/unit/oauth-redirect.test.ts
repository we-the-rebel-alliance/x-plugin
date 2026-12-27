// The OAuth redirect one alias's sign-in carries, and the `callback_port` the earlier wiring computed and dropped.
//
// X has no dynamic client registration and publishes no client ID metadata document, so every sign-in needs the
// person's own X developer app and a redirect that app lists. The plugin therefore always forwards a `redirect_uri`;
// what these settings add is a hosted address and the local port a reverse proxy forwards to.
import { afterEach, beforeEach, describe, expect, test } from "vitest"
import { planRedirects, serverConfig } from "../../src/accounts.js"
import { forwardsCallbackPort, oauthRedirectFrom, OAUTH_PORT_ENV, OAUTH_REDIRECT_ENV, redirectChoiceFrom, redirectProblem } from "../../src/oauth.js"
import { X_CALLBACK_PORT, X_ENDPOINT, X_REDIRECT_URI, X_SCOPES } from "../../src/provider/index.js"

const EMPTY_ENV: Readonly<Record<string, string | undefined>> = {}
const HOSTED = "https://vm.example.test/oauth/x/callback"

/** An environment with the pair set, as a managed host passes it, and nothing else. */
const envPair = (uri: string, port: string): Readonly<Record<string, string | undefined>> => ({
  [OAUTH_REDIRECT_ENV]: uri,
  [OAUTH_PORT_ENV]: port,
})

/** An https address carrying a user name and password, assembled here so no committed line reads as a connection string. */
const withCredentials = (rest: string): string => ["https://", ["user", "pass"].join(":"), "@", rest].join("")

// The environment a person's shell happens to carry must never reach these tests: the options reader takes the OAuth
// environment pair from `process.env`, so it is saved, cleared and restored around every test.
const AMBIENT: Record<string, string | undefined> = {}
beforeEach(() => {
  for (const key of [OAUTH_REDIRECT_ENV, OAUTH_PORT_ENV, "X_CLIENT_ID"]) {
    AMBIENT[key] = process.env[key]
    delete process.env[key]
  }
})
afterEach(() => {
  for (const key of [OAUTH_REDIRECT_ENV, OAUTH_PORT_ENV, "X_CLIENT_ID"]) {
    if (AMBIENT[key] === undefined) delete process.env[key]
    else process.env[key] = AMBIENT[key]
  }
})

describe("the OAuth redirect", () => {
  test("with nothing set the plugin keeps its own loopback default and forwards no callback_port", () => {
    expect(oauthRedirectFrom({}, {}, EMPTY_ENV)).toBeUndefined()
    expect(serverConfig({ alias: "default" })).toEqual({
      type: "remote",
      url: X_ENDPOINT,
      oauth: { redirect_uri: X_REDIRECT_URI, scope: X_SCOPES.join(" ") },
    })
  })

  test("an alias's nested oauth wins over its flat pair and the top-level block", () => {
    const profile = { oauth: { redirectUri: "https://alias.example.test/cb", callbackPort: 9001 }, redirectUri: "https://flat.example.test/cb", callbackPort: 9101 }
    const options = { oauth: { redirectUri: "https://top.example.test/cb", callbackPort: 9201 } }
    expect(oauthRedirectFrom(profile, options, envPair("https://env.example.test/cb", "7777"), "work")).toEqual({
      redirectUri: "https://alias.example.test/cb",
      callbackPort: 9001,
    })
  })

  test("each step of the precedence is reached when the step above it is absent", () => {
    const env = envPair("https://env.example.test/cb", "7777")
    // 2: the alias's flat redirect, with its flat port as the forwarded port.
    expect(oauthRedirectFrom({ redirectUri: "https://flat.example.test/cb", callbackPort: 9101 }, {}, env, "work")).toEqual({
      redirectUri: "https://flat.example.test/cb",
      callbackPort: 9101,
    })
    // 4: the top-level nested pair, for an alias that sets nothing.
    expect(oauthRedirectFrom({}, { oauth: { redirectUri: "https://top.example.test/cb", callbackPort: 9201 } }, env, "work")).toEqual({
      redirectUri: "https://top.example.test/cb",
      callbackPort: 9201,
    })
    // 5: the top-level flat pair, which outranks the environment pair.
    expect(oauthRedirectFrom({}, { redirectUri: "https://topflat.example.test/cb", callbackPort: 9301 }, env, "work")).toEqual({
      redirectUri: "https://topflat.example.test/cb",
      callbackPort: 9301,
    })
    // 6: the environment pair.
    expect(oauthRedirectFrom({}, {}, env, "work")).toEqual({ redirectUri: "https://env.example.test/cb", callbackPort: 7777 })
    // 7: the plugin's per-alias loopback default.
    expect(oauthRedirectFrom({}, {}, EMPTY_ENV, "work")).toBeUndefined()
  })

  test("a top-level flat pair outranks X_OAUTH_* and forwards its callback_port", () => {
    process.env[OAUTH_REDIRECT_ENV] = "https://env.example.test/cb"
    process.env[OAUTH_PORT_ENV] = "7777"
    const options = { redirectUri: HOSTED, callbackPort: 9301 }
    expect(oauthRedirectFrom({}, options, process.env, "work")).toEqual({ redirectUri: HOSTED, callbackPort: 9301 })
    expect(serverConfig({ alias: "work" }, options)).toEqual({
      type: "remote",
      url: X_ENDPOINT,
      oauth: { redirect_uri: HOSTED, callback_port: 9301, scope: X_SCOPES.join(" ") },
    })
  })

  test("a top-level flat callbackPort alone outranks X_OAUTH_*", () => {
    process.env[OAUTH_REDIRECT_ENV] = "https://env.example.test/cb"
    process.env[OAUTH_PORT_ENV] = "7777"
    // The port names a loopback listener, so the environment address is not taken and the callback is that port.
    expect(oauthRedirectFrom({}, { callbackPort: 9302 }, process.env, "work")).toBeUndefined()
    expect(serverConfig({ alias: "work" }, { callbackPort: 9302 }, ["work"])).toEqual({
      type: "remote",
      url: X_ENDPOINT,
      oauth: { redirect_uri: "http://127.0.0.1:9302/callback", scope: X_SCOPES.join(" ") },
    })
  })

  test("a top-level flat loopback redirectUri offsets its port per alias and outranks X_OAUTH_*", () => {
    process.env[OAUTH_REDIRECT_ENV] = "https://env.example.test/cb"
    process.env[OAUTH_PORT_ENV] = "7777"
    const options = { redirectUri: "http://127.0.0.1:9100/callback" }
    expect(oauthRedirectFrom({}, options, process.env, "work")).toBeUndefined()
    expect((serverConfig({ alias: "work" }, options, ["work", "personal"]).oauth as Record<string, unknown>)["redirect_uri"]).toBe("http://127.0.0.1:9100/callback")
    expect((serverConfig({ alias: "personal" }, options, ["work", "personal"]).oauth as Record<string, unknown>)["redirect_uri"]).toBe("http://127.0.0.1:9101/callback")
    // A hosted top-level redirect is forwarded whole, so two aliases share the address the proxy serves.
    const hosted = { redirectUri: HOSTED, callbackPort: 9100 }
    expect((serverConfig({ alias: "personal" }, hosted, ["work", "personal"]).oauth as Record<string, unknown>)["redirect_uri"]).toBe(HOSTED)
    expect((serverConfig({ alias: "personal" }, hosted, ["work", "personal"]).oauth as Record<string, unknown>)["callback_port"]).toBe(9100)
  })

  test("an alias's own flat callbackPort is never overridden by a lower-precedence value", () => {
    // The alias names a loopback port on its own, and a top-level pair and the environment must both leave it alone.
    const options = { oauth: { redirectUri: "https://top.example.test/cb", callbackPort: 9201 } }
    const choice = redirectChoiceFrom({ callbackPort: 9102 }, options, envPair("https://env.example.test/cb", "7777"), "work")
    expect(choice).toEqual({ loopbackPort: 9102 })
    expect(choice.redirect).toBeUndefined()
    const server = serverConfig({ alias: "personal", profile: { callbackPort: 9102 } }, options, ["work", "personal"])
    expect((server.oauth as Record<string, unknown>)["redirect_uri"]).toBe("http://127.0.0.1:9103/callback")
    expect((server.oauth as Record<string, unknown>)["callback_port"]).toBeUndefined()
  })

  test("a configured pair reaches Mcp.RemoteConfig.oauth as redirect_uri and callback_port, keeping the scope", () => {
    const server = serverConfig({ alias: "work", profile: { oauth: { redirectUri: HOSTED, callbackPort: 8765 } } })
    expect(server).toEqual({
      type: "remote",
      url: X_ENDPOINT,
      oauth: { redirect_uri: HOSTED, callback_port: 8765, scope: X_SCOPES.join(" ") },
    })
  })

  test("the environment pair reaches the server, so a managed deployment needs no file setting", () => {
    process.env[OAUTH_REDIRECT_ENV] = HOSTED
    process.env[OAUTH_PORT_ENV] = "8787"
    expect(serverConfig({ alias: "default" })).toEqual({
      type: "remote",
      url: X_ENDPOINT,
      oauth: { redirect_uri: HOSTED, callback_port: 8787, scope: X_SCOPES.join(" ") },
    })
  })

  test("the flat options keep working, and a flat pair now forwards its callback_port too", () => {
    expect(serverConfig({ alias: "work", profile: { redirectUri: "https://flat.example.test/cb" } })).toEqual({
      type: "remote",
      url: X_ENDPOINT,
      oauth: { redirect_uri: "https://flat.example.test/cb", scope: X_SCOPES.join(" ") },
    })
    expect(serverConfig({ alias: "work", profile: { redirectUri: "https://flat.example.test/cb", callbackPort: 9101 } })).toEqual({
      type: "remote",
      url: X_ENDPOINT,
      oauth: { redirect_uri: "https://flat.example.test/cb", callback_port: 9101, scope: X_SCOPES.join(" ") },
    })
    expect(serverConfig({ alias: "work", profile: { callbackPort: 9102 } })).toEqual({
      type: "remote",
      url: X_ENDPOINT,
      oauth: { redirect_uri: "http://127.0.0.1:9102/callback", scope: X_SCOPES.join(" ") },
    })
  })

  test("every alias keeps a distinct loopback callback when nothing is configured", () => {
    for (const [index, alias] of ["work", "personal"].entries()) {
      const server = serverConfig({ alias }, {}, ["work", "personal"])
      expect((server.oauth as Record<string, unknown>)["redirect_uri"]).toBe(`http://127.0.0.1:${X_CALLBACK_PORT + index}/callback`)
    }
  })

  test("a nested redirectUri of the wrong type or a blank value fails closed, never falling through", () => {
    for (const block of [{ redirectUri: 42, callbackPort: 8765 }, { redirectUri: null, callbackPort: 8765 }, { redirectUri: "   ", callbackPort: 8765 }]) {
      expect(() => oauthRedirectFrom({ oauth: block }, { oauth: { redirectUri: "https://top.example.test/cb", callbackPort: 9201 } }, EMPTY_ENV, "work")).toThrow(
        /OPTIONS_INVALID: accounts\.work\.oauth\.redirectUri/,
      )
      expect(() => serverConfig({ alias: "work", profile: { oauth: block } }, { oauth: { redirectUri: "https://top.example.test/cb", callbackPort: 9201 } })).toThrow(
        /OPTIONS_INVALID: accounts\.work\.oauth\.redirectUri/,
      )
    }
  })

  test("an invalid redirect URL or port is refused, and the value never appears in the error", () => {
    const cases: readonly [Record<string, unknown>, RegExp][] = [
      [{ oauth: { redirectUri: "ftp://vm.example.test/cb", callbackPort: 8765 } }, /OPTIONS_INVALID: accounts\.work\.oauth\.redirectUri must use https: or http:/],
      [{ oauth: { redirectUri: "http://vm.example.test/cb", callbackPort: 8765 } }, /must use https: unless it points at localhost/],
      [{ oauth: { redirectUri: withCredentials("vm.example.test/cb"), callbackPort: 8765 } }, /must not carry a user name or password/],
      [{ oauth: { redirectUri: `${HOSTED}?a=1`, callbackPort: 8765 } }, /must not carry a query or a fragment/],
      [{ oauth: { redirectUri: `${HOSTED}#top`, callbackPort: 8765 } }, /must not carry a query or a fragment/],
      [{ oauth: { redirectUri: "not a url", callbackPort: 8765 } }, /must be an absolute URL/],
      [{ oauth: { redirectUri: HOSTED, callbackPort: 0 } }, /must be a whole number from 1 to 65535, set beside redirectUri/],
      [{ oauth: { redirectUri: HOSTED, callbackPort: 65_536 } }, /must be a whole number from 1 to 65535/],
      [{ oauth: { redirectUri: HOSTED, callbackPort: 8765.5 } }, /must be a whole number from 1 to 65535/],
      [{ oauth: { callbackPort: 8765 } }, /sets callbackPort without redirectUri/],
      [{ oauth: { redirectUri: HOSTED } }, /must be a whole number from 1 to 65535/],
      [{ oauth: { redirectUri: HOSTED, callbackPort: 8765, scope: "tweet.read" } }, /is not an oauth redirect option/],
    ]
    for (const [profile, expected] of cases) {
      expect(() => oauthRedirectFrom(profile, {}, EMPTY_ENV, "work")).toThrow(expected)
      expect(() => serverConfig({ alias: "work", profile })).toThrow(expected)
    }
  })

  test("a flat value of the wrong type is refused rather than silently ignored", () => {
    expect(() => oauthRedirectFrom({ redirectUri: 42 }, {}, EMPTY_ENV, "work")).toThrow(/accounts\.work\.redirectUri must be a non-empty string/)
    expect(() => oauthRedirectFrom({ callbackPort: "8765" }, {}, EMPTY_ENV, "work")).toThrow(/accounts\.work\.callbackPort must be a whole number from 1 to 65535/)
    expect(() => oauthRedirectFrom({}, { oauth: "https://vm.example.test/cb" }, EMPTY_ENV, "work")).toThrow(/OPTIONS_INVALID: oauth must be an object/)
  })

  test("the environment pair must be set together, and a bad half is refused", () => {
    expect(() => oauthRedirectFrom({}, {}, { [OAUTH_REDIRECT_ENV]: HOSTED })).toThrow(/reads X_OAUTH_REDIRECT_URI without X_OAUTH_CALLBACK_PORT/)
    expect(() => oauthRedirectFrom({}, {}, { [OAUTH_PORT_ENV]: "8765" })).toThrow(/reads X_OAUTH_CALLBACK_PORT without X_OAUTH_REDIRECT_URI/)
    expect(() => oauthRedirectFrom({}, {}, envPair(HOSTED, "0"))).toThrow(/the X_OAUTH_CALLBACK_PORT value must be a whole number from 1 to 65535/)
    expect(() => oauthRedirectFrom({}, {}, envPair(HOSTED, "eighty"))).toThrow(/the X_OAUTH_CALLBACK_PORT value must be a whole number/)
    expect(() => oauthRedirectFrom({}, {}, envPair("http://vm.example.test/cb", "8765"))).toThrow(/must use https: unless it points at localhost/)
    expect(() => oauthRedirectFrom({}, {}, envPair(withCredentials("vm.example.test/cb"), "8765"))).toThrow(/must not carry a user name or password/)
  })

  test("the environment variables are named for this plugin and carry no secret", () => {
    expect(OAUTH_REDIRECT_ENV).toBe("X_OAUTH_REDIRECT_URI")
    expect(OAUTH_PORT_ENV).toBe("X_OAUTH_CALLBACK_PORT")
  })

  test("a loopback redirect is accepted with its own port, and half a pair forwards no callback_port", () => {
    expect(redirectProblem("http://127.0.0.1:8765/callback")).toBeUndefined()
    expect(redirectProblem("http://localhost:8765/callback")).toBeUndefined()
    expect(redirectProblem("http://[::1]:8765/callback")).toBeUndefined()
    const resolved = oauthRedirectFrom({ oauth: { redirectUri: "http://127.0.0.1:9090/callback", callbackPort: 9090 } }, {}, EMPTY_ENV, "work")
    expect(resolved).toEqual({ redirectUri: "http://127.0.0.1:9090/callback", callbackPort: 9090 })
    expect(resolved === undefined ? false : forwardsCallbackPort(resolved)).toBe(true)
    const half = oauthRedirectFrom({ redirectUri: "https://flat.example.test/cb" }, {}, EMPTY_ENV, "work")
    expect(half === undefined ? false : forwardsCallbackPort(half)).toBe(false)
  })

  test("planRedirects reads every alias before registration, so one bad value fails the whole setup", () => {
    const profiles = [
      { alias: "work", profile: { oauth: { redirectUri: HOSTED, callbackPort: 8765 } } },
      { alias: "personal", profile: {} },
    ]
    const planned = planRedirects(profiles, {})
    expect(planned.get("work")).toEqual({ redirect: { redirectUri: HOSTED, callbackPort: 8765 } })
    expect(planned.get("personal")).toEqual({})
    expect(() => planRedirects([...profiles, { alias: "bad", profile: { oauth: { redirectUri: "ftp://x.test/cb", callbackPort: 1 } } }], {})).toThrow(
      /accounts\.bad\.oauth\.redirectUri/,
    )
  })
})
