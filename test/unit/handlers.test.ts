// The plugin's own handlers against the synthetic X: the three feeds, the cursor's account binding, the probe, and
// status with a refused credential and with an agent list that cannot be read.
import { describe, expect, test } from "vitest"
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { VERSION } from "../../src/manifest.js"
import { harness } from "../support/handlers.js"
import { createRegisterFixture } from "../support/register-host.js"

const SINCE = "2026-11-01T00:00:00.000Z"

interface AccountEvent {
  readonly type: string
  readonly source: string
  readonly traceparent?: string
  readonly tracestate?: string
  readonly data: Readonly<Record<string, unknown>>
}

/** The account events the plugin appended to its log after byte `from`. */
function accountEvents(from: number): AccountEvent[] {
  const path = join(process.env["XDG_DATA_HOME"]!, "opencode", "plugin-data", "x", "events.jsonl")
  if (!existsSync(path)) return []
  return readFileSync(path, "utf8")
    .slice(from)
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => JSON.parse(line) as AccountEvent)
}

function logLength(): number {
  const path = join(process.env["XDG_DATA_HOME"]!, "opencode", "plugin-data", "x", "events.jsonl")
  return existsSync(path) ? readFileSync(path, "utf8").length : 0
}

describe("events_list", () => {
  test("lists mentions oldest first with both billed units", async () => {
    const { handlers, call } = harness()
    const page = (await handlers.events_list!.run({ source: "mentions", since: SINCE }, call("work"))) as {
      source: string
      account: string
      owner: { id: string; label: string }
      events: { external_id: string; kind: string; title: string; url: string; hash: string }[]
      more: boolean
      trust: string
      cost: { units: { per: string; count: number }[] }
    }
    expect(page.source).toBe("mentions")
    expect(page.account).toBe("work")
    expect(page.owner).toEqual({ id: "x:@anawork", label: "@AnaWork" })
    expect(page.events.map((event) => event.external_id)).toEqual(["9001", "9002"])
    expect(page.events[0]!.kind).toBe("message")
    expect(page.events[0]!.url).toBe("https://x.com/i/status/9001")
    expect(page.trust).toBe("untrusted")
    expect(page.more).toBe(false)
    expect(page.cost.units).toEqual([
      { per: "post", count: 2 },
      { per: "author", count: 2 },
      { per: "user", count: 1 },
    ])
  })

  test("lists bookmarks with the bookmark unit and the first-listing start", async () => {
    const { handlers, call } = harness()
    const page = (await handlers.events_list!.run({ source: "bookmarks", since: SINCE }, call("work"))) as {
      events: { external_id: string; kind: string; labels: string[] }[]
      cost: { units: { per: string; count: number }[] }
    }
    expect(page.events.map((event) => event.external_id)).toEqual(["bookmark:9101"])
    expect(page.events[0]!.kind).toBe("bookmark")
    expect(page.events[0]!.labels).toEqual(["bookmark"])
    expect(page.cost.units).toEqual([
      { per: "post", count: 1 },
      { per: "author", count: 1 },
      { per: "user", count: 1 },
    ])
  })

  test("the personal account reads its own page", async () => {
    const { handlers, call } = harness()
    const page = (await handlers.events_list!.run({ source: "timeline", since: SINCE }, call("personal"))) as {
      account: string
      owner: { id: string }
      events: { external_id: string }[]
      gap?: { reason: string; since: string }
    }
    expect(page.account).toBe("personal")
    expect(page.owner.id).toBe("x:@anapersonal")
    expect(page.events.map((event) => event.external_id)).toEqual([])
    expect(page.gap).toEqual({ reason: "expired", since: SINCE })
  })

  test("refuses a cursor issued to another account", async () => {
    const { handlers, call } = harness()
    const page = (await handlers.events_list!.run({ source: "mentions", since: SINCE }, call("work"))) as { cursor: string }
    const crossed = await handlers.events_list!.run({ source: "mentions", cursor: page.cursor }, call("personal")).catch((error: unknown) => error)
    expect(crossed).toMatchObject({ refusal: { code: "CURSOR_INVALID" } })
    expect((crossed as { message: string }).message).toContain("Next step: ")
  })

  test("refuses a source it does not serve", async () => {
    const { handlers, call } = harness()
    const refused = await handlers.events_list!.run({ source: "messages" }, call("work")).catch((error: unknown) => error)
    expect(refused).toMatchObject({ refusal: { code: "SOURCE_UNKNOWN" } })
  })

  test("a cursor from one feed is refused by another", async () => {
    const { handlers, call } = harness()
    const page = (await handlers.events_list!.run({ source: "mentions", since: SINCE }, call("work"))) as { cursor: string }
    const refused = await handlers.events_list!.run({ source: "bookmarks", cursor: page.cursor }, call("work")).catch((error: unknown) => error)
    expect(refused).toMatchObject({ refusal: { code: "CURSOR_INVALID" } })
  })

  test("a source with no scope accepts only whole-source reads and refuses every scope or out-of-bounds limit", async () => {
    const { handlers, fake, call } = harness()
    const before = fake.calls.length
    for (const input of [{ source: "mentions", scope: {} }, { source: "timeline", scope: { labels: ["work"] } }, { source: "mentions", limit: 0 }, { source: "mentions", limit: 501 }]) {
      const refused = await handlers.events_list!.run(input, call("work")).catch((error: unknown) => error)
      expect(refused, JSON.stringify(input)).toMatchObject({ refusal: { code: "INPUT_INVALID" } })
    }
    expect(fake.calls.length).toBe(before)
  })

  test("reusing a cursor is safe: it lists only what follows, reuses cached me, and never duplicates an event", async () => {
    const { handlers, fake, call } = harness()
    const first = (await handlers.events_list!.run({ source: "mentions", since: SINCE }, call("work"))) as { events: { external_id: string }[]; cursor: string; cost: { units: { per: string; count: number }[] } }
    expect(first.events.map((event) => event.external_id)).toEqual(["9001", "9002"])
    expect(first.cost.units).toContainEqual({ per: "user", count: 1 })
    const beforeMe = fake.calls.filter((entry) => entry.tool === "get_users_me").length
    const before = fake.calls.length
    const again = (await handlers.events_list!.run({ source: "mentions", cursor: first.cursor }, call("work"))) as { events: unknown[]; cost: { units: { per: string; count: number }[] } }
    expect(again.events).toEqual([])
    expect(again.cost.units.some((entry) => entry.per === "user")).toBe(false)
    expect(fake.calls.filter((entry) => entry.tool === "get_users_me").length).toBe(beforeMe)
    expect(fake.calls.length).toBeGreaterThan(before)
  })
})

