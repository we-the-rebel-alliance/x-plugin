// Unhosted routes, unknown-price costs, raw-write guard and billed cost evidence.
//
// Stock OpenCode supplies no private host authority. Under contract v0.8.3 permissions are allow-by-default under
// `access: "all"`: previews answer the contract's unknown-price cost shape, charged calls run under the generated allow
// rules, `ask-changes` asks before mutating methods, `read-only` denies them, and user OpenCode rules and effect: deny
// always apply. A commit's fresh inner call id is allowed once, and a refusal after a metered read keeps the actual
// units without retrying.
import { describe, expect, test } from "vitest"
import { evaluate, rulesFor, toolAction, type PermissionRule } from "@we-the-rebel-alliance/plugin-contract/access"
import { accountsOf } from "@we-the-rebel-alliance/plugin-contract/accounts"
import { createObservations } from "../../src/accounts.js"
import { createHandlers } from "../../src/handlers/index.js"
import { manifest } from "../../src/manifest.js"
import { ProviderError } from "../../src/provider/errors.js"
import type { ToolExecutor } from "../../src/provider/index.js"
import { createProvider } from "../../src/provider/index.js"
import { createMcpActionAllowance } from "@we-the-rebel-alliance/plugin-contract/register"
import { MCP_ROUTES } from "../../src/mcp-routes.js"
import { classifyMcpCall } from "../../src/mcp-classify.js"
import { harness } from "../support/handlers.js"
import { SYNTHETIC_COST_AUTHORITY } from "../support/paid.js"
import { createRegisterFixture } from "../support/register-host.js"

interface GuardEvent {
  readonly sessionID: string
  readonly agent?: string | undefined
  readonly action: string
  readonly resources: readonly string[]
  readonly metadata?: Record<string, unknown> | undefined
  readonly source?: { readonly type: "tool"; readonly messageID: string; readonly id: string } | undefined
  effect: "allow" | "deny" | "ask"
  message?: string | undefined
}

const SINCE = "2026-11-01T00:00:00.000Z"
const BASE_AGENT: readonly PermissionRule[] = [{ action: "*", resource: "*", effect: "allow" }]

const ACTION_INPUT: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {
  "x.post-create": { text: "A release note." },
  "x.chat-send": { conversation_id: "g1w2x3y4z5", message_id: "message_fixture_1", text: "The rollout is on." },
  "x.bookmark-add": { post_id: "9201" },
  "x.bookmark-remove": { post_id: "9101" },
  "x.chat-read": { conversation_id: "g1w2x3y4z5" },
  "x.chat-archive": { conversation_id: "g1w2x3y4z5" },
  "x.article-draft": { title: "Why evals matter", content_state: { blocks: [{ key: "b1", text: "A block.", type: "unstyled" }], entities: [] } },
  "x.post-reply": { text: "A reply.", reply_to: "9101" },
  "x.post-quote": { text: "A quote.", quote: "9101" },
  "x.post-edit": { text: "An edit.", edit_previous_post_id: "9101" },
  "x.chat-unread": { conversation_id: "g1w2x3y4z5" },
  "x.chat-unarchive": { conversation_id: "g1w2x3y4z5" },
}

async function refusalOf(call: Promise<unknown>): Promise<{ readonly code: string; readonly what: string; readonly next: string; readonly message: string }> {
  try {
    await call
  } catch (error) {
    const held = error as { readonly refusal?: { readonly code: string; readonly what: string; readonly next: string; readonly message: string }; readonly message?: string }
    if (held.refusal !== undefined) return held.refusal
    throw error
  }
  throw new Error("expected the call to be refused")
}

