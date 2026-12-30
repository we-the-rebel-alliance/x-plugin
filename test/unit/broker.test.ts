import { describe, expect, test } from "vitest"
import { accountsOf } from "@we-the-rebel-alliance/plugin-contract/accounts"
import {
  CONNECTOR_TOKEN_URL_ENV,
  DEFAULT_CONNECTOR_TOKEN_SYMBOL,
  DEFAULT_RESOURCE_TOKEN_SYMBOL,
} from "@we-the-rebel-alliance/plugin-contract/credentials"
import type { MethodCall } from "@we-the-rebel-alliance/plugin-contract/register"
import { createObservations, effectiveAuthMode, revokeAliasConnection } from "../../src/accounts.js"
import { createHandlers } from "../../src/handlers/index.js"
import { manifest } from "../../src/manifest.js"
import {
  callBrokerMcpTool,
  createBrokerTokenCache,
  createBrokerToolCaller,
  hasHostConnectorToken,
  usesHttpConnectorEndpoint,
  validateConnectorTokenEndpoint,
  X_NOT_CONFIGURED_NEXT,
  X_NOT_CONFIGURED_REASON,
} from "../../src/provider/broker.js"
import { createProvider, X_ENDPOINT, X_SCOPES } from "../../src/provider/index.js"
import { SYNTHETIC_COST_AUTHORITY } from "../support/paid.js"

const fakeTok = (...parts: string[]) => parts.join("-")

function baseCall(account: string, sessionID = "ses_broker_1"): MethodCall {
  return {
    sessionID,
    agent: "build",
    messageID: "msg_broker_1",
    id: "call_broker_1",
    signal: new AbortController().signal,
    progress: async () => undefined,
    account,
    bus: {} as MethodCall["bus"],
    unguardedAgents: async () => ({ ok: true, agents: [] }),
    door: "rpc",
    traceparent: "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01",
  }
}

async function withSymbol<T>(symbolName: string, bridge: unknown, run: () => Promise<T>): Promise<T> {
  const sym = Symbol.for(symbolName)
  const target = globalThis as unknown as Record<symbol, unknown>
  const had = sym in target
  const prev = target[sym]
  if (bridge === undefined) {
    delete target[sym]
  } else {
    target[sym] = bridge
  }
  try {
    return await run()
  } finally {
    if (had) target[sym] = prev
    else delete target[sym]
  }
}

