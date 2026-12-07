// The events page over the real RPC door on OpenCode 2.4.1. The page schema carries `pattern` keywords, and the
// contract after v0.4.0 marks an RPC output schema as trusted so the host validates it with the plugin's own Standard
// Schema validator. On v0.4.0 the same call is refused as `rpc.invalid_output`.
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

/** The vendor tools the plugin reads through the host: one signed-in user and one page of mentions. */
const tools = [
  {
    id: "x_get_users_me",
    execute: async () => ({ output: { data: { id: "123456789", username: "anawork", name: "Ana Work" } } }),
  },
  {
    id: "x_get_users_mentions",
    execute: async () => ({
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
    }),
  },
]

describe("the events page over RPC on the real host", () => {
  test("events_list answers a populated page without rpc.invalid_output", async () => {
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
                  if (field === "list") return async () => ({ data: [{ name: "x", status: "connected" }] })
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
      app: { name: "opencode", version: "2.4.1" },
      log: { level: "error", emit: () => undefined },
    })
    const session = await host.sessions.create({ location: { directory: work }, agent: "build", permissions: [] })
    try {
      await host.sessions.prompt({ sessionID: session.id, text: "activate the conformance plugin", delivery: "queue" }).catch(() => undefined)
      let active = false
      for (let attempt = 0; attempt < 100 && !active; attempt++) {
        const listed = await host.plugin.list({ location: { directory: work } }).catch(() => ({ data: [] as { id?: string }[] }))
        active = listed.data.some((entry: { id?: string }) => entry.id === definition.id)
        if (!active) await new Promise((resolve) => setTimeout(resolve, 100))
      }
      expect(active).toBe(true)
      const answer = await host.rpc.call({
        rpcID: definition.id,
        method: "events_list",
        input: {
          sessionID: session.id,
          input: { source: "mentions", account: "default", since: "2026-11-01T00:00:00.000Z", limit: 20 },
        },
        location: { directory: work },
      })
      const page = answer.output as { source: string; account: string; events: unknown[]; trust: string }
      expect(page.source).toBe("mentions")
      expect(page.account).toBe("default")
      expect(page.trust).toBe("untrusted")
      expect(page.events.length).toBe(1)
    } finally {
      await host.close()
    }
  }, 120_000)
})