describe("unhosted billed routes", () => {
  test("reads run on stock OpenCode without a private route or cost authority and still enforce unit bounds", async () => {
    const run = harness({ costAuthority: null })
    const probe = (await run.handlers.probe!.run({ source: "mentions" }, run.call("work"))) as { owner: { id: string }; cost: { units: { per: string; count: number }[] } }
    expect(probe.owner.id).toBe("x:@anawork")
    expect(probe.cost).toEqual({ units: [{ per: "user", count: 1 }] })
    const page = (await run.handlers.events_list!.run({ source: "mentions", since: SINCE }, run.call("work"))) as { events: { external_id: string }[] }
    expect(page.events.map((event) => event.external_id)).toEqual(["9001", "9002"])
    const inbox = (await run.handlers.dms_inbox!.run({ source: "dms" }, run.call("work"))) as { data: { items: { id: string }[] } }
    expect(inbox.data.items.length).toBeGreaterThan(0)
    const accounts = (await run.handlers.accounts_list!.run({}, run.call("work"))) as { accounts: { account: string }[]; cost: { units: { per: string; count: number }[] } }
    expect(accounts.accounts.map((entry) => entry.account)).toEqual(["work", "personal"])
    expect(accounts.cost.units).toEqual([{ per: "user", count: 2 }])
    expect(run.fake.calls.length).toBeGreaterThan(0)
  })

  test("a user-configured maxCalls still bounds a page and over-bound measured usage refuses", async () => {
    const run = harness({ costAuthority: null, maxCalls: 2 })
    const page = (await run.handlers.events_list!.run({ source: "mentions", since: SINCE }, run.call("work"))) as { cost: { units: { per: string; count: number }[] } }
    expect(page.cost.units).toEqual([
      { per: "post", count: 2 },
      { per: "author", count: 2 },
      { per: "user", count: 1 },
    ])
    expect(run.fake.calls.filter((entry) => entry.tool === "get_users_mentions").length).toBeLessThanOrEqual(1)

    const over = harness({ costAuthority: null, maxCalls: 2 })
    over.fake.page = async () => ({ posts: [], posts_read: 999, authors_read: 0 })
    const refused = await refusalOf(over.handlers.events_list!.run({ source: "mentions", since: SINCE }, over.call("work")))
    expect(refused.code).toBe("BUDGET_EXCEEDED")
    expect(refused.what).toContain("outcome is uncertain")
  })

  test("every charged action previews with the contract unknown-price shape and commits through X once", async () => {
    for (const action of manifest.actions) {
      if (action.id === "x.revoke") continue
      const run = harness({ costAuthority: null })
      const input = ACTION_INPUT[action.id]!
      const preview = (await run.handlers[action.preview]!.run(input, run.call("work"))) as {
        method: string
        cost: { kind?: string; unit?: string; limit?: number; note?: string; usd_micros?: number }
        changes: string[]
      }
      expect(preview.method, action.id).toBe(action.commit)
      expect(preview.cost, action.id).toMatchObject({ kind: "unknown", unit: ["x.post-create", "x.post-reply", "x.post-quote", "x.post-edit"].includes(action.id) ? "posts" : "calls" })
      expect(preview.cost.limit, action.id).toBeGreaterThan(0)
      expect(typeof preview.cost.note, action.id).toBe("string")
      expect(preview.cost.usd_micros, action.id).toBeUndefined()
      expect(run.fake.calls, `${action.id} preview must not call X`).toEqual([])

      const plan = { ...(preview as object), planId: `plan_unhosted_${action.commit}` }
      await run.handlers[action.commit]!.run({ planId: `plan_unhosted_${action.commit}` }, run.call("work", { plan }))
      expect(run.fake.calls.length, action.id).toBeGreaterThan(0)
    }
  })

  test("previews never spend and a store from another account is refused", async () => {
    const run = harness({ costAuthority: null })
    const preview = await run.handlers.plan_post_create!.run({ text: "A release note." }, run.call("work"))
    expect(run.fake.calls).toEqual([])
    const plan = { ...(preview as object), planId: "plan_account_check" }
    const refused = await refusalOf(run.handlers.commit_post_create!.run({ planId: "plan_account_check" }, run.call("personal", { plan })))
    expect(refused.code).toBe("PLAN_INVALID")
    expect(run.fake.calls).toEqual([])
    expect(run.fake.state("work").posts).toEqual([])
  })

  test("production-shaped unhosted register allows charged calls under all and asks for a commit under ask-changes", async () => {
    const asks: Array<{
      readonly action?: string
      readonly metadata?: { readonly required?: unknown; readonly input?: unknown }
      readonly save?: unknown
    }> = []
    const fixture = await createRegisterFixture({
      costAuthority: null,
      signedGrants: false,
      permissionAssert: async (input) => {
        asks.push(input as never)
      },
    })
    try {
      const preview = await fixture.runAction("x.post-create", "preview", { input: { text: "A release note." } })
      expect(preview.ok, preview.ok ? "" : preview.failure.message).toBe(true)
      if (!preview.ok || preview.phase !== "preview") return
      expect(preview.preview.cost).toMatchObject({ kind: "unknown", unit: "posts" })
      expect(fixture.fake.calls).toEqual([])

      const read = await fixture.callRpc("events_list", { source: "mentions", since: SINCE, account: "work" })
      expect(read.ok, read.ok ? "" : read.message).toBe(true)
      const commit = await fixture.runAction("x.post-create", "commit", { planId: preview.preview.planId })
      expect(commit.ok, commit.ok ? "" : commit.failure.message).toBe(true)
      expect(fixture.fake.state("work").posts).toEqual([{ id: "9901", text: "A release note." }])
      expect(asks.filter((entry) => entry.metadata?.required === true)).toEqual([])
    } finally {
      await fixture.dispose()
    }

    const guardedAsks: Array<{
      readonly action?: string
      readonly metadata?: { readonly required?: unknown; readonly input?: unknown }
      readonly save?: unknown
    }> = []
    const askChanges = await createRegisterFixture({
      access: "ask-changes",
      costAuthority: null,
      signedGrants: false,
      permissionAssert: async (input) => {
        guardedAsks.push(input as never)
      },
    })
    try {
      const preview = await askChanges.runAction("x.post-create", "preview", { input: { text: "Another release note." } })
      expect(preview.ok, preview.ok ? "" : preview.failure.message).toBe(true)
      if (!preview.ok || preview.phase !== "preview") return
      const read = await askChanges.callRpc("events_list", { source: "mentions", since: SINCE, account: "work" })
      expect(read.ok, read.ok ? "" : read.message).toBe(true)
      const commit = await askChanges.runAction("x.post-create", "commit", { planId: preview.preview.planId })
      expect(commit.ok, commit.ok ? "" : commit.failure.message).toBe(true)
      const ask = guardedAsks.find((entry) => entry.action === "x.commit_post_create")
      expect(ask).toBeDefined()
      expect(ask?.metadata?.required).toBe(true)
      expect(typeof ask?.metadata?.input).toBe("object")
      expect(ask?.save).toBeUndefined()
      expect(guardedAsks.find((entry) => entry.action === "x.events_list")?.metadata?.required).toBeUndefined()
    } finally {
      await askChanges.dispose()
    }
  })

  test("probe and events_list run their inner vendor reads inside the kit's method-allowance scope without extra asks", async () => {
    const nested: { evaluate?: (event: GuardEvent) => Promise<void> } = {}
    const nestedEffects: string[] = []
    const executor = (id: string, answer: unknown): ToolExecutor => ({
      id,
      async execute(_input, context) {
        const held = context as { readonly sessionID?: string; readonly agent?: string; readonly messageID?: string; readonly id?: string }
        const event: GuardEvent = {
          sessionID: held.sessionID ?? "",
          ...(held.agent === undefined ? {} : { agent: held.agent }),
          action: id,
          resources: ["*"],
          effect: evaluate(rulesFor(manifest, "all", ["work"]), id, "*"),
          metadata: { input: {} },
          ...(held.messageID === undefined || held.id === undefined ? {} : { source: { type: "tool" as const, messageID: held.messageID, id: held.id } }),
        }
        await nested.evaluate?.(event)
        nestedEffects.push(`${id}:${event.effect}`)
        if (event.effect !== "allow") throw Object.assign(new Error(`Permission denied: ${id}`), { _tag: "Permission.BlockedError", code: "PERMISSION_DENIED" })
        return { output: answer }
      },
    })
    const provider = createProvider(
      {
        tools: {
          list: async () => [
            executor("x-work_get_users_me", { data: { id: "1001", username: "anawork", name: "Ana Work" } }),
            executor("x-work_get_users_mentions", {
              data: [{ id: "9001", text: "A post.", created_at: "2026-11-01T00:00:00.000Z", author_id: "1001", conversation_id: "7001" }],
              includes: { users: [{ id: "1001", username: "anawork", name: "Ana Work" }] },
              meta: { result_count: 1 },
            }),
          ],
        },
        servers: async () => [{ name: "x-work", status: "connected" }],
      },
      createMcpActionAllowance({ plugin: manifest.plugin.name, aliases: ["work", "personal"], manifest, routes: MCP_ROUTES }),
    )
    const asked: string[] = []
    const fixture = await createRegisterFixture({
      costAuthority: null,
      signedGrants: false,
      provider,
      permissionAssert: async (input) => {
        asked.push(input.action)
      },
    })
    nested.evaluate = (event) => fixture.evaluate(event)
    try {
      const read = await fixture.callRpc("events_list", { source: "mentions", since: SINCE, account: "work" })
      expect(read.ok, read.ok ? "" : read.message).toBe(true)
      expect(asked).toEqual(["x.events_list"])
      expect(nestedEffects).toEqual(["x-work_get_users_me:allow", "x-work_get_users_mentions:allow"])

      asked.length = 0
      nestedEffects.length = 0
      const probe = await fixture.callRpc("probe", { account: "work" })
      expect(probe.ok, probe.ok ? "" : probe.message).toBe(true)
      expect(asked).toEqual(["x.probe"])
      expect(nestedEffects).toEqual(["x-work_get_users_me:allow"])

      const direct: GuardEvent = {
        sessionID: "ses_act_fixture",
        agent: "build",
        action: "x-work_get_users_me",
        resources: ["*"],
        effect: evaluate(rulesFor(manifest, "all", ["work"]), "x-work_get_users_me", "*"),
        metadata: { input: {} },
      }
      await fixture.evaluate(direct)
      expect(direct.effect).toBe("allow")
      expect(direct.metadata?.["required"]).toBeUndefined()
    } finally {
      await fixture.dispose()
    }
  })

  test("a host cost authority keeps the strict USD-bound path", async () => {
    const run = harness({ costAuthority: SYNTHETIC_COST_AUTHORITY })
    const preview = (await run.handlers.plan_post_create!.run({ text: "A release note." }, run.call("work"))) as { cost: unknown }
    expect(preview.cost).toEqual({ usd_micros: 250_000 })
  })
})