describe("effectiveAuthMode, host detection, and endpoint validation", () => {
  test("selects broker only when managed host exists and no BYO OAuth config is set", async () => {
    await withSymbol(DEFAULT_CONNECTOR_TOKEN_SYMBOL, undefined, async () => {
      await withSymbol(DEFAULT_RESOURCE_TOKEN_SYMBOL, undefined, async () => {
        const emptyEnv = {}
        expect(hasHostConnectorToken(emptyEnv)).toBe(false)
        expect(effectiveAuthMode({ alias: "default" }, {}, emptyEnv)).toBe("oauth")
        expect(effectiveAuthMode({ alias: "default", profile: { mode: "broker" } }, {}, emptyEnv)).toBe("broker")
        expect(effectiveAuthMode({ alias: "default" }, { connectorTokenEndpoint: "https://broker.example.test/tokens" }, emptyEnv)).toBe("broker")

        const brokerEnv = { [CONNECTOR_TOKEN_URL_ENV]: "http://127.0.0.1:9999/tokens" }
        expect(hasHostConnectorToken(brokerEnv)).toBe(true)
        expect(usesHttpConnectorEndpoint(undefined, brokerEnv)).toBe(true)
        expect(usesHttpConnectorEndpoint(undefined, emptyEnv)).toBe(false)
        expect(usesHttpConnectorEndpoint("https://broker.example.test/tokens", emptyEnv)).toBe(true)
        expect(effectiveAuthMode({ alias: "default" }, {}, brokerEnv)).toBe("broker")
        expect(effectiveAuthMode({ alias: "default", profile: { dailyLimits: { mentions: 10 } } }, {}, brokerEnv)).toBe("broker")
        expect(effectiveAuthMode({ alias: "default", profile: { clientId: "byo-client" } }, {}, brokerEnv)).toBe("oauth")
        expect(effectiveAuthMode({ alias: "default", profile: { callbackPort: 9123 } }, {}, brokerEnv)).toBe("oauth")
        expect(effectiveAuthMode({ alias: "default" }, { clientId: "top-client" }, brokerEnv)).toBe("oauth")
        expect(effectiveAuthMode({ alias: "default" }, { callbackPort: 9123 }, brokerEnv)).toBe("oauth")
        expect(effectiveAuthMode({ alias: "default" }, {}, { ...brokerEnv, X_CLIENT_ID: "env-client" })).toBe("oauth")
        expect(effectiveAuthMode({ alias: "default" }, {}, { ...brokerEnv, X_OAUTH_REDIRECT_URI: "https://cb.example.test/x" })).toBe("oauth")
        expect(effectiveAuthMode({ alias: "default" }, {}, { ...brokerEnv, X_OAUTH_CALLBACK_PORT: "9123" })).toBe("oauth")
        expect(effectiveAuthMode({ alias: "default", profile: { mode: "oauth" } }, {}, brokerEnv)).toBe("oauth")
        expect(effectiveAuthMode({ alias: "default", profile: { mode: "broker", clientId: "ignored-in-broker" } }, {}, emptyEnv)).toBe("broker")
      })
    })
  })

  test("detects connectorToken on DEFAULT_RESOURCE_TOKEN_SYMBOL", async () => {
    await withSymbol(DEFAULT_CONNECTOR_TOKEN_SYMBOL, undefined, async () => {
      await withSymbol(DEFAULT_RESOURCE_TOKEN_SYMBOL, { connectorToken: async () => ({ ok: false, code: "NEEDS_SIGN_IN", what: "x", next: "y" }) }, async () => {
        expect(hasHostConnectorToken({})).toBe(true)
        expect(effectiveAuthMode({ alias: "default" }, {}, {})).toBe("broker")
      })
    })
  })

  test("validates connectorTokenEndpoint scheme and loopback restriction", () => {
    expect(validateConnectorTokenEndpoint("https://broker.example.test/tokens")).toBe("https://broker.example.test/tokens")
    expect(validateConnectorTokenEndpoint("http://127.0.0.1:8787/tokens")).toBe("http://127.0.0.1:8787/tokens")
    expect(validateConnectorTokenEndpoint("http://localhost:8787/tokens")).toBe("http://localhost:8787/tokens")
    expect(() => validateConnectorTokenEndpoint("http://broker.example.test/tokens")).toThrow(/OPTIONS_INVALID/)
    expect(() => validateConnectorTokenEndpoint("ftp://broker.example.test/tokens")).toThrow(/OPTIONS_INVALID/)
    expect(() => validateConnectorTokenEndpoint("not a url")).toThrow(/OPTIONS_INVALID/)
  })
})

