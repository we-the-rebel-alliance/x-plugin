// The built bundle over the real RPC door on stock OpenCode 2.6.7. A metered source with a declared dailyLimit reads
// in a fenced background session without asking; a metered source without dailyLimit is refused in words; and a write
// action still asks freshly. The test uses only a synthetic MCP tool list and never contacts X.
import { afterAll, describe, expect, test } from "vitest"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import type { Plugin } from "@opencode/plugin"
import { OpenCode } from "@opencode/sdk"

const root = fileURLToPath(new URL("../..", import.meta.url))
const work = mkdtempSync(join("/tmp", "x-host-rpc-"))
const stateHome = mkdtempSync(join("/tmp", "x-host-rpc-state-"))
const prevStateHome = process.env["XDG_STATE_HOME"]
process.env["XDG_STATE_HOME"] = stateHome
writeFileSync(join(work, "package.json"), JSON.stringify({ name: "x-host-rpc", private: true, type: "module" }))
afterAll(() => {
  if (prevStateHome === undefined) delete process.env["XDG_STATE_HOME"]
  else process.env["XDG_STATE_HOME"] = prevStateHome
  rmSync(work, { recursive: true, force: true })
  rmSync(stateHome, { recursive: true, force: true })
})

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
  {
    id: "x_get_chat_conversations",
    execute: async () => {
      executed.push("x_get_chat_conversations")
      return { output: { data: [] } }
    },
  },
  {
    id: "x_get_posts_by_id",
    execute: async () => {
      executed.push("x_get_posts_by_id")
      return {
        output: {
          data: {
            id: "9000000001",
            text: "A post from the host test",
            created_at: "2026-12-01T00:00:00.000Z",
            author_id: "123456789",
            conversation_id: "9000000000",
          },
        },
      }
    },
  },
  {
    id: "x_create_users_bookmark",
    execute: async () => {
      executed.push("x_create_users_bookmark")
      return { output: { data: { bookmarked: true } } }
    },
  },
]

describe("the metered routes over RPC on stock 2.6.7", () => {
  test("dailyLimit allows fenced background reads, no dailyLimit refuses in words, and actions still ask", async () => {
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
    const fencedMentions = await host.sessions.create({
      location: { directory: work },
      agent: "build",
      permissions: [
        { action: "*", resource: "*", effect: "deny" },
        { action: "x.events_list", resource: "*", effect: "allow" },
        { action: "x_get_users_me", resource: "*", effect: "allow" },
        { action: "x_get_users_mentions", resource: "*", effect: "allow" },
      ],
    })
    const fencedDms = await host.sessions.create({
      location: { directory: work },
      agent: "build",
      permissions: [
        { action: "*", resource: "*", effect: "deny" },
        { action: "x.dms_inbox", resource: "*", effect: "allow" },
        { action: "x_get_chat_conversations", resource: "*", effect: "allow" },
      ],
    })
    const interactive = await host.sessions.create({
      location: { directory: work },
      agent: "build",
      permissions: [{ action: "*", resource: "*", effect: "allow" }],
    })
    try {
      await host.sessions.prompt({ sessionID: fencedMentions.id, text: "activate the conformance plugin", delivery: "queue" }).catch(() => undefined)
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
      const runWithAnswerer = async (sessionID: string, method: string, input: Record<string, unknown>) => {
        let done = false
        const seen = new Set<string>()
        const answerer = (async () => {
          while (!done && permission !== undefined) {
            let rows: readonly Record<string, unknown>[] = []
            try {
              const listed = await permission.list({ sessionID })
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
              await permission?.reply({ sessionID, requestID: row["id"], decision: "once" }).catch(() => undefined)
            }
            if (!done) await new Promise((resolve) => setTimeout(resolve, 5))
          }
        })()
        try {
          const answer = await host.rpc.call({
            rpcID: definition.id,
            method,
            input: { sessionID, input },
            location: { directory: work },
          })
          return { answer, failure: undefined as unknown, seen }
        } catch (error) {
          return { answer: undefined as { readonly output?: unknown } | undefined, failure: error, seen }
        } finally {
          done = true
          await answerer.catch(() => undefined)
        }
      }

      // 1. Metered source with declared dailyLimit reads in a fenced background session with zero asks.
      executed.length = 0
      const mentions = await runWithAnswerer(fencedMentions.id, "events_list", {
        source: "mentions",
        account: "default",
        since: "2026-11-01T00:00:00.000Z",
        limit: 20,
      })
      expect(mentions.failure).toBeUndefined()
      expect(mentions.answer?.output).toMatchObject({
        source: "mentions",
        account: "default",
        cost: { units: [{ per: "post", count: 1 }, { per: "author", count: 1 }, { per: "user", count: 1 }] },
      })
      expect(executed).toEqual(["x_get_users_me", "x_get_users_mentions"])
      expect(mentions.seen.size).toBe(0)

      // 2. Metered source without dailyLimit is refused in a fenced background session and explains why in words.
      executed.length = 0
      const dms = await runWithAnswerer(fencedDms.id, "dms_inbox", { source: "dms", account: "default" })
      expect(dms.failure).toBeDefined()
      const dmsMessage = dms.failure instanceof Error ? dms.failure.message : String(dms.failure)
      expect(dmsMessage).toMatch(/costs money and declares no daily limit/i)
      expect(executed).toEqual([])
      expect(dms.seen.size).toBe(0)

      // 3. A metered write action still asks freshly even under an allow-all interactive session.
      executed.length = 0
      const planned = await runWithAnswerer(interactive.id, "plan_bookmark_add", {
        account: "default",
        post_id: "9000000001",
      })
      expect(planned.failure).toBeUndefined()
      const planId = (planned.answer?.output as { planId?: string } | undefined)?.planId
      expect(typeof planId).toBe("string")
      executed.length = 0
      const committed = await runWithAnswerer(interactive.id, "commit_bookmark_add", { planId })
      expect(committed.failure).toBeUndefined()
      expect(executed).toContain("x_create_users_bookmark")
      expect(committed.seen.size).toBe(1)
    } finally {
      await host.close()
    }
  }, 120_000)
})
