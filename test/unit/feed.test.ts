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
    expect(first.gap).toBeUndefined()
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
})
