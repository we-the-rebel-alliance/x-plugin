// The profile, the MCP server it builds, and the options an installation can get wrong.
import { readdirSync, readFileSync, statSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { afterEach, beforeEach, describe, expect, test } from "vitest"
import { maxCallsOf, revokeAliasConnection, serverConfig, serverSignal } from "../../src/accounts.js"
import { manifest } from "../../src/manifest.js"
import { OAUTH_PORT_ENV, OAUTH_REDIRECT_ENV } from "../../src/oauth.js"
import { signInNext } from "../../src/provider/errors.js"
import { X_ENDPOINT, X_REDIRECT_URI, X_REVOKE_URL, X_SCOPES } from "../../src/provider/index.js"

const ENV = "X_TEST_CLIENT_SECRET"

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
  delete process.env[ENV]
})

describe("serverConfig", () => {
  test("a native app is a public client with the pinned callback and scopes", () => {
    expect(serverConfig({ alias: "work", profile: { clientId: "client-1" } })).toEqual({
      type: "remote",
      url: X_ENDPOINT,
      oauth: { client_id: "client-1", redirect_uri: X_REDIRECT_URI, scope: X_SCOPES.join(" ") },
    })
  })

  test("a confidential app names the environment variable, never the secret", () => {
    // An invented client secret for this test only: assembled at runtime, never committed.
    const minted = ["invented", "client", "value"].join("-")
    process.env[ENV] = minted
    expect(serverConfig({ alias: "work", profile: { clientId: "client-1", clientSecretEnv: ENV, redirectUri: "https://example.test/callback" } })).toMatchObject({
      oauth: { client_id: "client-1", client_secret: minted, redirect_uri: "https://example.test/callback" },
    })
  })

  test("an empty profile inherits top-level clientId or registers cleanly without throwing, and assigns distinct loopback ports per alias", () => {
    expect(serverConfig({ alias: "personal" })).toEqual({
      type: "remote",
      url: X_ENDPOINT,
      oauth: { redirect_uri: X_REDIRECT_URI, scope: X_SCOPES.join(" ") },
    })
    expect(serverConfig({ alias: "work" }, { clientId: "shared-client" }, ["work", "personal"])).toEqual({
      type: "remote",
      url: X_ENDPOINT,
      oauth: { client_id: "shared-client", redirect_uri: "http://127.0.0.1:8766/callback", scope: X_SCOPES.join(" ") },
    })
    expect(serverConfig({ alias: "personal" }, { clientId: "shared-client" }, ["work", "personal"])).toEqual({
      type: "remote",
      url: X_ENDPOINT,
      oauth: { client_id: "shared-client", redirect_uri: "http://127.0.0.1:8767/callback", scope: X_SCOPES.join(" ") },
    })
    expect(() => serverConfig({ alias: "work", profile: { clientId: "client-1", clientSecretEnv: ENV } })).toThrow(new RegExp(`${ENV}, and that environment variable is not set`))
  })
})

describe("maxCallsOf", () => {
  test("defaults to the manifest's 4 and accepts the declared range", () => {
    expect(maxCallsOf(manifest, {})).toBe(4)
    expect(maxCallsOf(manifest, { maxCalls: 2 })).toBe(2)
    expect(maxCallsOf(manifest, { maxCalls: 20 })).toBe(20)
  })

  test("refuses a value outside the range with OPTIONS_INVALID", () => {
    for (const value of [1, 21, 3.5, "4", null]) expect(() => maxCallsOf(manifest, { maxCalls: value })).toThrow(/OPTIONS_INVALID: options\.maxCalls/)
  })
})