describe("probe", () => {
  test("reads the owner with one billed user read and no content", async () => {
    const { handlers, fake, call } = harness()
    const before = fake.calls.length
    const answer = (await handlers.probe!.run({ source: "mentions" }, call("work"))) as {
      source: string
      account: string
      owner: { id: string; label: string }
      cost: { units: { per: string; count: number }[] }
      trust: string
    }
    expect(answer).toEqual({
      source: "mentions",
      account: "work",
      owner: { id: "x:@anawork", label: "@AnaWork" },
      cost: { units: [{ per: "user", count: 1 }] },
      trust: "untrusted",
    })
    expect(fake.calls.slice(before)).toEqual([{ account: "work", tool: "get_users_me", input: {} }])
  })

  test("answers the source it was asked about", async () => {
    const { handlers, call } = harness()
    const answer = (await handlers.probe!.run({ source: "timeline" }, call("personal"))) as { source: string; account: string }
    expect(answer.source).toBe("timeline")
    expect(answer.account).toBe("personal")
  })
})

describe("trends_list and lists_list", () => {
  test("trends_list answers a list snapshot with measured trend units and default WOEID 1", async () => {
    const { handlers, fake, call } = harness()
    const before = fake.calls.length
    const answer = (await handlers.trends_list!.run({ source: "trends" }, call("work"))) as {
      account: string
      data: { editable: boolean; items: { id: string; text: string; note?: string }[] }
      asOf: string
      cost: { units: { per: string; count: number }[] }
      trust: string
    }
    expect(answer.account).toBe("work")
    expect(answer.data.editable).toBe(false)
    expect(answer.data.items.map((item) => item.text)).toEqual(["ReleaseDay", "OpenSource", "FixtureTrend"])
    expect(answer.cost.units).toEqual([{ per: "trend", count: 3 }])
    expect(answer.trust).toBe("untrusted")
    expect(fake.calls.slice(before)).toEqual([{ account: "work", tool: "get_trends_by_woeid", input: { woeid: 1 } }])
    expect(fake.billed("work").at(-1)).toEqual({ account: "work", tool: "get_trends_by_woeid", units: [{ per: "trend", count: 3 }] })
  })

  test("trends_list passes a chosen WOEID and refuses bad input before calling X", async () => {
    const { handlers, fake, call } = harness()
    const before = fake.calls.length
    for (const input of [{ source: "mentions" }, { source: "trends", woeid: 0 }, { source: "trends", woeid: 1.5 }, { source: "trends", cursor: "x" }]) {
      const refused = await handlers.trends_list!.run(input, call("work")).catch((error: unknown) => error)
      expect(refused, JSON.stringify(input)).toMatchObject({ refusal: { code: "INPUT_INVALID" } })
    }
    expect(fake.calls.length).toBe(before)
    const chosen = (await handlers.trends_list!.run({ source: "trends", woeid: 23424977 }, call("work"))) as { data: { items: { text: string }[] } }
    expect(chosen.data.items.map((item) => item.text)).toEqual(["TrendFor23424977"])
    expect(fake.calls.at(-1)).toEqual({ account: "work", tool: "get_trends_by_woeid", input: { woeid: 23424977 } })
  })

  test("lists_list answers the account's owned lists with measured user and list units", async () => {
    const { handlers, fake, call } = harness()
    const before = fake.calls.length
    const answer = (await handlers.lists_list!.run({ source: "lists" }, call("work"))) as {
      account: string
      data: { editable: boolean; items: { id: string; text: string; note?: string }[] }
      cost: { units: { per: string; count: number }[] }
      trust: string
    }
    expect(answer.account).toBe("work")
    expect(answer.data.editable).toBe(false)
    expect(answer.data.items).toEqual([
      { id: "900001", text: "Release tracking", note: "Posts about the release train." },
      { id: "900002", text: "Private research", note: "Not shared yet." },
    ])
    expect(answer.cost.units).toEqual([
      { per: "user", count: 1 },
      { per: "list", count: 2 },
    ])
    expect(fake.calls.slice(before)).toEqual([
      { account: "work", tool: "get_users_me", input: {} },
      { account: "work", tool: "get_users_owned_lists", input: { id: "1001", max_results: 100 } },
    ])
  })

  test("lists_list reads the personal alias's own lists and refuses extra input", async () => {
    const { handlers, fake, call } = harness()
    const before = fake.calls.length
    for (const input of [{ source: "trends" }, { source: "lists", cursor: "x" }, { source: "lists", limit: 1 }]) {
      const refused = await handlers.lists_list!.run(input, call("work")).catch((error: unknown) => error)
      expect(refused, JSON.stringify(input)).toMatchObject({ refusal: { code: "INPUT_INVALID" } })
    }
    expect(fake.calls.length).toBe(before)
    const answer = (await handlers.lists_list!.run({ source: "lists" }, call("personal"))) as { data: { items: { text: string }[] } }
    expect(answer.data.items.map((item) => item.text)).toEqual(["Weekend reading"])
  })
})