describe("action-backed raw-write guard", () => {
  test("the nine action-backed raw write tools are routed to their plans", () => {
    const guarded = Object.keys(MCP_ROUTES).sort()
    expect(guarded).toEqual([
      "archive_chat_conversation",
      "article_create_draft",
      "create_posts",
      "create_users_bookmark",
      "delete_users_bookmark",
      "mark_chat_conversation_read",
      "mark_chat_conversation_unread",
      "send_chat_message",
      "unarchive_chat_conversation",
    ])
    const allowance = createMcpActionAllowance({ plugin: manifest.plugin.name, aliases: ["work"], manifest, routes: MCP_ROUTES })
    for (const tool of guarded) {
      expect(manifest.methods[`mcp:${tool}`]?.effect, tool).toBeUndefined()
      expect(allowance.routeFor(tool)?.plan, tool).toMatch(/^plan_/)
      expect(allowance.routeFor(tool)?.commit, tool).toMatch(/^commit_/)
    }
    expect(manifest.methods["mcp:users_id_block"]?.effect).toBeUndefined()
    expect(allowance.routeFor("users_id_block")).toBeUndefined()
  })

  test("every restored raw mutation keeps its stricter class for the MCP guard", async () => {
    const routed = new Set(Object.keys(MCP_ROUTES))
    const restored = Object.entries(manifest.methods).filter(([name, item]) => name.startsWith("mcp:") && item.class !== "read" && !routed.has(name.slice("mcp:".length)))
    expect(restored).toHaveLength(35)
    for (const [name, item] of restored) {
      expect(classifyMcpCall(name.slice("mcp:".length)), name).toEqual({ class: item.class })
    }
    const fixture = await createRegisterFixture({ signedGrants: false })
    try {
      for (const tool of ["media_upload", "create_lists", "schedule_call", "users_id_block", "chat_media_download"]) {
        const event: GuardEvent = {
          sessionID: "ses_act_fixture",
          agent: "build",
          action: toolAction("x-work", tool),
          resources: ["*"],
          effect: evaluate(rulesFor(manifest, "all", ["work"]), toolAction("x-work", tool), "*"),
          metadata: { input: {} },
        }
        await fixture.evaluate(event)
        expect(event.effect, tool).toBe("allow")
      }
    } finally {
      await fixture.dispose()
    }
    const askChanges = await createRegisterFixture({ access: "ask-changes", signedGrants: false })
    try {
      for (const tool of ["media_upload", "create_lists", "schedule_call", "users_id_block", "chat_media_download"]) {
        const event: GuardEvent = {
          sessionID: "ses_act_fixture",
          agent: "build",
          action: toolAction("x-work", tool),
          resources: ["*"],
          effect: "allow",
          metadata: { input: {} },
        }
        await askChanges.evaluate(event)
        expect(event.effect, tool).toBe("ask")
      }
    } finally {
      await askChanges.dispose()
    }
  })

  test("a direct raw write is allowed under all and asks under ask-changes; the commit's fresh inner call is allowed once; read-only denies", async () => {
    for (const level of ["all", "ask-changes"] as const) {
      const fixture = await createRegisterFixture({ ...(level === "all" ? {} : { access: level }), signedGrants: false })
      try {
        const action = toolAction("x-work", "create_posts")
        const event = (id?: string, effect: GuardEvent["effect"] = "ask"): GuardEvent => ({
          sessionID: "ses_act_fixture",
          agent: "build",
          action,
          resources: ["*"],
          effect,
          ...(id === undefined ? {} : { source: { type: "tool" as const, messageID: "msg_guard", id } }),
        })
        const expected = level === "all" ? "allow" : "ask"
        expect(evaluate(rulesFor(manifest, level, ["work"]), action, "*")).toBe(expected)
        const direct = event("call_outer", evaluate(rulesFor(manifest, level, ["work"]), action, "*"))
        await fixture.evaluate(direct)
        expect(direct.effect).toBe(expected)

        const release = fixture.allowance.dispatch("call_inner", action)
        const inner = event("call_inner")
        await fixture.evaluate(inner)
        expect(inner.effect).toBe("allow")
        release()
        const after = event("call_inner", expected)
        await fixture.evaluate(after)
        expect(after.effect).toBe(expected)

        const untouched: GuardEvent = {
          sessionID: "ses_act_fixture",
          agent: "build",
          action: toolAction("x-work", "users_id_block"),
          resources: ["*"],
          effect: "deny",
        }
        await fixture.evaluate(untouched)
        expect(untouched.effect).toBe("deny")
      } finally {
        await fixture.dispose()
      }
    }

    const readOnly = await createRegisterFixture({ access: "read-only", signedGrants: false })
    try {
      const blocked: GuardEvent = {
        sessionID: "ses_act_fixture",
        agent: "build",
        action: toolAction("x-work", "create_posts"),
        resources: ["*"],
        effect: "allow",
        source: { type: "tool" as const, messageID: "msg_guard", id: "call_ro" },
      }
      await readOnly.evaluate(blocked)
      expect(blocked.effect).toBe("deny")
    } finally {
      await readOnly.dispose()
    }
  })

  test("the provider runs a vendor call under a fresh call_<uuid> id and releases it afterwards", async () => {
    const allowance = createMcpActionAllowance({ plugin: manifest.plugin.name, aliases: ["work"], manifest, routes: MCP_ROUTES })
    const action = toolAction("x-work", "create_posts")
    const seen: string[] = []
    let permittedDuring = false
    const call = { signal: new AbortController().signal, sessionID: "ses_fixture", agent: "build", messageID: "msg_fixture", id: "call_outer", door: "codemode" }
    const executor: ToolExecutor = {
      id: "x-work_create_posts",
      async execute(_input, context) {
        const id = typeof context === "object" && context !== null && "id" in context ? String((context as { id: unknown }).id) : ""
        seen.push(id)
        permittedDuring = allowance.allows(id, action)
        return { content: [{ type: "text", text: JSON.stringify({ data: { id: "9901" } }) }] }
      },
    }
    const provider = createProvider({ tools: { list: async () => [executor] }, servers: async () => [{ name: "x-work", status: "connected" }] }, allowance)
    await provider.write("work", "create_posts", { text: "A post." }, call)
    expect(seen).toHaveLength(1)
    expect(seen[0]).toMatch(/^call_[0-9a-f-]{36}$/u)
    expect(seen[0]).not.toBe("call_outer")
    expect(permittedDuring).toBe(true)
    expect(allowance.allows(seen[0]!, action)).toBe(false)
  })
})