describe("revokeAliasConnection", () => {
  test("revokes the targeted alias token at X_REVOKE_URL and marks only that alias needs_auth", async () => {
    const revokeCalls: Array<{ url: string; body: string }> = []
    const statusUpdates: Array<{ integrationID: string; status: unknown }> = []
    const fakeCtx = {
      mcp: {
        list: async () => ({
          data: [
            { name: "x-work", integrationID: "int-work", status: { status: "connected" as const } },
            { name: "x-personal", integrationID: "int-personal", status: { status: "connected" as const } },
          ],
        }),
      },
      integration: {
        connection: {
          active: async (id: string) => ({ type: "credential" as const, id }),
          resolve: async (conn: { id: string }) => ({
            type: "oauth" as const,
            access: `acc-${conn.id}`,
            refresh: `ref-${conn.id}`,
          }),
          status: async (input: { integrationID: string; status: unknown }) => {
            statusUpdates.push({ integrationID: input.integrationID, status: input.status })
          },
        },
      },
    }
    await revokeAliasConnection(
      fakeCtx as never,
      { accounts: { work: { clientId: "work-client" }, personal: { clientId: "personal-client" } } },
      "work",
      new AbortController().signal,
      (async (url: string, init?: RequestInit) => {
        revokeCalls.push({ url, body: String(init?.body ?? "") })
        return new Response("", { status: 200 })
      }) as typeof fetch,
    )
    expect(revokeCalls).toHaveLength(1)
    expect(revokeCalls[0]?.url).toBe(X_REVOKE_URL)
    const params = new URLSearchParams(revokeCalls[0]?.body)
    expect(params.get("token")).toBe("ref-int-work")
    expect(params.get("client_id")).toBe("work-client")
    expect(statusUpdates).toEqual([
      {
        integrationID: "int-work",
        status: { status: "needs_auth", message: "X sign-in revoked for this alias. Sign in again." },
      },
    ])
  })

  test("a cancelled revocation starts no provider call and changes no alias", async () => {
    const revokeCalls: string[] = []
    const statusUpdates: string[] = []
    const fakeCtx = {
      mcp: { list: async () => ({ data: [{ name: "x-work", integrationID: "int-work" }] }) },
      integration: {
        connection: {
          active: async () => ({ id: "int-work" }),
          resolve: async () => ({ type: "oauth", access: "invented", refresh: "invented" }),
          status: async (input: { integrationID: string }) => {
            statusUpdates.push(input.integrationID)
          },
        },
      },
    }
    const controller = new AbortController()
    controller.abort()
    await expect(
      revokeAliasConnection(
        fakeCtx as never,
        { accounts: { work: { clientId: "work-client" } } },
        "work",
        controller.signal,
        (async (url: string) => {
          revokeCalls.push(url)
          return new Response("", { status: 200 })
        }) as typeof fetch,
      ),
    ).rejects.toMatchObject({ name: "AbortError" })
    expect(revokeCalls).toEqual([])
    expect(statusUpdates).toEqual([])
  })
})

test("the connection screen describes the requested X scopes, with no extra or host-branded entry", () => {
  const file = new URL("../../presentation.v1.json", import.meta.url)
  const { provider, connection } = JSON.parse(readFileSync(file, "utf8"))
  const scopes = [...X_SCOPES]
  expect(provider).toEqual({ id: "x", label: "X" })
  expect(Object.keys(connection.scopeDescriptions).sort()).toEqual(scopes.sort())
  expect(connection.instructions).toContain("requested")
  expect(connection.instructions).toContain("granted")
  expect(connection.setup).toEqual({ kind: "provider_registration", audience: "admin" })
})

describe("serverSignal and sign-in instructions", () => {
  test("pending is not ready and needs_auth without an error covers first or lapsed sign-in", () => {
    expect(serverSignal({ name: "x-work", status: "pending" })).toEqual({
      state: "error",
      reason: "the server is still connecting",
    })
    expect(serverSignal({ name: "x-work", status: "needs_auth" })).toEqual({
      state: "needs_sign_in",
      reason: "x-work needs a sign-in.",
    })
    expect(serverSignal({ name: "x-work", status: "connected" })).toEqual({ state: "ready" })
  })

  test("no source file sends a person to /connect for an MCP server", () => {
    const srcRoot = fileURLToPath(new URL("../../src", import.meta.url))
    const walk = (dir: string, out: string[] = []): string[] => {
      for (const entry of readdirSync(dir)) {
        const full = join(dir, entry)
        if (statSync(full).isDirectory()) walk(full, out)
        else if (full.endsWith(".ts")) out.push(full)
      }
      return out
    }
    const offenders = walk(srcRoot).filter((file) => readFileSync(file, "utf8").includes("/connect"))
    expect(offenders).toEqual([])
    const step = signInNext("x-work")
    expect(step).toBe("Open /mcps, choose x-work and sign in, or run: opencode mcp auth x-work.")
    expect(step.length).toBeLessThanOrEqual(200)
  })
})
