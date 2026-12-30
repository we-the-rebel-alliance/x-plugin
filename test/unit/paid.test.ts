// Paid X reads and commits: metered declarations with no invented price, structured preview bounds, host pricing
// provenance, finite read units, revalidation against the current ceiling, measured-usage settlement and uncertain
// post-dispatch evidence. Every provider and authority here is local and synthetic; production wires neither.
import { describe, expect, test } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { settleReadCounts, type CostAuthority, type CostRequest } from "../../src/handlers/paid.js"
import { manifest } from "../../src/manifest.js"
import type { PostsPage } from "../../src/provider/parse.js"
import { harness } from "../support/handlers.js"
import { SYNTHETIC_BOUND, SYNTHETIC_CEILING, SYNTHETIC_PRICE, syntheticCostAuthority } from "../support/paid.js"
import { createRegisterFixture } from "../support/register-host.js"

const root = fileURLToPath(new URL("../..", import.meta.url))
const SINCE = "2026-11-01T00:00:00.000Z"
const CONVERSATION = "g1w2x3y4z5"
const MESSAGE = "message_test_1"
const ARTICLE = { blocks: [{ key: "block_one", text: "Why evals matter.", type: "unstyled" }], entities: [] }

const ACTION_INPUT: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {
  "x.post-create": { text: "A release note." },
  "x.chat-send": { conversation_id: CONVERSATION, message_id: MESSAGE, text: "The rollout is on." },
  "x.bookmark-add": { post_id: "9201" },
  "x.bookmark-remove": { post_id: "9101" },
  "x.chat-read": { conversation_id: CONVERSATION },
  "x.chat-archive": { conversation_id: CONVERSATION },
  "x.article-draft": { title: "Why evals matter", content_state: ARTICLE },
  "x.post-reply": { text: "A reply.", reply_to: "9101" },
  "x.post-quote": { text: "A quote.", quote: "9101" },
  "x.post-edit": { text: "An edit.", edit_previous_post_id: "9101" },
  "x.chat-unread": { conversation_id: CONVERSATION },
  "x.chat-unarchive": { conversation_id: CONVERSATION },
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

const quote = (overrides: Record<string, unknown> = {}) => ({
  bound: { usd_micros: SYNTHETIC_BOUND },
  ceiling: { usd_micros: SYNTHETIC_CEILING },
  price: SYNTHETIC_PRICE,
  ...overrides,
})

describe("pricing provenance and source declarations", () => {
  test("the fixture records documented X API pricing and timeline limits while sources stay metered", () => {
    const fixture = JSON.parse(readFileSync(join(root, "fixtures", "pricing.json"), "utf8")) as {
      readonly provider: string
      readonly status: string
      readonly source: string
      readonly timelineLimitsSource: string
      readonly retrieved: string
      readonly revision: string
      readonly homeTimelineLimits: { readonly maxPosts: number; readonly maxAgeDays: number }
      readonly sources: readonly string[]
    }
    expect(fixture.provider).toBe("x")
    expect(fixture.status).toBe("documented")
    expect(fixture.source).toBe("https://docs.x.com/x-api/getting-started/pricing")
    expect(fixture.timelineLimitsSource).toBe("https://docs.x.com/x-api/posts/timelines/introduction")
    expect(fixture.retrieved).toBe("2026-12-27")
    expect(fixture.revision).toBe("2026-12-27")
    expect(fixture.homeTimelineLimits).toEqual({ maxPosts: 3200, maxAgeDays: 7 })
    expect(fixture.sources).toEqual(manifest.sources.map((source) => source.id))
    for (const source of manifest.sources) expect(source.cost).toEqual({ class: "metered" })
    expect(manifest.plugin.summary).not.toMatch(/\$0\.|known rates|published rates/)
    expect(manifest.plugin.summary).toContain("$8-$12")
  })

  test("host quote provenance must be an https source with a real retrieval date and revision", async () => {
    const credentialed = new URL(SYNTHETIC_PRICE.source)
    credentialed.username = "user"
    const bad = [
      { bound: { usd_micros: SYNTHETIC_BOUND }, ceiling: { usd_micros: SYNTHETIC_CEILING } },
      quote({ price: { ...SYNTHETIC_PRICE, source: "http://pricing.invalid/x-fixture" } }),
      quote({ price: { ...SYNTHETIC_PRICE, source: credentialed.href } }),
      quote({ price: { ...SYNTHETIC_PRICE, retrieved: "2026-02-30" } }),
      quote({ price: { ...SYNTHETIC_PRICE, retrieved: "2027-01-01" } }),
      quote({ price: { ...SYNTHETIC_PRICE, revision: "" } }),
      quote({ bound: { usd: 0.0000001 } }),
      quote({ bound: { usd_micros: 0 } }),
      quote({ bound: { usd_micros: 300_000 }, ceiling: { usd_micros: 200_000 } }),
      quote({ note: "extra host proof" }),
    ]
    for (const answer of bad) {
      const run = harness({ costAuthority: syntheticCostAuthority({ quote: () => answer }) })
      const refused = await refusalOf(run.handlers.probe!.run({ source: "mentions" }, run.call("work")))
      expect(refused.code, JSON.stringify(answer)).toBe("BUDGET_EXCEEDED")
      expect(run.fake.calls).toEqual([])
    }
  })

  test("exact USD prices convert to safe integer microdollars in the preview bound", async () => {
    const authority = syntheticCostAuthority({
      quote: () => quote({ bound: { usd: 0.015 }, ceiling: { usd: 5 } }),
    })
    const run = harness({ costAuthority: authority })
    const preview = (await run.handlers.plan_post_create!.run({ text: "A release note." }, run.call("work"))) as {
      cost: { usd_micros: number }
    }
    expect(preview.cost).toEqual({ usd_micros: 15_000 })
    expect(run.fake.calls).toEqual([])
  })
})

describe("unknown prices and free branches", () => {
  test("previews without a cost authority disclose the unknown vendor unit and never spend", async () => {
    const run = harness({ costAuthority: null })
    for (const action of manifest.actions.filter((entry) => entry.id !== "x.revoke")) {
      const input = ACTION_INPUT[action.id]!
      const preview = (await run.handlers[action.preview]!.run(input, run.call("work"))) as {
        cost: { kind?: string; unit?: string; limit?: number; note?: string; usd_micros?: number }
      }
      expect(preview.cost.kind, action.id).toBe("unknown")
      expect(["calls", "posts"], action.id).toContain(preview.cost.unit)
      expect(preview.cost.limit, action.id).toBeGreaterThan(0)
      expect(preview.cost.note, action.id).toContain("USD price")
      expect(preview.cost.usd_micros, action.id).toBeUndefined()
    }
    expect(run.fake.calls).toEqual([])
  })

  test("status, local revoke, previews and an empty accounts_list remain available without route or cost authority", async () => {
    const run = harness({ costAuthority: null })
    const status = (await run.handlers.status!.run({}, run.call())) as { name: string }
    expect(status.name).toBe("x")
    const revokePreview = (await run.handlers.plan_revoke!.run({}, run.call("work"))) as { cost: unknown }
    expect(revokePreview.cost).toEqual({ class: "free" })
    const revoked = await run.handlers.revoke!.run({}, run.call("work", { plan: { ...(revokePreview as object), planId: "plan_free_revoke" } }))
    expect(revoked).toEqual({ output: { account: "work", revoked: true }, trust: "untrusted" })
    run.fake.setServers([
      { name: "x-work", status: "needs_auth", error: "signed out" },
      { name: "x-personal", status: "disabled" },
    ])
    const empty = await run.handlers.accounts_list!.run({}, run.call("work"))
    expect(empty).toEqual({ accounts: [], cost: { units: [] }, trust: "untrusted" })
    expect(run.fake.calls).toEqual([])
  })
})

describe("bounded paid reads", () => {
  test("paid reads run without a host cost authority and report measured units only", async () => {
    const run = harness({ costAuthority: null })
    for (const [method, input] of [
      ["probe", {}],
      ["events_list", { source: "mentions", since: SINCE }],
      ["dms_inbox", { source: "dms" }],
      ["accounts_list", {}],
    ] as const) {
      const answer = (await run.handlers[method]!.run(input, run.call("work"))) as { cost: { units?: unknown; usd_micros?: unknown } }
      expect(Array.isArray(answer.cost.units), method).toBe(true)
      expect(answer.cost.usd_micros, method).toBeUndefined()
    }
    expect(run.fake.calls.length).toBeGreaterThan(0)
  })

  test("each paid read asks the exact route with a finite unit bound at preflight and dispatch", async () => {
    const seen: CostRequest[] = []
    const authority: CostAuthority = syntheticCostAuthority({
      quote(request) {
        seen.push(request)
        return quote()
      },
    })
    const run = harness({ costAuthority: authority, maxCalls: 3, accounts: { work: {}, personal: {} } })
    await run.handlers.probe!.run({ source: "mentions" }, run.call("work"))
    await run.handlers.events_list!.run({ source: "mentions", since: SINCE }, run.call("work"))
    await run.handlers.dms_inbox!.run({ source: "dms" }, run.call("work"))
    await run.handlers.accounts_list!.run({}, run.call("work"))
    const forMethod = (method: string) => seen.filter((entry) => entry.method === method)
    expect(forMethod("probe").map((entry) => entry.units)).toEqual([
      [{ per: "user", count: 1 }],
      [{ per: "user", count: 1 }],
    ])
    expect(forMethod("events_list")[0]?.units).toEqual([
      { per: "user", count: 1 },
      { per: "post", count: 200 },
      { per: "author", count: 200 },
    ])
    expect(forMethod("events_list")[0]?.targets).toEqual([
      { account: "work", tools: ["get_users_me", "get_users_mentions"] },
    ])
    expect(forMethod("dms_inbox")[0]?.units).toEqual([{ per: "conversation", count: 25 }])
    expect(forMethod("accounts_list")[0]?.units).toEqual([{ per: "user", count: 2 }])
    for (const entry of seen) expect(["preflight", "dispatch"]).toContain(entry.checkpoint)
    for (const method of ["probe", "events_list", "dms_inbox", "accounts_list"]) {
      expect(forMethod(method).map((entry) => entry.checkpoint)).toEqual(["preflight", "dispatch"])
      expect(forMethod(method)[1]?.approved).toEqual({ usd_micros: SYNTHETIC_BOUND })
    }
  })

  test("a changed bound, changed provenance or dropped ceiling at dispatch refuses before any provider call", async () => {
    const cases: readonly [string, Record<string, unknown>, string][] = [
      [
        "bound rose",
        { bound: { usd_micros: SYNTHETIC_BOUND + 1 }, ceiling: { usd_micros: SYNTHETIC_CEILING }, price: SYNTHETIC_PRICE },
        "rose from",
      ],
      [
        "ceiling dropped",
        { bound: { usd_micros: SYNTHETIC_BOUND }, ceiling: { usd_micros: SYNTHETIC_BOUND - 1 }, price: SYNTHETIC_PRICE },
        "exceeds the current ceiling",
      ],
      [
        "provenance changed",
        { bound: { usd_micros: SYNTHETIC_BOUND }, ceiling: { usd_micros: SYNTHETIC_CEILING }, price: { ...SYNTHETIC_PRICE, revision: "fixture-2" } },
        "price provenance changed",
      ],
    ]
    for (const [name, dispatch, text] of cases) {
      const authority = syntheticCostAuthority({
        quote(request) {
          return request.checkpoint === "dispatch" ? dispatch : quote()
        },
      })
      const run = harness({ costAuthority: authority })
      const refused = await refusalOf(run.handlers.probe!.run({ source: "mentions" }, run.call("work")))
      expect(refused.code, name).toBe("BUDGET_EXCEEDED")
      expect(refused.what, name).toContain(text)
      expect(run.fake.calls, name).toEqual([])
    }
  })

  test("commit revalidation refuses a higher bound or lower ceiling before the bookmark identity read", async () => {
    for (const [name, current, text] of [
      ["bound rose", quote({ bound: { usd_micros: SYNTHETIC_BOUND + 1 } }), "exceeds the approved plan bound"],
      ["ceiling dropped", quote({ ceiling: { usd_micros: SYNTHETIC_BOUND - 1 } }), "exceeds the current ceiling"],
    ] as const) {
      const authority = syntheticCostAuthority({
        quote(request) {
          return request.checkpoint === "preview" ? quote() : current
        },
      })
      const run = harness({ costAuthority: authority })
      const preview = await run.handlers.plan_bookmark_add!.run({ post_id: "9201" }, run.call("work"))
      const plan = { ...(preview as object), planId: "plan_revalidate_paid" }
      const refused = await refusalOf(run.handlers.commit_bookmark_add!.run({ planId: "plan_revalidate_paid" }, run.call("work", { plan })))
      expect(refused.code, name).toBe("BUDGET_EXCEEDED")
      expect(refused.what, name).toContain(text)
      expect(run.fake.calls, name).toEqual([])
    }
  })

  test("a quote that fails or denies at preview refuses the preview and spends nothing", async () => {
    for (const authority of [
      syntheticCostAuthority({ quote: () => false }),
      syntheticCostAuthority({ quote: () => Promise.reject(new Error("the host cost authority is offline")) }),
      syntheticCostAuthority({ quote: () => ({ bound: { usd_micros: 1 } }) }),
    ]) {
      const run = harness({ costAuthority: authority })
      const refused = await refusalOf(run.handlers.plan_chat_send!.run({ conversation_id: CONVERSATION, message_id: MESSAGE, text: "Hello." }, run.call("work")))
      expect(refused.code).toBe("BUDGET_EXCEEDED")
      expect(run.fake.calls).toEqual([])
    }
  })

  test("read answer cost reports measured units only, never a zero-dollar or invented USD placeholder", async () => {
    const run = harness()
    const page = (await run.handlers.events_list!.run({ source: "mentions", since: SINCE }, run.call("work"))) as { cost: Record<string, unknown> }
    expect(page.cost).toEqual({ units: [{ per: "post", count: 2 }, { per: "author", count: 2 }, { per: "user", count: 1 }] })
    expect(page.cost["usd"]).toBeUndefined()
    expect(page.cost["usd_micros"]).toBeUndefined()
    const snapshot = (await run.handlers.dms_inbox!.run({ source: "dms" }, run.call("work"))) as { cost: Record<string, unknown> }
    expect(snapshot.cost).toEqual({ units: [{ per: "conversation", count: 2 }] })
    expect(snapshot.cost["usd"]).toBeUndefined()
    expect(snapshot.cost["usd_micros"]).toBeUndefined()
  })
})

describe("measured usage and uncertain outcomes", () => {
  test("a commit success reports measured units when the provider reports them and emits its nudges", async () => {
    const run = harness()
    const original = run.fake.write.bind(run.fake)
    run.fake.write = async (account, tool, input, call) => {
      const result = await original(account, tool, input, call)
      return { content: result.content, usage: { units: [{ per: "post", count: 1 }] } }
    }
    const preview = await run.handlers.plan_post_create!.run({ text: "A measured post." }, run.call("work"))
    const commit = (await run.handlers.commit_post_create!.run(
      { planId: "plan_measured_post" },
      run.call("work", { plan: { ...(preview as object), planId: "plan_measured_post" } }),
    )) as { output: { cost?: unknown } }
    expect(commit.output.cost).toEqual({ units: [{ per: "post", count: 1 }] })
    expect(run.sent.map((item) => (item.data as { capability: string }).capability)).toEqual(["x.mentions", "x.timeline"])
  })

  test("a commit without a USD bound succeeds when MCP omits usage and returns the post id", async () => {
    const run = harness({ costAuthority: null })
    const preview = await run.handlers.plan_post_create!.run({ text: "An unmeasured post." }, run.call("work"))
    const commit = (await run.handlers.commit_post_create!.run(
      { planId: "plan_unbounded_post" },
      run.call("work", { plan: { ...(preview as object), planId: "plan_unbounded_post" } }),
    )) as { output: { id?: string; cost?: unknown } }
    expect(commit.output.id).toBe("9901")
    expect(commit.output.cost).toBeUndefined()
    expect(run.fake.state("work").posts).toEqual([{ id: "9901", text: "An unmeasured post." }])
    expect(run.sent.map((item) => (item.data as { capability: string }).capability)).toEqual(["x.mentions", "x.timeline"])
  })

  test("missing, malformed or contradictory post-dispatch usage is uncertain, keeps state and never retries", async () => {
    const variants: readonly [string, unknown, string][] = [
      ["missing", undefined, "UNAVAILABLE"],
      ["empty", {}, "UNAVAILABLE"],
      ["negative count", { units: [{ per: "post", count: -1 }] }, "UNAVAILABLE"],
      ["wrong unit", { units: [{ per: "operation", count: 1 }] }, "UNAVAILABLE"],
      ["wrong count", { units: [{ per: "post", count: 2 }] }, "UNAVAILABLE"],
      ["over bound", { units: [{ per: "post", count: 1 }], usd_micros: SYNTHETIC_BOUND + 1 }, "BUDGET_EXCEEDED"],
      ["zero charge", { units: [{ per: "post", count: 1 }], usd_micros: 0 }, "UNAVAILABLE"],
    ]
    for (const [name, usage, code] of variants) {
      const run = harness()
      const preview = await run.handlers.plan_post_create!.run({ text: "An uncertain post." }, run.call("work"))
      const original = run.fake.write.bind(run.fake)
      run.fake.write = async (account, tool, input, call) => {
        const result = await original(account, tool, input, call)
        return { content: result.content, ...(usage === undefined ? {} : { usage }) }
      }
      const refused = await refusalOf(run.handlers.commit_post_create!.run(
        { planId: "plan_uncertain_post" },
        run.call("work", { plan: { ...(preview as object), planId: "plan_uncertain_post" } }),
      ))
      expect(refused.code, name).toBe(code)
      expect(refused.what, name).toContain("outcome is uncertain")
      expect(refused.next, name).toContain("Do not retry")
      expect(run.fake.calls.filter((entry) => entry.tool === "create_posts"), name).toHaveLength(1)
      expect(run.fake.state("work").posts, name).toHaveLength(1)
      expect(run.sent, name).toEqual([])
    }
  })

  test("a generated post with a link uses the same host-verified upper bound and never invents a link rate", async () => {
    const run = harness({ costAuthority: syntheticCostAuthority({ quote: () => quote({ bound: { usd_micros: 200_000 } }) }) })
    const preview = (await run.handlers.plan_post_create!.run({ text: "Read https://example.test/runbook" }, run.call("work"))) as {
      cost: { usd_micros: number }
    }
    expect(preview.cost).toEqual({ usd_micros: 200_000 })
  })

  test("invalid or over-bound read usage after dispatch is uncertain and does not retry or advance the cursor", async () => {
    const bad: readonly [string, () => PostsPage, string][] = [
      ["invalid count", () => ({ posts: [], posts_read: Number.NaN, authors_read: 0 }), "UNAVAILABLE"],
      ["over bound", () => ({ posts: [], posts_read: 999, authors_read: 0 }), "BUDGET_EXCEEDED"],
    ]
    for (const [name, page, code] of bad) {
      const run = harness({ maxCalls: 2 })
      let attempts = 0
      run.fake.page = async () => {
        attempts += 1
        return page()
      }
      const refused = await refusalOf(run.handlers.events_list!.run({ source: "mentions", since: SINCE }, run.call("work")))
      expect(refused.code, name).toBe(code)
      expect(refused.what, name).toContain("outcome is uncertain")
      expect(refused.next, name).toContain("Do not retry")
      expect(attempts, name).toBe(1)
    }

    const overProbe = harness()
    overProbe.fake.me = async (account) => {
      overProbe.fake.calls.push({ account, tool: "get_users_me", input: {} })
      return { user: { id: "1001", username: "anawork" }, cost: { posts: 0, authors: 0, users: 2 } }
    }
    const refusedProbe = await refusalOf(overProbe.handlers.probe!.run({ source: "mentions" }, overProbe.call("work")))
    expect(refusedProbe.code).toBe("BUDGET_EXCEEDED")
    expect(refusedProbe.what).toContain("outcome is uncertain")
  })

  test("probe and dms_inbox reject positive measured units absent from the planned bound as uncertain", async () => {
    const run = harness()
    run.fake.me = async (account) => {
      run.fake.calls.push({ account, tool: "get_users_me", input: {} })
      return { user: { id: "1001", username: "anawork" }, cost: { posts: 1, authors: 0, users: 1 } }
    }
    const probeRefused = await refusalOf(run.handlers.probe!.run({ source: "mentions" }, run.call("work")))
    expect(probeRefused.code).toBe("BUDGET_EXCEEDED")
    expect(probeRefused.what).toContain("outcome is uncertain")
    expect(probeRefused.what).toContain("measured post usage 1 exceeds the authorised bound 0")
    expect(probeRefused.next).toContain("Do not retry")
    expect(run.fake.calls).toHaveLength(1)

    let refused: unknown
    try {
      settleReadCounts(
        { posts: 0, authors: 0, users: 1, conversations: 2, trends: 0, lists: 0 },
        [{ per: "conversation", count: 25 }],
        "dms_inbox",
      )
    } catch (error) {
      refused = error
    }
    expect(refused).toMatchObject({
      refusal: {
        code: "BUDGET_EXCEEDED",
        what: expect.stringContaining("measured user usage 1 exceeds the authorised bound 0"),
        next: expect.stringContaining("Do not retry"),
      },
    })

    const overDms = harness()
    overDms.fake.conversations = async (account) => {
      overDms.fake.calls.push({ account, tool: "get_chat_conversations", input: {} })
      return { conversations: [], conversations_read: 26 }
    }
    const dmsRefused = await refusalOf(overDms.handlers.dms_inbox!.run({ source: "dms" }, overDms.call("work")))
    expect(dmsRefused.code).toBe("BUDGET_EXCEEDED")
    expect(dmsRefused.what).toContain("outcome is uncertain")
    expect(dmsRefused.what).toContain("measured conversation usage 26 exceeds the authorised bound 25")
    expect(dmsRefused.next).toContain("Do not retry")
  })

  test("a register commit whose provider omits usage leaves the plan used and never calls X again", async () => {
    const fixture = await createRegisterFixture()
    try {
      const preview = await fixture.runAction("x.post-create", "preview", { input: { text: "An unmeasured post." } })
      expect(preview.ok).toBe(true)
      if (!preview.ok || preview.phase !== "preview") return
      const original = fixture.fake.write.bind(fixture.fake)
      fixture.fake.write = async (account, tool, input, call) => {
        const result = await original(account, tool, input, call)
        return { content: result.content }
      }
      const planId = preview.preview.planId
      const token = fixture.signCommit({ action: "x.post-create", method: "commit_post_create", account: "work", planId })
      const first = await fixture.callRpc("commit_post_create", { planId }, { grant: token, consumer: "consumer:fixture" })
      expect(first.ok).toBe(false)
      if (!first.ok) {
        expect(first.code).toBe("UNAVAILABLE")
        expect(first.message).toContain("outcome could not be confirmed")
      }
      expect(fixture.fake.calls.filter((entry) => entry.tool === "create_posts")).toHaveLength(1)
      const replay = fixture.signCommit({ action: "x.post-create", method: "commit_post_create", account: "work", planId })
      const second = await fixture.callRpc("commit_post_create", { planId }, { grant: replay, consumer: "consumer:fixture" })
      expect(second.ok).toBe(false)
      if (!second.ok) expect(second.code).toBe("PLAN_USED")
      expect(fixture.fake.calls.filter((entry) => entry.tool === "create_posts")).toHaveLength(1)
    } finally {
      await fixture.dispose()
    }
  })
})