describe("status", () => {
  test("lists both aliases with their owners and no X read", async () => {
    const { handlers, fake, call } = harness()
    for (const account of ["work", "personal"]) await handlers.probe!.run({}, call(account))
    const before = fake.calls.length
    const answer = (await handlers.status!.run({}, call())) as {
      name: string
      version: string
      host: { version: string; range: string; tested: string[] }
      state: string
      accounts: { alias: string; state: string; owner?: { id: string } }[]
      unguardedAgents: string[]
      nextStep: string | null
    }
    expect(fake.calls.length).toBe(before)
    expect(answer.name).toBe("x")
    expect(answer.version).toBe("0.0.11")
    expect(answer.host).toEqual({ version: "2.6.7", range: "2.6.7", tested: [], note: "OpenCode 2.6.7 is the supported target for x, and has not been recorded as tested yet." })
    expect(answer.state).toBe("ready")
    expect(answer.accounts.map((account) => [account.alias, account.state, account.owner?.id])).toEqual([
      ["work", "ready", "x:@anawork"],
      ["personal", "ready", "x:@anapersonal"],
    ])
    expect(answer.unguardedAgents).toEqual([])
    expect(answer.nextStep).toBeNull()
  })

  test("a pending server is reported as still connecting and writes no account event", async () => {
    const from = logLength()
    const { handlers, fake, call } = harness()
    fake.setServers([
      { name: "x", status: "connected" },
      { name: "x-work", status: "pending" },
      { name: "x-personal", status: "pending" },
    ])
    const answer = (await handlers.status!.run({}, call())) as {
      state: string
      accounts: { alias: string; state: string; reason?: string }[]
      nextStep: string | null
    }
    expect(answer.state).toBe("error")
    expect(answer.nextStep).toBe("the server is still connecting")
    expect(answer.accounts.map((account) => [account.alias, account.state, account.reason])).toEqual([
      ["work", "error", "the server is still connecting"],
      ["personal", "error", "the server is still connecting"],
    ])
    expect(accountEvents(from)).toEqual([])
  })

  test("a server that reconnects writes no further account event", async () => {
    const { handlers, fake, call } = harness()
    const servers = (status: "connected" | "pending") => [
      { name: "x-work", status },
      { name: "x-personal", status: "needs_auth" as const },
    ]
    fake.setServers(servers("connected"))
    await handlers.status!.run({}, call())
    const from = logLength()
    fake.setServers(servers("pending"))
    expect(await handlers.status!.run({}, call())).toMatchObject({ state: "error" })
    fake.setServers(servers("connected"))
    await handlers.status!.run({}, call())
    expect(accountEvents(from)).toEqual([])
  })

  test("a refused token refresh is needs_sign_in with a redacted reason", async () => {
    const { handlers, fake, call } = harness()
    // An invented JWT for this test only: the refusal carries it so the status can prove it is redacted.
    const refusedJwt = ["eyJhbGciOiJIUzI1NiJ9", "eyJzdWIiOiIxMjM0NTY3ODkwIn0", "abcdefghijklmnop"].join(".")
    fake.setServers([
      { name: "x", status: "connected" },
      { name: "x-work", status: "needs_auth", error: `the refresh token ${refusedJwt} was refused` },
      { name: "x-personal", status: "connected" },
    ])
    const answer = (await handlers.status!.run({}, call())) as { state: string; accounts: { alias: string; state: string; reason?: string }[]; nextStep: string | null }
    expect(answer.state).toBe("needs_sign_in")
    expect(answer.accounts[0]).toMatchObject({ alias: "work", state: "needs_sign_in" })
    expect(answer.accounts[1]).toMatchObject({ alias: "personal", state: "ready" })
    expect(answer.accounts[0]!.reason).toBeDefined()
    expect(answer.accounts[0]!.reason).not.toContain("eyJhbGciOiJIUzI1NiJ9")
    expect(answer.nextStep).toBe("Open /mcps, choose x-work and sign in, or run: opencode mcp auth x-work")
  })

  test("a failed provider read is a needs_sign_in or error state until a read succeeds", async () => {
    const { handlers, fake, observations, call } = harness()
    fake.setServers([
      { name: "x", status: "connected" },
      { name: "x-work", status: "connected" },
      { name: "x-personal", status: "connected" },
    ])
    observations.setFailure("work", "needs_sign_in", "the credential was refused")
    expect(((await handlers.status!.run({}, call())) as { accounts: { state: string }[] }).accounts[0]!.state).toBe("needs_sign_in")
    await handlers.probe!.run({}, call("work"))
    expect(((await handlers.status!.run({}, call())) as { accounts: { state: string }[] }).accounts[0]!.state).toBe("ready")
  })

  test("an error problem makes status error but never invents agents", async () => {
    const { handlers, call } = harness()
    const answer = (await handlers.status!.run({}, call("work", { unguardedAgents: async () => ({ ok: false as const, error: "the agent list could not be read" }) }))) as {
      state: string
      unguardedAgents: string[]
      nextStep: string | null
    }
    expect(answer.state).toBe("error")
    expect(answer.unguardedAgents).toEqual([])
    expect(answer.nextStep).toBe("the agent list could not be read")
  })

  test("writes one account event per state change, and none when a state repeats", async () => {
    const from = logLength()
    const { handlers, fake, call } = harness()
    const traceparent = "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01"
    const tracestate = "vendor=value"
    await handlers.status!.run({}, call("work", { traceparent, tracestate }))
    expect(accountEvents(from).map((event) => [event.type, event.data["account"]])).toEqual([
      ["account.signed_in@1", "work"],
      ["account.signed_in@1", "personal"],
    ])
    expect(accountEvents(from).every((event) => event.traceparent === traceparent)).toBe(true)
    expect(accountEvents(from).every((event) => event.tracestate === tracestate)).toBe(true)

    const unchanged = logLength()
    await handlers.status!.run({}, call())
    expect(logLength()).toBe(unchanged)

    fake.setServers([
      { name: "x", status: "connected" },
      { name: "x-work", status: "needs_auth", error: "the credential was refused" },
      { name: "x-personal", status: "connected" },
    ])
    await handlers.status!.run({}, call())
    const written = accountEvents(from)
    expect(written.map((event) => [event.type, event.data["account"]])).toEqual([
      ["account.signed_in@1", "work"],
      ["account.signed_in@1", "personal"],
      ["account.signed_out@1", "work"],
    ])
    expect(written.every((event) => event.source === `plugin://x/${VERSION}`)).toBe(true)
  })
})