describe("with a host cost authority the real host executor still enforces raw denials", () => {
  test("a denied inner write refuses before the write and commits succeed when allowed", async () => {
    const action = manifest.actions.find((entry) => entry.id === "x.bookmark-add")!
    const previewRules: readonly PermissionRule[] = [
      { action: "*", resource: "*", effect: "deny" },
      { action: `x.${action.preview}`, resource: "*", effect: "allow" },
      { action: "x-work_get_users_me", resource: "*", effect: "allow" },
      { action: "x-work_create_users_bookmark", resource: "*", effect: "allow" },
    ]
    const deniedWriteRules: readonly PermissionRule[] = [
      { action: "*", resource: "*", effect: "deny" },
      { action: `x.${action.commit}`, resource: "*", effect: "allow" },
      { action: "x-work_get_users_me", resource: "*", effect: "allow" },
    ]
    const sessions: Record<string, readonly PermissionRule[]> = {
      ses_preview: previewRules,
      ses_denied_write: deniedWriteRules,
    }
    const ruleSet = (sessionID: string) => [...BASE_AGENT, ...(sessions[sessionID] ?? [])]
    const executed: string[] = []
    const executor = (id: string, answer: unknown, usage?: unknown): ToolExecutor => ({
      id,
      async execute(_input, context) {
        const sessionID = typeof context === "object" && context !== null && "sessionID" in context ? String((context as { sessionID: unknown }).sessionID) : ""
        if (evaluate(ruleSet(sessionID), id, "*") !== "allow") {
          throw Object.assign(new Error(`Permission denied: ${id}`), { _tag: "Permission.BlockedError", code: "PERMISSION_DENIED" })
        }
        executed.push(id)
        return { output: answer, ...(usage === undefined ? {} : { usage }) }
      },
    })
    const allowance = createMcpActionAllowance({ plugin: manifest.plugin.name, aliases: ["work"], manifest, routes: MCP_ROUTES })
    const provider = createProvider(
      {
        tools: {
          async list() {
            return [
              executor("x-work_get_users_me", { data: { id: "1001", username: "anawork" } }),
              executor("x-work_create_users_bookmark", { data: { bookmarked: true } }, { units: [{ per: "bookmark", count: 1 }] }),
            ]
          },
        },
        servers: async () => [{ name: "x-work", status: "connected" }],
      },
      allowance,
    )
    const plan = accountsOf(manifest, { accounts: { work: {} } })
    if (!plan.ok) throw new Error(plan.problems.join("; "))
    const handlers = createHandlers({
      manifest,
      version: "0.0.12",
      hostVersion: "2.6.7",
      profiles: plan.value.accounts,
      provider,
      observations: createObservations(),
      cost: SYNTHETIC_COST_AUTHORITY,
      maxCalls: 4,
      now: () => Date.parse("2026-11-25T12:00:00.000Z"),
      problems: () => [],
    })
    const call = (sessionID: string, extra: Record<string, unknown> = {}) => ({
      sessionID,
      agent: "build",
      messageID: "msg_fixture",
      id: "call_fixture",
      signal: new AbortController().signal,
      progress: async () => undefined,
      account: "work",
      bus: { name: "x", async emit() { return { ok: true as const } } } as never,
      unguardedAgents: async () => ({ ok: true as const, agents: [] }),
      door: "rpc" as const,
      traceparent: "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01",
      ...extra,
    })
    const preview = await handlers.plan_bookmark_add!.run({ post_id: "9201" }, call("ses_preview"))
    const planValue = { ...(preview as object), planId: "plan_unhosted_guard" }
    const denied = await refusalOf(handlers.commit_bookmark_add!.run({ planId: "plan_unhosted_guard" }, call("ses_denied_write", { plan: planValue })))
    expect(denied.code).toBe("PERMISSION_DENIED")
    expect(denied.what).toContain("before this refusal X reported 1 user; X's USD price for these units is unknown")
    expect(executed).toEqual(["x-work_get_users_me"])

    executed.length = 0
    await handlers.commit_bookmark_add!.run({ planId: "plan_unhosted_guard" }, call("ses_preview", { plan: planValue }))
    expect(executed).toEqual(["x-work_get_users_me", "x-work_create_users_bookmark"])
  })
})

