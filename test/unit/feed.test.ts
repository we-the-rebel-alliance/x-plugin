// The feed walk: a window the call cap cannot finish is narrowed instead of skipped, and a first listing starts 24
// hours back when no `since` is named. Every page here is the synthetic X's.
import { describe, expect, test } from "vitest"
import { resultProblems } from "@we-the-rebel-alliance/plugin-contract/events"
import { manifest } from "../../src/manifest.js"
import { harness } from "../support/handlers.js"

const SINCE = "2026-11-01T00:00:00.000Z"

/** Read a feed to its end, following each page's cursor; returns every event's external id, in order. */
async function drain(run: ReturnType<typeof harness>, source: "mentions" | "bookmarks" | "timeline", account = "work", limit = 1) {
  const ids: string[] = []
  let cursor: string | undefined
  for (let call = 0; call < 12; call++) {
    const page = (await run.handlers.events_list!.run({ source, limit, ...(cursor === undefined ? { since: SINCE } : { cursor }) }, run.call(account))) as {
      events: { external_id: string }[]
      cursor: string
      more: boolean
    }
    ids.push(...page.events.map((event) => event.external_id))
    cursor = page.cursor
    if (!page.more) return ids
  }
  throw new Error("the feed did not end within 12 calls")
}

describe("event kinds, ids and appliesTo.events mappings", () => {
  test("emits message and bookmark kinds with post and author ids", async () => {
    const run = harness()
    const mentions = (await run.handlers.events_list!.run({ source: "mentions", since: SINCE }, run.call("work"))) as {
      events: { kind: string; ids: Record<string, string> }[]
    }
    expect(mentions.events[0]).toMatchObject({ kind: "message", ids: { post_id: "9001", author_id: "2002", conversation_id: "7001" } })
    const timeline = (await run.handlers.events_list!.run({ source: "timeline", since: SINCE }, run.call("work"))) as {
      events: { kind: string; ids: Record<string, string> }[]
    }
    expect(timeline.events[0]).toMatchObject({ kind: "message", ids: { post_id: "9201", author_id: "2002", conversation_id: "7201" } })
    const bookmarks = (await run.handlers.events_list!.run({ source: "bookmarks", since: SINCE }, run.call("work"))) as {
      events: { kind: string; ids: Record<string, string> }[]
    }
    expect(bookmarks.events[0]).toMatchObject({ kind: "bookmark", ids: { post_id: "9101", author_id: "2002", conversation_id: "7101" } })
  })

  test("maps the actions a person takes on a post or bookmark to the event ids", () => {
    const feeds = manifest.sources.filter((source) => source.kind === "events")
    expect(feeds.map((source) => (source.kind === "events" ? [source.id, source.reads] : []))).toEqual([
      ["x.mentions", "message"],
      ["x.bookmarks", "bookmark"],
      ["x.timeline", "message"],
    ])
    const mapped = Object.fromEntries(
      manifest.actions
        .filter((action) => action.appliesTo?.events !== undefined)
        .map((action) => [action.id, action.appliesTo?.events]),
    )
    expect(mapped).toEqual({
      "x.post-create": [{ kind: "message", input: { reply_to: "ids.post_id" }, promptField: "text" }],
      "x.post-reply": [{ kind: "message", input: { reply_to: "ids.post_id" }, promptField: "text" }],
      "x.post-quote": [{ kind: "message", input: { quote: "ids.post_id" }, promptField: "text" }],
      "x.bookmark-add": [{ kind: ["message", "bookmark"], input: { post_id: "ids.post_id" } }],
      "x.bookmark-remove": [{ kind: "bookmark", input: { post_id: "ids.post_id" } }],
    })
    for (const action of manifest.actions.filter((entry) => entry.appliesTo?.events !== undefined)) {
      for (const binding of action.appliesTo?.events ?? []) {
        const properties = action.input.properties as Record<string, unknown> | undefined
        for (const [field, value] of Object.entries(binding.input)) {
          expect(properties, `${action.id}.${field}`).toHaveProperty(field)
          expect(value, `${action.id}.${field}`).toBe("ids.post_id")
        }
        if (binding.promptField !== undefined) {
          expect(properties?.[binding.promptField], action.id).toMatchObject({ type: "string" })
          expect(Object.hasOwn(binding.input, binding.promptField), action.id).toBe(false)
        }
      }
    }
    expect(manifest.actions.find((action) => action.id === "x.chat-send")?.appliesTo?.events).toBeUndefined()
  })
})