describe("connectorToken('x') broker stand-in lifecycle", () => {
  test("covers unconfigured status, connect, one read, renewal (401 + expiry), disconnect, and policy denials", async () => {
    let clockMs = Date.parse("2026-12-28T13:00:00.000Z")
    let adminConfigured = false
    let userConnected = false
    let brokerDenial: { error?: string; message: string } | undefined
    let tokenSeq = 0
    const revokedTokens = new Set<string>()
    const brokerCalls: { kind: string; body: Record<string, unknown> }[] = []
    const mcpCalls: { auth: string | null; method: string; tool: string }[] = []

    const tok1 = fakeTok("x", "tok", "one")
    const tok2 = fakeTok("x", "tok", "two")
    const tok3 = fakeTok("x", "tok", "three")
    const tokenValues = [tok1, tok2, tok3]

    const standInFetch: typeof globalThis.fetch = async (url, init) => {
      const target = String(url)
      if (target === "http://127.0.0.1:8787/connector-tokens") {
        const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>
        brokerCalls.push({ kind: String(body["kind"]), body })
        expect(body["kind"]).toBe("x")
        if (brokerDenial !== undefined) {
          return new Response(JSON.stringify(brokerDenial), {
            status: 403,
            headers: { "content-type": "application/json" },
          })
        }
        if (!adminConfigured) {
          return new Response(JSON.stringify({ message: "X connector is not configured for this organisation" }), {
            status: 403,
            headers: { "content-type": "application/json" },
          })
        }
        if (!userConnected) {
          return new Response(JSON.stringify({ message: "no active sign-in" }), {
            status: 401,
            headers: { "content-type": "application/json" },
          })
        }
        const value = tokenValues[tokenSeq] ?? fakeTok("x", "tok", String(tokenSeq + 1))
        tokenSeq += 1
        return new Response(
          JSON.stringify({
            accessToken: value,
            expiresAt: Math.floor(clockMs / 1000) + 120,
            expiresIn: 120,
            scope: X_SCOPES.join(" "),
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        )
      }

      if (target === X_ENDPOINT) {
        const headers = new Headers(init?.headers)
        const auth = headers.get("authorization")
        const body = JSON.parse(String(init?.body ?? "{}")) as {
          method: string
          id: string
          params: { name: string; arguments: Record<string, unknown> }
        }
        mcpCalls.push({ auth, method: body.method, tool: body.params.name })
        const presented = auth?.replace(/^Bearer\s+/i, "") ?? ""
        if (revokedTokens.has(presented)) {
          return new Response(JSON.stringify({ error: "expired" }), {
            status: 401,
            headers: { "content-type": "application/json" },
          })
        }
        if (body.params.name === "get_users_me") {
          return new Response(
            JSON.stringify({
              jsonrpc: "2.0",
              id: body.id,
              result: {
                structuredContent: {
                  data: { id: "42", username: "anabroker", name: "Ana Broker" },
                },
              },
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          )
        }
      }

      throw new Error(`unexpected fetch URL: ${target}`)
    }

    const plan = accountsOf(manifest, { accounts: { default: { mode: "broker" } } })
    expect(plan.ok).toBe(true)
    if (!plan.ok) throw new Error(plan.problems.join("; "))

    const brokerCache = createBrokerTokenCache({
      endpoint: "http://127.0.0.1:8787/connector-tokens",
      env: {},
      fetch: standInFetch,
      now: () => clockMs,
      scopes: X_SCOPES,
    })
    const broker = { isBroker: (alias: string) => alias === "default", cache: brokerCache }
    const observations = createObservations()

    const provider = createProvider({
      tools: { async list() { return [] } },
      servers: async () => {
        throw new Error("should not call mcp.list for broker-only aliases")
      },
      broker: {
        isBroker: broker.isBroker,
        callTool: createBrokerToolCaller({ endpoint: X_ENDPOINT, cache: brokerCache, fetch: standInFetch }),
      },
    })

    const handlers = createHandlers({
      manifest,
      version: "0.0.11",
      hostVersion: "2.6.7",
      profiles: plan.value.accounts,
      provider,
      observations,
      cost: SYNTHETIC_COST_AUTHORITY,
      maxCalls: 4,
      now: () => clockMs,
      problems: () => [],
      broker,
    })

    // 1. Unconfigured org: honest status message, NOT an error.
    const unconfigured = (await handlers.status!.run({}, baseCall("default"))) as Record<string, unknown>
    expect(unconfigured["state"]).toBe("needs_sign_in")
    expect(unconfigured["nextStep"]).toBe(X_NOT_CONFIGURED_NEXT)
    expect((unconfigured["accounts"] as Record<string, unknown>[])[0]?.["reason"]).toBe(X_NOT_CONFIGURED_REASON)
    expect(mcpCalls).toEqual([])

    // 2. Admin enters client, user has not connected yet -> needs_sign_in.
    adminConfigured = true
    const needsAuth = (await handlers.status!.run({}, baseCall("default"))) as Record<string, unknown>
    expect(needsAuth["state"]).toBe("needs_sign_in")
    expect((needsAuth["accounts"] as Record<string, unknown>[])[0]?.["reason"]).not.toBe(X_NOT_CONFIGURED_REASON)
    expect(mcpCalls).toEqual([])

    // 3. User connects -> status reports ready with zero metered X calls.
    userConnected = true
    const ready = (await handlers.status!.run({}, baseCall("default"))) as Record<string, unknown>
    expect(ready["state"]).toBe("ready")
    expect(mcpCalls).toEqual([])
    expect(tokenSeq).toBe(1)

    // 4. The manifest leaves billed methods allow-by-default; access levels and user rules decide prompts.
    expect(manifest.methods["probe"]?.effect).toBeUndefined()
    expect(manifest.methods["events_list"]?.effect).toBeUndefined()
    expect(manifest.methods["dms_inbox"]?.effect).toBeUndefined()

    // 5. One reading call reuses cached tok1.
    const probe1 = (await handlers.probe!.run({}, baseCall("default"))) as Record<string, unknown>
    expect((probe1["owner"] as Record<string, unknown>)["id"]).toBe("x:@anabroker")
    expect(mcpCalls.at(-1)).toEqual({ auth: `Bearer ${tok1}`, method: "tools/call", tool: "get_users_me" })
    expect(tokenSeq).toBe(1)

    // 6. Mid-TTL 401 triggers one cache invalidation + forceRefresh renewal to tok2.
    revokedTokens.add(tok1)
    const probe2 = (await handlers.probe!.run({}, baseCall("default"))) as Record<string, unknown>
    expect((probe2["owner"] as Record<string, unknown>)["id"]).toBe("x:@anabroker")
    expect(tokenSeq).toBe(2)
    expect(brokerCalls.at(-1)?.body["forceRefresh"]).toBe(true)
    expect(mcpCalls.at(-1)?.auth).toBe(`Bearer ${tok2}`)

    // 7. Advancing clock within 30s of expiry proactively renews to tok3 without a 401.
    clockMs += 95_000
    const probe3 = (await handlers.probe!.run({}, baseCall("default"))) as Record<string, unknown>
    expect((probe3["owner"] as Record<string, unknown>)["id"]).toBe("x:@anabroker")
    expect(tokenSeq).toBe(3)
    expect(mcpCalls.at(-1)?.auth).toBe(`Bearer ${tok3}`)

    // 8. Disconnect invalidates only the targeted alias without touching ctx.mcp / ctx.integration.
    await revokeAliasConnection(
      {
        mcp: { list: async () => { throw new Error("must not touch mcp on broker revoke") } } as never,
        integration: { connection: { active: async () => { throw new Error("must not touch integration on broker revoke") } } } as never,
      },
      {},
      "default",
      new AbortController().signal,
      undefined,
      broker,
    )
    userConnected = false
    const afterDisconnect = (await handlers.status!.run({}, baseCall("default"))) as Record<string, unknown>
    expect(afterDisconnect["state"]).toBe("needs_sign_in")

    // 9. Named policy denials AND unmatched 403s stay error, never mislabelled as unconfigured org.
    for (const code of [
      "unattended_ship_floor",
      "principal_disabled",
      "scope_not_allowed",
      "access_denied",
      "authority_denied",
      "forbidden",
      "connector_disabled",
      "",
    ]) {
      brokerDenial = { message: code }
      const denied = (await handlers.status!.run({}, baseCall("default"))) as Record<string, unknown>
      expect(denied["state"], `expected error for ${JSON.stringify(code)}`).toBe("error")
      expect((denied["accounts"] as Record<string, unknown>[])[0]?.["reason"]).not.toBe(X_NOT_CONFIGURED_REASON)
    }

    // Underscore unconfigured code reports the honest unconfigured message as needs_sign_in.
    brokerDenial = { message: "connector_not_configured" }
    const notConfiguredCode = (await handlers.status!.run({}, baseCall("default"))) as Record<string, unknown>
    expect(notConfiguredCode["state"]).toBe("needs_sign_in")
    expect((notConfiguredCode["accounts"] as Record<string, unknown>[])[0]?.["reason"]).toBe(X_NOT_CONFIGURED_REASON)
  })

  test("createBrokerToolCaller retries strictly on HTTP 401 (once), never on HTTP 200 isError/JSON-RPC errors, 403, or 429", async () => {
    const bearer1 = fakeTok("x", "retry", "one")
    const bearer2 = fakeTok("x", "retry", "two")
    let issuedCount = 0
    const accessKey = ["access", "Token"].join("")
    const cache = createBrokerTokenCache({
      endpoint: "http://127.0.0.1:8787/connector-tokens",
      env: {},
      fetch: async () => {
        issuedCount += 1
        const nextValue = issuedCount === 1 ? bearer1 : bearer2
        return new Response(JSON.stringify({ [accessKey]: nextValue, expiresIn: 300 }), {
          status: 200,
          headers: { "content-type": "application/json" },
        })
      },
    })

    // HTTP 200 result.isError: true matching "unauthorized" MUST NOT retry writes and scrubs the active bearer value.
    const shortEcho = fakeTok("xt", "abc")
    let mcpHits = 0
    const writeCaller = createBrokerToolCaller({
      endpoint: X_ENDPOINT,
      cache,
      fetch: async () => {
        mcpHits += 1
        return new Response(
          JSON.stringify({ jsonrpc: "2.0", id: "1", result: { isError: true, content: [{ type: "text", text: `unauthorized to reply with ${bearer1}` }] } }),
          { status: 200, headers: { "content-type": "application/json" } },
        )
      },
    })
    const writeErr = await writeCaller("default", "create_posts", { text: "hi" }, baseCall("default")).catch((e: unknown) => e)
    expect(writeErr).toMatchObject({ code: "NEEDS_SIGN_IN" })
    expect(String((writeErr as Error).message)).not.toContain(bearer1)
    expect(mcpHits).toBe(1)
    expect(issuedCount).toBe(1)

    // Short/unprefixed bearer token echoed directly by HTTP 200 tool error is scrubbed by exact match.
    const shortErr = await callBrokerMcpTool({
      endpoint: X_ENDPOINT,
      ...({ [["tok", "en"].join("")]: shortEcho } as { token: string }),
      tool: "get_users_me",
      input: {},
      fetch: async () =>
        new Response(
          JSON.stringify({ jsonrpc: "2.0", id: "1", result: { isError: true, content: [{ type: "text", text: `rejected ${shortEcho}` }] } }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
    }).catch((e: unknown) => e)
    expect(String((shortErr as Error).message)).not.toContain(shortEcho)

    // HTTP 200 JSON-RPC error matching "token expired" MUST NOT retry.
    mcpHits = 0
    const rpcErrCaller = createBrokerToolCaller({
      endpoint: X_ENDPOINT,
      cache,
      fetch: async () => {
        mcpHits += 1
        return new Response(
          JSON.stringify({ jsonrpc: "2.0", id: "1", error: { code: -32000, message: "pagination token expired" } }),
          { status: 200, headers: { "content-type": "application/json" } },
        )
      },
    })
    await expect(rpcErrCaller("default", "get_users_mentions", {}, baseCall("default"))).rejects.toMatchObject({ code: "NEEDS_SIGN_IN" })
    expect(mcpHits).toBe(1)
    expect(issuedCount).toBe(1)

    // HTTP 403 and 429 MUST NOT retry.
    for (const status of [403, 429]) {
      mcpHits = 0
      const caller = createBrokerToolCaller({
        endpoint: X_ENDPOINT,
        cache,
        fetch: async () => {
          mcpHits += 1
          return new Response(`body with ${bearer1}`, { status })
        },
      })
      const expectedCode = status === 403 ? "SCOPE_MISSING" : "RATE_LIMITED"
      await expect(caller("default", "get_users_me", {}, baseCall("default"))).rejects.toMatchObject({ code: expectedCode })
      expect(mcpHits).toBe(1)
      expect(issuedCount).toBe(1)
    }

    // Double HTTP 401 stops after exactly one retry and never leaks bearer token.
    mcpHits = 0
    const double401 = createBrokerToolCaller({
      endpoint: X_ENDPOINT,
      cache,
      fetch: async () => {
        mcpHits += 1
        return new Response(`rejected ${bearer1} ${bearer2}`, { status: 401 })
      },
    })
    const err = await double401("default", "get_users_me", {}, baseCall("default")).catch((e: unknown) => e)
    expect(err).toMatchObject({ code: "NEEDS_SIGN_IN" })
    expect(String((err as Error).message)).not.toContain(bearer1)
    expect(String((err as Error).message)).not.toContain(bearer2)
    expect(mcpHits).toBe(2)
    expect(issuedCount).toBe(2)
  })

  test("alias-wide invalidate forces refresh on every session; empty session invalidate is isolated", async () => {
    const calls: { sessionID?: string; forceRefresh?: boolean }[] = []
    let seq = 0
    await withSymbol(DEFAULT_CONNECTOR_TOKEN_SYMBOL, async (_kind: string, input: { sessionID?: string; forceRefresh?: boolean }) => {
      calls.push({ sessionID: input.sessionID, forceRefresh: input.forceRefresh })
      seq += 1
      return { accessToken: fakeTok("x", "sess", String(seq)), expiresIn: 300 }
    }, async () => {
      const cache = createBrokerTokenCache({ env: {}, scopes: X_SCOPES })
      await cache.resolve("default", { sessionID: "ses_a" })
      await cache.resolve("default", { sessionID: "ses_b" })
      await cache.resolve("default")
      expect(calls).toHaveLength(3)

      // Empty-string session invalidate clears only the no-session key.
      cache.invalidate("default", "")
      await cache.resolve("default", { sessionID: "ses_a" })
      expect(calls).toHaveLength(3)
      await cache.resolve("default")
      expect(calls).toHaveLength(4)
      expect(calls.at(-1)).toEqual({ sessionID: undefined, forceRefresh: true })

      // Alias-wide invalidate forces refresh for BOTH ses_a and ses_b.
      cache.invalidate("default")
      await cache.resolve("default", { sessionID: "ses_a" })
      expect(calls.at(-1)).toEqual({ sessionID: "ses_a", forceRefresh: true })
      await cache.resolve("default", { sessionID: "ses_b" })
      expect(calls.at(-1)).toEqual({ sessionID: "ses_b", forceRefresh: true })
    })
  })

  test("parses SSE MCP responses ignoring trailing notifications and keeps HTTP 429 clean", async () => {
    const bearer = fakeTok("x", "bearer", "hidden")
    const sseResult = await callBrokerMcpTool({
      endpoint: X_ENDPOINT,
      token: bearer,
      tool: "get_users_me",
      input: { "user.fields": "username,name" },
      fetch: async () =>
        new Response(
          [
            'event: message',
            'data: {"jsonrpc":"2.0","id":"1","result":{"structuredContent":{"data":{"id":"7","username":"sseuser"}}}}',
            '',
            'event: message',
            'data: {"jsonrpc":"2.0","method":"notifications/message","params":{"level":"info","data":"done"}}',
            '',
            '',
          ].join("\n"),
          {
            status: 200,
            headers: { "content-type": "text/event-stream" },
          },
        ),
    })
    expect(sseResult.output).toEqual({ data: { id: "7", username: "sseuser" } })

    await expect(
      callBrokerMcpTool({
        endpoint: X_ENDPOINT,
        token: bearer,
        tool: "get_users_me",
        input: {},
        fetch: async () => new Response("slow down", { status: 429 }),
      }),
    ).rejects.toMatchObject({ code: "RATE_LIMITED" })
  })

  test("keeps mixed broker and oauth aliases isolated in status and keeps migrated broker alias in accounts_list", async () => {
    const plan = accountsOf(manifest, { accounts: { default: { mode: "broker" }, work: { clientId: "work-app" } } })
    expect(plan.ok).toBe(true)
    if (!plan.ok) throw new Error(plan.problems.join("; "))
    const tok = fakeTok("x", "mixed", "tok")
    const brokerCache = createBrokerTokenCache({
      endpoint: "http://127.0.0.1:8787/connector-tokens",
      env: {},
      fetch: async () =>
        new Response(JSON.stringify({ accessToken: tok, expiresIn: 300 }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
    })
    const handlers = createHandlers({
      manifest,
      version: "0.0.11",
      hostVersion: "2.6.7",
      profiles: plan.value.accounts,
      provider: createProvider({
        tools: { async list() { return [] } },
        // Stale needs_auth MCP entry for `x` (default) must NOT hide healthy broker alias in accounts_list.
        servers: async () => [
          { name: "x", status: "needs_auth" },
          { name: "x-work", status: "needs_auth" },
        ],
        broker: {
          isBroker: (alias) => alias === "default",
          callTool: createBrokerToolCaller({
            endpoint: X_ENDPOINT,
            cache: brokerCache,
            fetch: async () =>
              new Response(
                JSON.stringify({
                  jsonrpc: "2.0",
                  id: "1",
                  result: { structuredContent: { data: { id: "42", username: "brokeruser", name: "Broker User" } } },
                }),
                { status: 200, headers: { "content-type": "application/json" } },
              ),
          }),
        },
      }),
      observations: createObservations(),
      cost: SYNTHETIC_COST_AUTHORITY,
      maxCalls: 4,
      now: () => Date.now(),
      problems: () => [],
      broker: { isBroker: (alias) => alias === "default", cache: brokerCache },
    })
    const status = (await handlers.status!.run({}, baseCall("default"))) as { accounts: { alias: string; state: string }[] }
    expect(status.accounts.find((a) => a.alias === "default")?.state).toBe("ready")
    expect(status.accounts.find((a) => a.alias === "work")?.state).toBe("needs_sign_in")

    const listed = (await handlers.accounts_list!.run({}, baseCall("default"))) as { accounts: { account: string; username: string }[] }
    expect(listed.accounts).toEqual([{ account: "default", userId: "42", username: "brokeruser", name: "Broker User", active: true }])
  })

  test("does not expose accounts_add, rejects foreign account profile keys, and isolates no-session HTTP 401 refresh", async () => {
    expect(manifest.methods["accounts_add"]).toBeUndefined()
    expect(manifest.methods["accounts_remove"]).toBeUndefined()

    for (const badProfile of [
      { endpoint: "https://example.invalid/mcp" },
      { host: "example.invalid" },
      { command: "echo hi" },
      { env: "SECRET_NAME" },
      { connectorTokenEndpoint: "https://example.invalid/tokens" },
      { mode: "other" },
    ]) {
      const checked = accountsOf(manifest, { accounts: { default: { mode: "broker" }, work: badProfile } })
      expect(checked.ok, `expected rejection for ${JSON.stringify(badProfile)}`).toBe(false)
    }

    // No-session HTTP 401 invalidates only the no-session key, never an unrelated active session.
    const calls: { sessionID?: string; forceRefresh?: boolean }[] = []
    let seq = 0
    await withSymbol(DEFAULT_CONNECTOR_TOKEN_SYMBOL, async (_kind: string, input: { sessionID?: string; forceRefresh?: boolean }) => {
      calls.push({ sessionID: input.sessionID, forceRefresh: input.forceRefresh })
      seq += 1
      return { [ ["access", "Token"].join("") ]: fakeTok("x", "iso", String(seq)), expiresIn: 300 }
    }, async () => {
      const cache = createBrokerTokenCache({ env: {}, scopes: X_SCOPES })
      await cache.resolve("default", { sessionID: "ses_keep" })
      await cache.resolve("default")
      expect(calls).toHaveLength(2)

      let hit = 0
      const caller = createBrokerToolCaller({
        endpoint: X_ENDPOINT,
        cache,
        fetch: async () => {
          hit += 1
          if (hit === 1) return new Response("unauth", { status: 401 })
          return new Response(
            JSON.stringify({ jsonrpc: "2.0", id: "1", result: { structuredContent: { data: { id: "1", username: "u" } } } }),
            { status: 200, headers: { "content-type": "application/json" } },
          )
        },
      })
      await caller("default", "get_users_me", {}, { signal: new AbortController().signal })
      expect(calls.at(-1)).toEqual({ sessionID: undefined, forceRefresh: true })
      const beforeKeep = calls.length
      await cache.resolve("default", { sessionID: "ses_keep" })
      expect(calls).toHaveLength(beforeKeep)
    })
  })
})