describe("billed cost evidence on refusal", () => {
  test("a feed failure after the identity read reports the actual user cost once and never retries", async () => {
    const run = harness()
    let attempts = 0
    run.fake.page = async () => {
      attempts += 1
      throw new ProviderError("UNAVAILABLE", "the feed read failed", "Read status, then try again.")
    }
    const refused = await refusalOf(run.handlers.events_list!.run({ source: "mentions", since: SINCE }, run.call("work")))
    expect(refused.code).toBe("UNAVAILABLE")
    expect(refused.what).toContain("before this refusal X reported 1 user; X's USD price for these units is unknown")
    expect(refused.next).toContain("Do not retry this call automatically.")
    expect(attempts).toBe(1)
    expect(run.fake.calls.filter((entry) => entry.tool === "get_users_me")).toHaveLength(1)
    expect(run.fake.billed("work")).toEqual([{ account: "work", tool: "get_users_me", units: [{ per: "user", count: 1 }] }])
  })

  test("a second page refusal reports the units from the first page and identity read and does not retry", async () => {
    const run = harness({ maxCalls: 3 })
    const originalPage = run.fake.page.bind(run.fake)
    let attempts = 0
    run.fake.page = async (account, feed, input, call) => {
      attempts += 1
      if (attempts === 2) throw new ProviderError("UNAVAILABLE", "the second page failed", "Read status, then try again.")
      return originalPage(account, feed, input, call)
    }
    const refused = await refusalOf(run.handlers.events_list!.run({ source: "mentions", since: SINCE, limit: 1 }, run.call("work")))
    expect(refused.code).toBe("UNAVAILABLE")
    expect(refused.what).toContain("before this refusal X reported 1 post, 1 author, 1 user; X's USD price for these units is unknown")
    expect(refused.next).toContain("Do not retry this call automatically.")
    expect(attempts).toBe(2)
    expect(run.fake.calls.filter((entry) => entry.tool === "get_users_mentions")).toHaveLength(1)
  })

  test("a permission refusal after a billed read keeps its code and records the actual cost", async () => {
    const run = harness()
    let attempts = 0
    run.fake.page = async () => {
      attempts += 1
      throw Object.assign(new Error("Permission denied: x-work_get_users_mentions"), { _tag: "Permission.BlockedError", code: "PERMISSION_DENIED" })
    }
    const refused = await refusalOf(run.handlers.events_list!.run({ source: "mentions", since: SINCE }, run.call("work")))
    expect(refused.code).toBe("PERMISSION_DENIED")
    expect(refused.what).toContain("before this refusal X reported 1 user; X's USD price for these units is unknown")
    expect(refused.next).toContain("Do not retry this call automatically")
    expect(attempts).toBe(1)
  })

  test("a bookmark commit that fails after its identity read records that cost once and does not retry", async () => {
    const run = harness({ costAuthority: null })
    const preview = await run.handlers.plan_bookmark_add!.run({ post_id: "9201" }, run.call("work"))
    const plan = { ...(preview as object), planId: "plan_bookmark_cost_1" }
    let writes = 0
    run.fake.write = async (account, tool, input) => {
      writes += 1
      run.fake.calls.push({ account, tool, input })
      throw new ProviderError("UNAVAILABLE", "the connection closed after X accepted the write", "Read the status, then check whether the write happened before planning again.")
    }
    const refused = await refusalOf(run.handlers.commit_bookmark_add!.run({ planId: "plan_bookmark_cost_1" }, run.call("work", { plan })))
    expect(refused.code).toBe("UNAVAILABLE")
    expect(refused.what).toContain("before this refusal X reported 1 user; X's USD price for these units is unknown")
    expect(refused.next).toContain("Do not retry this call automatically.")
    expect(writes).toBe(1)
  })
})