describe("the feed walk", () => {
  test("a window the cap cannot finish is narrowed, and no post is skipped", async () => {
    const run = harness({ maxCalls: 3 })
    expect(await drain(run, "mentions", "work", 1)).toEqual(["9001", "9002"])
  })

  test("the smallest read budget still makes progress on a cursor", async () => {
    const run = harness({ maxCalls: 2 })
    expect(await drain(run, "mentions", "work", 1)).toEqual(["9001", "9002"])
  })

  test("since with limit 1 pages each feed to its end and lists every event exactly once", async () => {
    const run = harness()
    const expected = {
      mentions: ["9001", "9002"],
      timeline: ["9201", "9202"],
      bookmarks: ["bookmark:9101"],
    }
    for (const [source, ids] of Object.entries(expected) as [keyof typeof expected, string[]][]) {
      const listed = await drain(run, source, "work", 1)
      expect(listed).toEqual(ids)
      expect(new Set(listed).size).toBe(listed.length)
    }
  })

  test("two posts sharing created_at across a page boundary are both listed exactly once", async () => {
    // `same`'s timeline has two posts at 2026-11-21T09:00:00.000Z. A page holds one post, so the walk turns over
    // between them; the second call resumes by `since_id`, the total order, not by the shared timestamp.
    const run = harness({ maxCalls: 3, accounts: { work: {}, personal: {}, same: {} } })
    const first = (await run.handlers.events_list!.run({ source: "timeline", limit: 1, since: SINCE }, run.call("same"))) as {
      events: { external_id: string; occurred_at: string }[]
      cursor: string
      more: boolean
      gap?: unknown
    }
    expect(first.events.map((event) => event.external_id)).toEqual(["9601"])
    expect(first.more).toBe(true)
    expect(first.gap).toEqual({ reason: "expired", since: SINCE })
    const second = (await run.handlers.events_list!.run({ source: "timeline", limit: 1, cursor: first.cursor }, run.call("same"))) as {
      events: { external_id: string; occurred_at: string }[]
      cursor: string
      more: boolean
      gap?: unknown
    }
    expect(second.events.map((event) => event.external_id)).toEqual(["9602"])
    expect(second.more).toBe(false)
    expect(second.gap).toBeUndefined()
    expect([...first.events, ...second.events].map((event) => event.external_id)).toEqual(["9601", "9602"])
    expect(first.events[0]!.occurred_at).toBe("2026-11-21T09:00:00.000Z")
    expect(second.events[0]!.occurred_at).toBe(first.events[0]!.occurred_at)
    // The second page's feed read resumed after the first post's id, not after its timestamp.
    const resumed = run.fake.calls.filter((call) => call.account === "same" && call.tool === "get_users_timeline" && call.input["since_id"] !== undefined)
    expect(resumed.map((call) => call.input["since_id"])).toEqual(["9601"])
  })

  test("a timeline post created before the window is not listed after a cursor", async () => {
    // A post appears with a newer id but a created_at before the first listing's window: every page applies the
    // cursor's `t`, so the post stays outside the window.
    const run = harness({ accounts: { work: {}, personal: {}, same: {} } })
    const first = (await run.handlers.events_list!.run({ source: "timeline", limit: 1, since: SINCE }, run.call("same"))) as { cursor: string }
    const second = (await run.handlers.events_list!.run({ source: "timeline", cursor: first.cursor }, run.call("same"))) as {
      events: { external_id: string }[]
      cursor: string
      more: boolean
    }
    expect(second.events.map((event) => event.external_id)).toEqual(["9602"])
    expect(second.more).toBe(false)
    run.fake.savePost("same", "timeline", {
      id: "9604",
      created: "2026-10-31T23:59:00.000Z",
      text: "An old post with a newer id.",
      conversation: "7604",
    })
    const third = (await run.handlers.events_list!.run({ source: "timeline", cursor: second.cursor }, run.call("same"))) as { events: unknown[] }
    expect(third.events).toEqual([])
  })

  test("a timeline page is listed oldest first", async () => {
    const run = harness()
    const page = (await run.handlers.events_list!.run({ source: "timeline", since: SINCE }, run.call("work"))) as { events: { external_id: string }[]; more: boolean }
    expect(page.events.map((event) => event.external_id)).toEqual(["9201", "9202"])
    expect(page.more).toBe(false)
  })

  test("a later call lists only what came after the cursor", async () => {
    const run = harness()
    const page = (await run.handlers.events_list!.run({ source: "timeline", since: SINCE }, run.call("work"))) as { cursor: string }
    const empty = (await run.handlers.events_list!.run({ source: "timeline", cursor: page.cursor }, run.call("work"))) as { events: unknown[]; more: boolean }
    expect(empty.events).toEqual([])
    expect(empty.more).toBe(false)
  })

  test("bookmarks walk to the known one and list nothing twice", async () => {
    const run = harness()
    const first = (await run.handlers.events_list!.run({ source: "bookmarks", since: SINCE }, run.call("work"))) as { cursor: string; events: unknown[] }
    const second = (await run.handlers.events_list!.run({ source: "bookmarks", cursor: first.cursor }, run.call("work"))) as { cursor: string; events: unknown[]; more: boolean }
    expect(second.events).toEqual([])
    expect(second.more).toBe(false)
  })

  test("a bookmark page X returns newest first is listed oldest first, before and after a cursor", async () => {
    const run = harness({ accounts: { pair: {} } })
    const first = (await run.handlers.events_list!.run({ source: "bookmarks", since: SINCE }, run.call("pair"))) as {
      events: { external_id: string }[]
      cursor: string
      more: boolean
    }
    expect(first.events.map((event) => event.external_id)).toEqual(["bookmark:9801", "bookmark:9802"])
    expect(first.more).toBe(false)
    expect(resultProblems(first, 100, 900_000)).toEqual([])
    run.fake.savePost("pair", "bookmarks", { id: "9804", created: "2026-11-22T08:40:00.000Z", text: "A third bookmark.", conversation: "7804" })
    run.fake.savePost("pair", "bookmarks", { id: "9803", created: "2026-11-22T08:30:00.000Z", text: "A fourth bookmark.", conversation: "7803" })
    const second = (await run.handlers.events_list!.run({ source: "bookmarks", cursor: first.cursor }, run.call("pair"))) as {
      events: { external_id: string }[]
      more: boolean
    }
    expect(second.events.map((event) => event.external_id)).toEqual(["bookmark:9803", "bookmark:9804"])
    expect(second.more).toBe(false)
    expect(resultProblems(second, 100, 900_000)).toEqual([])
  })

  test("a bookmark saved after the cursor is still filtered by the first since", async () => {
    // A post created before the window is saved after the first page: X lists bookmarks by save, not post time, so
    // the next page meets it. The cursor keeps `t`, and every page applies it, so the event stays outside the window.
    const run = harness({ accounts: { work: {}, personal: {}, same: {} } })
    const first = (await run.handlers.events_list!.run({ source: "bookmarks", limit: 1, since: SINCE }, run.call("same"))) as {
      events: { external_id: string }[]
      cursor: string
      more: boolean
    }
    expect(first.events.map((event) => event.external_id)).toEqual(["bookmark:9702"])
    expect(first.more).toBe(false)
    run.fake.savePost("same", "bookmarks", {
      id: "9703",
      created: "2026-10-31T23:59:00.000Z",
      text: "An old post saved after the first page.",
      conversation: "7703",
    })
    const second = (await run.handlers.events_list!.run({ source: "bookmarks", cursor: first.cursor }, run.call("same"))) as { events: unknown[]; more: boolean; cursor: string }
    expect(second.events).toEqual([])
    expect(second.more).toBe(false)
    // A post created inside the window, saved after that page, is still listed next.
    run.fake.savePost("same", "bookmarks", {
      id: "9704",
      created: "2026-11-22T09:00:00.000Z",
      text: "A post saved inside the window.",
      conversation: "7704",
    })
    const third = (await run.handlers.events_list!.run({ source: "bookmarks", cursor: second.cursor }, run.call("same"))) as { events: { external_id: string }[] }
    expect(third.events.map((event) => event.external_id)).toEqual(["bookmark:9704"])
  })

  test("a first listing without since starts 24 hours back", async () => {
    const run = harness()
    const page = (await run.handlers.events_list!.run({ source: "mentions" }, run.call("work"))) as { events: unknown[]; cost: { units: { per: string; count: number }[] } }
    expect(page.events).toEqual([])
    expect(page.cost.units).toEqual([{ per: "user", count: 1 }])
  })

  test("an initial bookmark listing lists every bookmark on its page rather than truncating to the newest five", async () => {
    const run = harness({ accounts: { pair: {} } })
    for (let index = 3; index <= 9; index++) {
      const id = `98${String(index).padStart(2, "0")}`
      run.fake.savePost("pair", "bookmarks", {
        id,
        created: `2026-11-22T08:${30 + index}:00.000Z`,
        text: `Bookmark ${index}.`,
        conversation: `78${String(index).padStart(2, "0")}`,
      })
    }
    const page = (await run.handlers.events_list!.run({ source: "bookmarks", since: SINCE }, run.call("pair"))) as {
      events: { external_id: string }[]
      more: boolean
      cost: { units: { per: string; count: number }[] }
    }
    expect(page.events.map((event) => event.external_id)).toEqual([
      "bookmark:9801",
      "bookmark:9802",
      "bookmark:9803",
      "bookmark:9804",
      "bookmark:9805",
      "bookmark:9806",
      "bookmark:9807",
      "bookmark:9808",
      "bookmark:9809",
    ])
    expect(page.more).toBe(false)
    expect(page.cost.units).toContainEqual({ per: "post", count: 9 })
    const reads = run.fake.calls.filter((call) => call.tool === "get_users_bookmarks")
    expect(reads).toHaveLength(1)
    expect(reads[0]?.input["max_results"]).toBeGreaterThan(5)
  })

  test("a capped bookmark listing says more and its cursor drains the older backlog without duplicates", async () => {
    const run = harness({ accounts: { pair: {} }, maxCalls: 2 })
    for (let index = 3; index <= 9; index++) {
      const id = `98${String(index).padStart(2, "0")}`
      run.fake.savePost("pair", "bookmarks", {
        id,
        created: `2026-11-22T08:${30 + index}:00.000Z`,
        text: `Bookmark ${index}.`,
        conversation: `78${String(index).padStart(2, "0")}`,
      })
    }
    const collected: string[] = []
    let cursor: string | undefined
    let pages = 0
    let firstMore = false
    for (let attempt = 0; attempt < 12; attempt++) {
      const page = (await run.handlers.events_list!.run({ source: "bookmarks", limit: 2, ...(cursor === undefined ? { since: SINCE } : { cursor }) }, run.call("pair"))) as {
        events: { external_id: string }[]
        cursor: string
        more: boolean
      }
      pages += 1
      if (attempt === 0) firstMore = page.more
      collected.push(...page.events.map((event) => event.external_id))
      cursor = page.cursor
      if (!page.more) break
    }
    expect(pages).toBeGreaterThan(1)
    expect(firstMore).toBe(true)
    expect([...collected].sort()).toEqual([
      "bookmark:9801",
      "bookmark:9802",
      "bookmark:9803",
      "bookmark:9804",
      "bookmark:9805",
      "bookmark:9806",
      "bookmark:9807",
      "bookmark:9808",
      "bookmark:9809",
    ])
    expect(new Set(collected).size).toBe(collected.length)
  })

  test("steady-state polls skip the until_id gap check, use page size <= 10 without expansions, and reuse cached authors and identity", async () => {
    const run = harness()
    const first = (await run.handlers.events_list!.run({ source: "mentions", since: SINCE }, run.call("work"))) as {
      cursor: string
      events: { actors: { name?: string; id: string }[] }[]
      cost: { units: { per: string; count: number }[] }
    }
    expect(first.cost.units).toContainEqual({ per: "user", count: 1 })
    const knownActor = first.events[0]?.actors[0]
    expect(knownActor?.id).toMatch(/^x:@/)
    const beforeCalls = run.fake.calls.length
    run.fake.savePost("work", "mentions", { id: "9009", created: "2026-11-22T09:00:00.000Z", text: "Follow-up mention.", conversation: "7009" })
    const second = (await run.handlers.events_list!.run({ source: "mentions", cursor: first.cursor }, run.call("work"))) as {
      events: { external_id: string; actors: { id: string; name?: string }[] }[]
      cost: { units: { per: string; count: number }[] }
    }
    expect(second.events.map((event) => event.external_id)).toEqual(["9009"])
    expect(second.events[0]?.actors[0]?.id).toBe(knownActor!.id)
    const followUpCalls = run.fake.calls.slice(beforeCalls)
    expect(followUpCalls.some((entry) => entry.tool === "get_users_me")).toBe(false)
    expect(followUpCalls.some((entry) => entry.input["until_id"] !== undefined)).toBe(false)
    const feedCall = followUpCalls.find((entry) => entry.tool === "get_users_mentions")
    expect(feedCall?.input["max_results"]).toBeLessThanOrEqual(10)
    expect(feedCall?.input["expansions"]).toBeUndefined()
    expect(second.cost.units.some((entry) => entry.per === "user")).toBe(false)
  })

  test("follow-up polls paginate >10 new posts without dropping any", async () => {
    const run = harness()
    const first = (await run.handlers.events_list!.run({ source: "mentions", since: SINCE }, run.call("work"))) as {
      cursor: string
    }
    for (let i = 1; i <= 15; i += 1) {
      run.fake.savePost("work", "mentions", {
        id: String(9100 + i),
        created: `2026-11-23T09:${String(i).padStart(2, "0")}:00.000Z`,
        text: `Burst mention ${i}.`,
        conversation: String(7100 + i),
      })
    }
    const second = (await run.handlers.events_list!.run({ source: "mentions", cursor: first.cursor }, run.call("work"))) as {
      events: { external_id: string }[]
      more: boolean
    }
    expect(second.more).toBe(false)
    expect(second.events.map((event) => event.external_id)).toEqual(Array.from({ length: 15 }, (_, i) => String(9101 + i)))
  })

  test("home timeline clips initial catch-up to 7 days with an expired gap, rejects swapped or ownerless cursors, and does not repeat the gap", async () => {
    const run = harness()
    const oldSince = "2026-11-01T00:00:00.000Z"
    const first = (await run.handlers.events_list!.run({ source: "timeline", since: oldSince }, run.call("work"))) as {
      cursor: string
      gap?: { reason: string }
    }
    expect(first.gap?.reason).toBe("expired")

    // Mutate cursor's `oh` owner hash to simulate a swapped X account under the same alias.
    const raw = JSON.parse(Buffer.from(first.cursor, "base64url").toString("utf8")) as Record<string, unknown>
    const payload = (raw["state"] ?? raw["d"] ?? raw) as Record<string, unknown>
    payload["oh"] = "0000000000000000"
    const swapped = Buffer.from(JSON.stringify(raw)).toString("base64url")
    await expect(run.handlers.events_list!.run({ source: "timeline", cursor: swapped }, run.call("work"))).rejects.toThrow(/CURSOR_INVALID/)

    // Strip `oh` completely to simulate a tampered/ownerless cursor.
    delete payload["oh"]
    const ownerless = Buffer.from(JSON.stringify(raw)).toString("base64url")
    await expect(run.handlers.events_list!.run({ source: "timeline", cursor: ownerless }, run.call("work"))).rejects.toThrow(/CURSOR_INVALID/)

    // Following up with the valid cursor after clipping does not repeat the expired gap.
    const followUp = (await run.handlers.events_list!.run({ source: "timeline", cursor: first.cursor }, run.call("work"))) as {
      gap?: { reason: string }
    }
    expect(followUp.gap).toBeUndefined()
  })

  test("empty clipped initial timeline and idle >7-day polls report expired gap only once", async () => {
    const { createHandlers } = await import("../../src/handlers/index.js")
    const { VERSION } = await import("../../src/manifest.js")
    const run = harness()
    let clock = Date.parse("2026-12-20T00:00:00.000Z")
    const emptyProvider = {
      ...run.fake,
      async page() {
        return { posts: [], next: undefined, posts_read: 0, authors_read: 0 }
      },
    }
    const handlers = createHandlers({
      manifest,
      version: VERSION,
      hostVersion: "2.6.7",
      profiles: run.profiles,
      provider: emptyProvider,
      observations: run.observations,
      cost: undefined,
      maxCalls: 4,
      now: () => clock,
      problems: () => [],
    })
    const first = (await handlers.events_list!.run({ source: "timeline", since: "2026-11-01T00:00:00.000Z" }, run.call("work"))) as {
      cursor: string
      gap?: { reason: string }
    }
    expect(first.gap?.reason).toBe("expired")
    clock += 60 * 60 * 1000
    const second = (await handlers.events_list!.run({ source: "timeline", cursor: first.cursor }, run.call("work"))) as {
      cursor: string
      gap?: { reason: string }
    }
    expect(second.gap).toBeUndefined()

    // Simulate >7d idle poll with a live `p` and stale `w`.
    const raw = JSON.parse(Buffer.from(second.cursor, "base64url").toString("utf8")) as Record<string, unknown>
    const payload = (raw["state"] ?? raw["d"] ?? raw) as Record<string, unknown>
    payload["p"] = "100"
    payload["w"] = clock - 8 * 24 * 60 * 60 * 1000
    const staleCursor = Buffer.from(JSON.stringify(raw)).toString("base64url")
    const idle1 = (await handlers.events_list!.run({ source: "timeline", cursor: staleCursor }, run.call("work"))) as {
      cursor: string
      gap?: { reason: string }
    }
    expect(idle1.gap?.reason).toBe("expired")
    clock += 5 * 60 * 1000
    const idle2 = (await handlers.events_list!.run({ source: "timeline", cursor: idle1.cursor }, run.call("work"))) as {
      gap?: { reason: string }
    }
    expect(idle2.gap).toBeUndefined()
  })

  test("quiet timeline whose newest post ages past 7 days does not emit a false expired gap", async () => {
    const { createHandlers } = await import("../../src/handlers/index.js")
    const { VERSION } = await import("../../src/manifest.js")
    const run = harness()
    let clock = Date.parse("2026-12-27T12:00:00.000Z")
    const quietPost = {
      id: "500",
      text: "Old post",
      created: clock - (6 * 24 + 23) * 60 * 60 * 1000,
      conversation: "500",
      author: { id: "2002", username: "kai" },
    }
    let calledOnce = false
    const quietProvider = {
      ...run.fake,
      async page() {
        if (calledOnce) return { posts: [], next: undefined, posts_read: 0, authors_read: 0 }
        calledOnce = true
        return { posts: [quietPost], next: undefined, posts_read: 1, authors_read: 1 }
      },
    }
    const handlers = createHandlers({
      manifest,
      version: VERSION,
      hostVersion: "2.6.7",
      profiles: run.profiles,
      provider: quietProvider,
      observations: run.observations,
      cost: undefined,
      maxCalls: 4,
      now: () => clock,
      problems: () => [],
    })
    const first = (await handlers.events_list!.run({ source: "timeline", since: "2026-12-20T12:00:00.000Z" }, run.call("work"))) as {
      cursor: string
      gap?: { reason: string }
    }
    expect(first.gap).toBeUndefined()
    // Advance 2 hours so the post is 7d 1h old while the last poll was only 2h ago.
    clock += 2 * 60 * 60 * 1000
    const second = (await handlers.events_list!.run({ source: "timeline", cursor: first.cursor }, run.call("work"))) as {
      cursor: string
      gap?: { reason: string }
    }
    expect(second.gap).toBeUndefined()
    // Continue polling empty past 7 days: w advances on every empty read-to-tip poll.
    clock += 4 * 24 * 60 * 60 * 1000
    const third = (await handlers.events_list!.run({ source: "timeline", cursor: second.cursor }, run.call("work"))) as {
      cursor: string
      gap?: { reason: string }
    }
    expect(third.gap).toBeUndefined()
    clock += 4 * 24 * 60 * 60 * 1000
    const fourth = (await handlers.events_list!.run({ source: "timeline", cursor: third.cursor }, run.call("work"))) as {
      gap?: { reason: string }
    }
    expect(fourth.gap).toBeUndefined()
  })

  test("narrowed limit:1 timeline split finishing at tip advances w so next poll has no false expired gap", async () => {
    const { createHandlers } = await import("../../src/handlers/index.js")
    const { VERSION } = await import("../../src/manifest.js")
    const run = harness()
    let clock = Date.parse("2026-12-27T12:00:00.000Z")
    const oldCreated = clock - (6 * 24 + 23) * 60 * 60 * 1000
    const posts = [
      { id: "501", text: "Older", created: oldCreated, conversation: "501", author: { id: "2002", username: "kai" } },
      { id: "502", text: "Newer", created: oldCreated + 1000, conversation: "502", author: { id: "2002", username: "kai" } },
    ]
    const splitProvider = {
      ...run.fake,
      async page(_account: string, _feed: "mentions" | "bookmarks" | "timeline", input: Readonly<Record<string, unknown>>) {
        const sinceId = typeof input["since_id"] === "string" ? input["since_id"] : undefined
        const untilId = typeof input["until_id"] === "string" ? input["until_id"] : undefined
        const filtered = posts.filter((post) => {
          if (sinceId !== undefined && BigInt(post.id) <= BigInt(sinceId)) return false
          if (untilId !== undefined && BigInt(post.id) >= BigInt(untilId)) return false
          return true
        })
        return { posts: filtered, next: undefined, posts_read: filtered.length, authors_read: filtered.length > 0 ? 1 : 0 }
      },
    }
    const handlers = createHandlers({
      manifest,
      version: VERSION,
      hostVersion: "2.6.7",
      profiles: run.profiles,
      provider: splitProvider,
      observations: run.observations,
      cost: undefined,
      maxCalls: 4,
      now: () => clock,
      problems: () => [],
    })
    const first = (await handlers.events_list!.run({ source: "timeline", since: "2026-12-20T12:00:00.000Z", limit: 1 }, run.call("work"))) as {
      cursor: string
      more: boolean
      events: Array<{ external_id: string }>
      gap?: { reason: string }
    }
    expect(first.more).toBe(true)
    expect(first.events.map((e) => e.external_id)).toEqual(["501"])
    expect(first.gap).toBeUndefined()
    const second = (await handlers.events_list!.run({ source: "timeline", cursor: first.cursor, limit: 1 }, run.call("work"))) as {
      cursor: string
      more: boolean
      events: Array<{ external_id: string }>
      gap?: { reason: string }
    }
    expect(second.more).toBe(false)
    expect(second.events.map((e) => e.external_id)).toEqual(["502"])
    expect(second.gap).toBeUndefined()
    // 2h later the posts are 7d 1h old, but the split completed at tip 2h ago.
    clock += 2 * 60 * 60 * 1000
    const third = (await handlers.events_list!.run({ source: "timeline", cursor: second.cursor, limit: 1 }, run.call("work"))) as {
      gap?: { reason: string }
    }
    expect(third.gap).toBeUndefined()
  })

  test("empty final narrowed timeline split advances w so next poll has no false expired gap", async () => {
    const { createHandlers } = await import("../../src/handlers/index.js")
    const { VERSION } = await import("../../src/manifest.js")
    const run = harness()
    let clock = Date.parse("2026-12-27T12:00:00.000Z")
    const oldCreated = clock - (6 * 24 + 23) * 60 * 60 * 1000
    let posts = [
      { id: "601", text: "Older", created: oldCreated, conversation: "601", author: { id: "2002", username: "kai" } },
      { id: "602", text: "Deleted later", created: oldCreated + 1000, conversation: "602", author: { id: "2002", username: "kai" } },
    ]
    const splitProvider = {
      ...run.fake,
      async page(_account: string, _feed: "mentions" | "bookmarks" | "timeline", input: Readonly<Record<string, unknown>>) {
        const sinceId = typeof input["since_id"] === "string" ? input["since_id"] : undefined
        const untilId = typeof input["until_id"] === "string" ? input["until_id"] : undefined
        const filtered = posts.filter((post) => {
          if (sinceId !== undefined && BigInt(post.id) <= BigInt(sinceId)) return false
          if (untilId !== undefined && BigInt(post.id) >= BigInt(untilId)) return false
          return true
        })
        return { posts: filtered, next: undefined, posts_read: filtered.length, authors_read: filtered.length > 0 ? 1 : 0 }
      },
    }
    const handlers = createHandlers({
      manifest,
      version: VERSION,
      hostVersion: "2.6.7",
      profiles: run.profiles,
      provider: splitProvider,
      observations: run.observations,
      cost: undefined,
      maxCalls: 4,
      now: () => clock,
      problems: () => [],
    })
    const first = (await handlers.events_list!.run({ source: "timeline", since: "2026-12-20T12:00:00.000Z", limit: 1 }, run.call("work"))) as {
      cursor: string
      more: boolean
    }
    expect(first.more).toBe(true)
    posts = []
    const second = (await handlers.events_list!.run({ source: "timeline", cursor: first.cursor, limit: 1 }, run.call("work"))) as {
      cursor: string
      more: boolean
      gap?: { reason: string }
    }
    expect(second.more).toBe(false)
    expect(second.gap).toBeUndefined()
    clock += 2 * 60 * 60 * 1000
    const third = (await handlers.events_list!.run({ source: "timeline", cursor: second.cursor, limit: 1 }, run.call("work"))) as {
      gap?: { reason: string }
    }
    expect(third.gap).toBeUndefined()
  })

  test("empty initial timeline going idle past 7 days emits expired once and clamps start_time", async () => {
    const { createHandlers } = await import("../../src/handlers/index.js")
    const { VERSION } = await import("../../src/manifest.js")
    const run = harness()
    let clock = Date.parse("2026-12-20T12:00:00.000Z")
    const startTimes: string[] = []
    const emptyProvider = {
      ...run.fake,
      async page(_account: string, _feed: "mentions" | "bookmarks" | "timeline", input: Readonly<Record<string, unknown>>) {
        if (typeof input["start_time"] === "string") startTimes.push(input["start_time"])
        return { posts: [], next: undefined, posts_read: 0, authors_read: 0 }
      },
    }
    const handlers = createHandlers({
      manifest,
      version: VERSION,
      hostVersion: "2.6.7",
      profiles: run.profiles,
      provider: emptyProvider,
      observations: run.observations,
      cost: undefined,
      maxCalls: 4,
      now: () => clock,
      problems: () => [],
    })
    const first = (await handlers.events_list!.run({ source: "timeline", since: "2026-12-20T10:00:00.000Z" }, run.call("work"))) as {
      cursor: string
      gap?: { reason: string; since?: string }
    }
    expect(first.gap).toBeUndefined()
    // Advance 8 days with no posts and no manual p mutation.
    clock += 8 * 24 * 60 * 60 * 1000
    const second = (await handlers.events_list!.run({ source: "timeline", cursor: first.cursor }, run.call("work"))) as {
      cursor: string
      gap?: { reason: string; since?: string }
    }
    expect(second.gap).toEqual({ reason: "expired", since: "2026-12-20T12:00:00.000Z" })
    expect(startTimes.at(-1)).toBe("2026-12-21T12:00:00.000Z")
    // Immediate follow-up poll must not repeat the expired gap.
    clock += 5 * 60 * 1000
    const third = (await handlers.events_list!.run({ source: "timeline", cursor: second.cursor }, run.call("work"))) as {
      gap?: { reason: string }
    }
    expect(third.gap).toBeUndefined()
  })

  test("timeline follow-up poll bursts >30 posts finish cleanly with no spurious gap and no leaked state", async () => {
    const run = harness()
    const first = (await run.handlers.events_list!.run({ source: "timeline", since: "2026-11-24T00:00:00.000Z" }, run.call("work"))) as {
      cursor: string
    }
    // Add 40 new posts (> default 3 reads * POLL_PAGE_SIZE 10 = 30) to force a narrowed poll continuation.
    for (let i = 1; i <= 40; i += 1) {
      run.fake.savePost("work", "timeline", {
        id: String(9500 + i),
        created: `2026-11-25T10:${String(i).padStart(2, "0")}:00.000Z`,
        text: `Timeline burst ${i}.`,
        conversation: String(7500 + i),
      })
    }
    const collected: string[] = []
    let cursor = first.cursor
    let more = true
    let calls = 0
    while (more && calls < 10) {
      const page = (await run.handlers.events_list!.run({ source: "timeline", cursor }, run.call("work"))) as {
        events: { external_id: string }[]
        cursor: string
        more: boolean
        gap?: { reason: string }
      }
      expect(page.gap).toBeUndefined()
      collected.push(...page.events.map((event) => event.external_id))
      cursor = page.cursor
      more = page.more
      calls += 1
    }
    expect(more).toBe(false)
    expect(collected).toEqual(Array.from({ length: 40 }, (_, i) => String(9501 + i)))
    const finalRaw = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")) as Record<string, unknown>
    const finalState = (finalRaw["state"] ?? finalRaw["d"] ?? finalRaw) as Record<string, unknown>
    expect(finalState["c"]).toBeUndefined()
  })

  test("read cache clears cached authors when user id changes after me TTL expires", async () => {
    const { createReadCache } = await import("../../src/provider/cache.js")
    let clock = 1_000_000
    const cache = createReadCache({ meTtlMs: 1_000, now: () => clock })
    cache.setMe("work", { id: "1001", username: "AnaWork" })
    cache.rememberAuthors("work", [
      { id: "1", text: "hi", created: clock, author: { id: "2002", username: "kai", name: "Kai" } },
    ])
    expect(cache.getAuthor("work", "2002")?.username).toBe("kai")
    clock += 2_000
    expect(cache.getMe("work")).toBeUndefined()
    // Same user after TTL expiry keeps cached authors.
    cache.setMe("work", { id: "1001", username: "AnaWork" })
    expect(cache.getAuthor("work", "2002")?.username).toBe("kai")
    // Different user after TTL expiry clears cached authors.
    clock += 2_000
    expect(cache.getMe("work")).toBeUndefined()
    cache.setMe("work", { id: "9999", username: "OtherUser" })
    expect(cache.getAuthor("work", "2002")).toBeUndefined()
  })

  test("probe refreshes cached identity so a same-alias account swap refuses the old cursor", async () => {
    const run = harness()
    let currentUser = { id: "1001", username: "AnaWork" }
    const swapProvider = {
      ...run.fake,
      async me() {
        return { user: currentUser, cost: { posts: 0, authors: 0, users: 1 } }
      },
    }
    const { createHandlers } = await import("../../src/handlers/index.js")
    const { VERSION } = await import("../../src/manifest.js")
    const handlers = createHandlers({
      manifest,
      version: VERSION,
      hostVersion: "2.6.7",
      profiles: run.profiles,
      provider: swapProvider,
      observations: run.observations,
      cost: undefined,
      maxCalls: 4,
      now: () => Date.parse("2026-11-25T12:00:00.000Z"),
      problems: () => [],
    })
    const first = (await handlers.events_list!.run({ source: "mentions", since: SINCE }, run.call("work"))) as { cursor: string }
    currentUser = { id: "9999", username: "OtherUser" }
    await handlers.probe!.run({ source: "mentions" }, run.call("work"))
    await expect(handlers.events_list!.run({ source: "mentions", cursor: first.cursor }, run.call("work"))).rejects.toThrow(/CURSOR_INVALID/)
  })
})
