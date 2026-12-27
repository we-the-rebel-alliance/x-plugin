// The built bundle over the real RPC door on stock OpenCode 2.6.7. A billed read runs with the contract's forced
// permission ask and records the measured units; no private route or cost authority is wired. The test uses only a
// synthetic MCP tool list and never contacts X.
import { afterAll, describe, expect, test } from "vitest"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import type { Plugin } from "@opencode/plugin"
import { OpenCode } from "@opencode/sdk"

const root = fileURLToPath(new URL("../..", import.meta.url))
const work = mkdtempSync(join("/tmp", "x-host-rpc-"))
writeFileSync(join(work, "package.json"), JSON.stringify({ name: "x-host-rpc", private: true, type: "module" }))
afterAll(() => rmSync(work, { recursive: true, force: true }))

/** The synthetic vendor tools the host lists. They must not run while the billed route is unverified. */
const executed: string[] = []
const tools = [
  {
    id: "x_get_users_me",
    execute: async () => {
      executed.push("x_get_users_me")
      return { output: { data: { id: "123456789", username: "anawork", name: "Ana Work" } } }
    },
  },
  {
    id: "x_get_users_mentions",
    execute: async () => {
      executed.push("x_get_users_mentions")
      return {
        output: {
          data: [
            {
              id: "9000000001",
              text: "A post from the host test",
              created_at: "2026-12-01T00:00:00.000Z",
              author_id: "123456789",
              conversation_id: "9000000000",
            },
          ],
          includes: { users: [{ id: "123456789", username: "anawork", name: "Ana Work" }] },
          meta: { result_count: 1 },
        },
      }
    },
  },
]

describe("the billed events route over RPC on stock 2.6.7", () => {
  test("events_list runs after its fresh ask and records measured units", async () => {
    const loaded = (await import(pathToFileURL(join(root, "dist", "index.js")).href)) as { default: Plugin.Plugin }
    const definition = loaded.default
    const wrapper: Plugin.Plugin = {
      id: definition.id,
      async setup(context) {
        const proxy = new Proxy(context, {
          get(target, property) {
            if (property === "options") return { access: "all", accounts: { default: { clientId: "host-test-client" } } }
            if (property === "tool") {
              const domain = target.tool
              return new Proxy(domain, {
                get(toolTarget, field) {
                  if (field === "list") return async () => tools
                  const value = Reflect.get(toolTarget, field)
                  return typeof value === "function" ? value.bind(toolTarget) : value
                },
              })
            }
            if (property === "mcp") {
              const domain = target.mcp
              return new Proxy(domain, {
                get(mcpTarget, field) {
                  if (field === "list") return async () => ({ data: [{ name: "x", status: { status: "connected" } }] })
                  const value = Reflect.get(mcpTarget, field)
                  return typeof value === "function" ? value.bind(mcpTarget) : value
                },
              })
            }
            return Reflect.get(target, property)
          },
        })
        return definition.setup(proxy)
      },
    }
    const host = await OpenCode.create({
      plugins: [wrapper],
      config: { directory: work },
      app: { name: "opencode", version: "2.6.7" },
      log: { level: "error", emit: () => undefined },
    })
    const session = await host.sessions.create({
      location: { directory: work },
      agent: "build",
      permissions: [
        { action: "*", resource: "*", effect: "deny" },
        { action: "x.events_list", resource: "*", effect: "allow" },
        { action: "x_get_users_me", resource: "*", effect: "allow" },
        { action: "x_get_users_mentions", resource: "*", effect: "allow" },
      ],
    })
    try {
      await host.sessions.prompt({ sessionID: session.id, text: "activate the conformance plugin", delivery: "queue" }).catch(() => undefined)
      let active = false
      for (let attempt = 0; attempt < 100 && !active; attempt++) {
        const listed = await host.plugin.list({ location: { directory: work } }).catch(() => ({ data: [] as { id?: string }[] }))
        active = listed.data.some((entry: { id?: string }) => entry.id === definition.id)
        if (!active) await new Promise((resolve) => setTimeout(resolve, 100))
      }
      expect(active).toBe(true)
      const permission = (
        host as unknown as {
          readonly permission?: {
            list(input: { readonly sessionID: string }): Promise<unknown>
            reply(input: { readonly sessionID: string; readonly requestID: string; readonly decision: string }): Promise<unknown>
          }
        }
      ).permission
      let done = false
      const seen = new Set<string>()
      const answerer = (async () => {
        while (!done && permission !== undefined) {
          let rows: readonly Record<string, unknown>[] = []
          try {
            const listed = await permission.list({ sessionID: session.id })
            rows = (
              Array.isArray(listed)
                ? listed
                : typeof listed === "object" && listed !== null && Array.isArray((listed as { data?: unknown }).data)
                  ? (listed as { data: readonly unknown[] }).data
                  : []
            ) as readonly Record<string, unknown>[]
          } catch {
            // The ask list is briefly unavailable; retry while the RPC call is pending.
          }
          for (const row of rows) {
            if (typeof row["id"] !== "string" || seen.has(row["id"])) continue
            seen.add(row["id"])
            await permission?.reply({ sessionID: session.id, requestID: row["id"], decision: "once" }).catch(() => undefined)
          }
          if (!done) await new Promise((resolve) => setTimeout(resolve, 5))
        }
      })()
      let answer: { readonly output?: unknown } | undefined
      let failure: unknown
      try {
        answer = await host.rpc.call({
          rpcID: definition.id,
          method: "events_list",
          input: {
            sessionID: session.id,
            input: { source: "mentions", account: "default", since: "2026-11-01T00:00:00.000Z", limit: 20 },
          },
          location: { directory: work },
        })
      } catch (error) {
        failure = error
      } finally {
        done = true
        await answerer.catch(() => undefined)
      }
      expect(failure).toBeUndefined()
      expect(answer?.output).toMatchObject({
        source: "mentions",
        account: "default",
        cost: { units: [{ per: "post", count: 1 }, { per: "author", count: 1 }, { per: "user", count: 1 }] },
      })
      expect(executed).toEqual(["x_get_users_me", "x_get_users_mentions"])
      expect(seen.size).toBeGreaterThan(0)
    } finally {
      await host.close()
    }
  }, 120_000)
})