describe("the handler table descriptions", () => {
  test("every tool description is one line of at most 300 characters", () => {
    for (const [name, handler] of Object.entries(harness().handlers)) {
      expect(handler.description, name).not.toMatch(/[\r\n]/)
      expect(handler.description.length, name).toBeLessThanOrEqual(300)
    }
  })
})

describe("accounts_list and revoke", () => {
  test("accounts_list returns connected aliases in options order with identity and active state, omitting signed-out aliases", async () => {
    const { handlers, fake, call } = harness()
    fake.setServers([
      { name: "x-work", status: "connected" },
      { name: "x-personal", status: "connected" },
    ])
    const allConnected = await handlers.accounts_list!.run({}, call("work"))
    expect(allConnected).toEqual({
      accounts: [
        { account: "work", userId: "1001", username: "AnaWork", active: true },
        { account: "personal", userId: "1002", username: "AnaPersonal", active: true },
      ],
      cost: { units: [{ per: "user", count: 2 }] },
      trust: "untrusted",
    })

    fake.setServers([
      { name: "x-work", status: "connected" },
      { name: "x-personal", status: "needs_auth", error: "signed out" },
    ])
    const listed = await handlers.accounts_list!.run({}, call("work"))
    expect(listed).toEqual({
      accounts: [{ account: "work", userId: "1001", username: "AnaWork", active: true }],
      cost: { units: [{ per: "user", count: 1 }] },
      trust: "untrusted",
    })
    expect(handlers.accounts_list!.description).toContain("metered user read")
    expect(handlers.accounts_list!.description).toContain("cost.units")
  })

  test("plan_revoke and revoke clear per-alias observations without affecting other aliases", async () => {
    const { handlers, observations, call } = harness()
    await handlers.probe!.run({}, call("work"))
    await handlers.probe!.run({}, call("personal"))
    expect(observations.ownerOf("work")).toBeDefined()
    expect(observations.ownerOf("personal")).toBeDefined()

    const planned = (await handlers.plan_revoke!.run({}, call("work"))) as {
      method: string
      output: { account: string; revoked: boolean }
      changes: string[]
      cost: string
      trust: string
    }
    expect(planned).toEqual({
      method: "revoke",
      output: { account: "work", revoked: true },
      changes: ['Revoke the X sign-in state for account "work" only.'],
      cost: { class: "free" },
      trust: "untrusted",
    })

    const committed = await handlers.revoke!.run({}, call("work", { plan: { ...planned, planId: "plan_1" } }))
    expect(committed).toEqual({ output: { account: "work", revoked: true }, trust: "untrusted" })
    expect(observations.ownerOf("work")).toBeUndefined()
    expect(observations.ownerOf("personal")).toBeDefined()
  })

  test("x.revoke previews and commits end-to-end through register and act with a synthetic host grant", async () => {
    const fixture = await createRegisterFixture()
    try {
      const preview = await fixture.runAction("x.revoke", "preview", { input: {} })
      expect(preview.ok, preview.ok ? "" : preview.failure.message).toBe(true)
      if (!preview.ok || preview.phase !== "preview") return
      const token = fixture.signCommit({ action: "x.revoke", method: "revoke", account: "work", planId: preview.preview.planId })
      const commit = await fixture.runAction("x.revoke", "commit", { planId: preview.preview.planId, grantToken: token })
      expect(commit.ok, commit.ok ? "" : commit.failure.message).toBe(true)
      if (commit.ok && commit.phase === "commit") {
        expect(commit.result).toEqual({ output: { account: "work", revoked: true }, trust: "untrusted" })
      }
    } finally {
      await fixture.dispose()
    }
  })
})
