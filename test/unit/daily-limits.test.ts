// Durable per-account, per-UTC-day default read limits for mentions, bookmarks and the timeline.
import { describe, expect, test } from "vitest"
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, unlinkSync, utimesSync, writeFileSync } from "node:fs"
import { hostname, tmpdir } from "node:os"
import { join } from "node:path"
import { accountsOf } from "@we-the-rebel-alliance/plugin-contract/accounts"
import { dailyLimitsOf } from "../../src/accounts.js"
import { manifest } from "../../src/manifest.js"
import {
  createDailyBudget,
  DEFAULT_DAILY_LIMITS,
  defaultDailyBudgetPath,
  postDigest,
  retryAfterUtcMidnight,
  utcDayOf,
} from "../../src/provider/daily-budget.js"
import { ProviderError } from "../../src/provider/errors.js"
import { withStateFileLock } from "../../src/provider/state-file.js"
import { harness } from "../support/handlers.js"
import type { FakeX } from "../support/fake-x.js"
import type { Provider } from "../../src/provider/index.js"
import type { Post } from "../../src/provider/parse.js"

const SINCE = "2026-11-01T00:00:00.000Z"

function withTempDir(fn: (dir: string) => void | Promise<void>): Promise<void> | void {
  const dir = mkdtempSync(join(tmpdir(), "x-daily-limits-test-"))
  const cleanup = () => rmSync(dir, { recursive: true, force: true })
  try {
    const out = fn(dir)
    if (out !== undefined && typeof (out as Promise<void>).then === "function") {
      return (out as Promise<void>).finally(cleanup)
    }
    cleanup()
    return undefined
  } catch (error) {
    cleanup()
    throw error
  }
}

async function refusalOf(promise: Promise<unknown>): Promise<{
  readonly code: string
  readonly what: string
  readonly next: string
  readonly message: string
  readonly retryAfterSec?: number
}> {
  try {
    await promise
  } catch (error) {
    const held = error as {
      readonly refusal?: {
        readonly code: string
        readonly what: string
        readonly next: string
        readonly message: string
        readonly retryAfterSec?: number
      }
    }
    if (held.refusal !== undefined) return held.refusal
    throw error
  }
  throw new Error("expected the call to be refused")
}

function makePosts(prefix: number, count: number, createdBase = Date.parse("2026-11-25T10:00:00.000Z")): Post[] {
  return Array.from({ length: count }, (_, index) => ({
    id: String(prefix + index + 1),
    text: `Private sample content ${prefix + index + 1}`,
    created: createdBase + index * 1000,
    conversation: String(700_000 + index),
    author: { id: "2002", username: "kai_author", name: "Kai Author" },
  }))
}

function pagedProvider(base: FakeX, postsByFeed: Partial<Record<"mentions" | "bookmarks" | "timeline", Post[]>>, meId = "1001", meUsername = "AnaWork"): Provider {
  return {
    ...base,
    async me() {
      base.calls.push({ account: meUsername, tool: "get_users_me", input: {} })
      return { user: { id: meId, username: meUsername }, cost: { posts: 0, authors: 0, users: 1 } }
    },
    async page(account, feed, input) {
      base.calls.push({ account, tool: `get_users_${feed}`, input })
      let posts = [...(postsByFeed[feed] ?? [])].sort((left, right) => (BigInt(left.id) < BigInt(right.id) ? 1 : BigInt(left.id) > BigInt(right.id) ? -1 : 0))
      const sinceId = typeof input["since_id"] === "string" ? input["since_id"] : undefined
      const untilId = typeof input["until_id"] === "string" ? input["until_id"] : undefined
      const startTime = typeof input["start_time"] === "string" ? Date.parse(input["start_time"]) : undefined
      if (sinceId !== undefined) posts = posts.filter((entry) => BigInt(entry.id) > BigInt(sinceId))
      if (untilId !== undefined) posts = posts.filter((entry) => BigInt(entry.id) < BigInt(untilId))
      if (startTime !== undefined) posts = posts.filter((entry) => entry.created >= startTime)
      const token = typeof input["pagination_token"] === "string" ? input["pagination_token"] : undefined
      const offset = token === undefined ? 0 : Number(token.replace(/^offset:/, "")) || 0
      const size = typeof input["max_results"] === "number" ? input["max_results"] : 10
      const slice = posts.slice(offset, offset + size)
      const next = offset + slice.length < posts.length ? `offset:${offset + slice.length}` : undefined
      return {
        posts: slice,
        ...(next === undefined ? {} : { next }),
        posts_read: slice.length,
        authors_read: slice.length,
      }
    },
  }
}

describe("dailyLimits configuration and schema", () => {
  test("defaults match 60 / 30 / 100 in both code and package.json manifest", () => {
    expect(DEFAULT_DAILY_LIMITS).toEqual({ mentions: 60, bookmarks: 30, timeline: 100 })
    const props = manifest.options["properties"] as Record<string, { additionalProperties?: boolean; properties?: Record<string, { default?: number; minimum?: number }> }>
    const top = props["dailyLimits"]!
    expect(top.additionalProperties).toBe(false)
    expect(top.properties?.["mentions"]).toMatchObject({ default: 60, minimum: 0 })
    expect(top.properties?.["bookmarks"]).toMatchObject({ default: 30, minimum: 0 })
    expect(top.properties?.["timeline"]).toMatchObject({ default: 100, minimum: 0 })

    const accountProps = (manifest.options["properties"] as Record<string, { additionalProperties?: { properties?: Record<string, { additionalProperties?: boolean }> } }>)["accounts"]?.additionalProperties?.properties
    expect(accountProps?.["dailyLimits"]?.additionalProperties).toBe(false)
    expect(dailyLimitsOf({}).defaults).toEqual({ mentions: 60, bookmarks: 30, timeline: 100 })
  })

  test("top-level and per-account overrides merge cleanly and allow 0 to disable a source", () => {
    const options = {
      dailyLimits: { mentions: 20, bookmarks: 0 },
      accounts: {
        work: { dailyLimits: { mentions: 80 } },
        personal: {},
      },
    }
    const plan = accountsOf(manifest, options)
    if (!plan.ok) throw new Error(plan.problems.join("; "))
    const resolved = dailyLimitsOf(options, plan.value.accounts)
    expect(resolved.defaults).toEqual({ mentions: 20, bookmarks: 0, timeline: 100 })
    expect(resolved.byAlias.get("work")).toEqual({ mentions: 80, bookmarks: 0, timeline: 100 })
    expect(resolved.byAlias.has("personal")).toBe(false)
  })

  test("rejects invalid dailyLimits values and unknown keys with OPTIONS_INVALID", () => {
    for (const bad of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, "60", null, true, {}]) {
      expect(() => dailyLimitsOf({ dailyLimits: { mentions: bad } })).toThrow(/OPTIONS_INVALID: options\.dailyLimits\.mentions/)
    }
    for (const badObj of [null, [], "60", 60, true]) {
      expect(() => dailyLimitsOf({ dailyLimits: badObj })).toThrow(/OPTIONS_INVALID: options\.dailyLimits/)
    }
    expect(() => dailyLimitsOf({ dailyLimits: { dms: 10 } })).toThrow(/OPTIONS_INVALID: options\.dailyLimits\.dms/)

    const badAccountOptions = { accounts: { work: { dailyLimits: { bookmarks: -2 } } } }
    expect(accountsOf(manifest, badAccountOptions).ok).toBe(false)
    expect(() =>
      dailyLimitsOf(badAccountOptions, [{ alias: "work", profile: { dailyLimits: { bookmarks: -2 } } } as never]),
    ).toThrow(/OPTIONS_INVALID: options\.accounts\.work\.dailyLimits\.bookmarks/)

    const unknownAccountKey = { accounts: { work: { dailyLimits: { unknown: 5 } } } }
    expect(accountsOf(manifest, unknownAccountKey).ok).toBe(false)
    expect(() =>
      dailyLimitsOf(unknownAccountKey, [{ alias: "work", profile: { dailyLimits: { unknown: 5 } } } as never]),
    ).toThrow(/OPTIONS_INVALID: options\.accounts\.work\.dailyLimits\.unknown/)
  })

  test("limit of 0 disables a source immediately without calling X", async () => {
    const run = harness({ dailyLimits: { bookmarks: 0 } })
    const refused = await refusalOf(run.handlers.events_list!.run({ source: "bookmarks", since: SINCE }, run.call("work")))
    expect(refused.code).toBe("RATE_LIMITED")
    expect(refused.retryAfterSec).toBeUndefined()
    expect(refused.what).toContain("set to 0")
    expect(run.fake.calls).toEqual([])
  })
})

describe("unique post counting and RATE_LIMITED behavior", () => {
  test("deduplicates re-read bookmarks within the same UTC day and stops at 30", async () => {
    await withTempDir(async (dir) => {
      const budgetFile = join(dir, "daily-limits.json")
      const now = Date.parse("2026-11-25T12:00:00.000Z")
      const posts = makePosts(1000, 10)
      const base = harness()
      const provider = pagedProvider(base.fake, { bookmarks: posts })
      const run = harness({ dailyBudgetPath: budgetFile, provider, now: () => now })

      // Initial fill reads 10 unique bookmarks.
      const first = (await run.handlers.events_list!.run({ source: "bookmarks", since: SINCE }, run.call("work"))) as { cursor: string; events: unknown[] }
      expect(first.events).toHaveLength(10)
      expect(run.dailyBudget.check("work", "bookmarks", undefined, now).used).toBe(10)

      // Steady-state polls re-fetch the same top 10 bookmarks: count stays 10, not 20 or 30.
      await run.handlers.events_list!.run({ source: "bookmarks", cursor: first.cursor }, run.call("work"))
      await run.handlers.events_list!.run({ source: "bookmarks", cursor: first.cursor }, run.call("work"))
      expect(run.dailyBudget.check("work", "bookmarks", undefined, now).used).toBe(10)

      // Add 21 new bookmarks (total 31 unique bookmarks). Next poll hits the default 30 cap and refuses the 31st.
      posts.push(...makePosts(2000, 21, now - 60_000))
      const capped = await run.handlers.events_list!.run({ source: "bookmarks", cursor: first.cursor }, run.call("work")) as { more: boolean; cursor: string }
      expect(run.dailyBudget.check("work", "bookmarks", undefined, now).used).toBe(30)
      expect(capped.more).toBe(true)

      const callsBeforeRefusal = base.fake.calls.length
      const refused = await refusalOf(run.handlers.events_list!.run({ source: "bookmarks", cursor: capped.cursor }, run.call("work")))
      expect(refused.code).toBe("RATE_LIMITED")
      expect(refused.retryAfterSec).toBe(43_200)
      expect(refused.next).toContain("2026-11-26T00:00:00Z")
      expect(refused.message).toContain("2026-11-26T00:00:00Z")
      expect(base.fake.calls.length).toBe(callsBeforeRefusal)
    })
  })

  test("posts dropped by screenEvents or truncated by maxBytes still count toward the daily limit", async () => {
    await withTempDir(async (dir) => {
      const budgetFile = join(dir, "daily-limits.json")
      const now = Date.parse("2026-11-25T12:00:00.000Z")
      const secretLike = ["sk", "a1".repeat(24)].join("-")
      const screenedPosts: Post[] = [
        { id: "5001", text: "Clean post", created: now - 10_000, conversation: "7001", author: { id: "2002", username: "kai" } },
        { id: "5002", text: `Contains ${secretLike}`, created: now - 9_000, conversation: "7002", author: { id: "2002", username: "kai" } },
      ]
      const base = harness()
      const provider = pagedProvider(base.fake, { mentions: screenedPosts })
      const run = harness({ dailyBudgetPath: budgetFile, dailyLimits: { mentions: 2 }, provider, now: () => now })

      const page = (await run.handlers.events_list!.run({ source: "mentions", since: SINCE, limit: 1 }, run.call("work"))) as {
        events: unknown[]
        refused?: unknown[]
      }
      // `limit: 1` truncates one post via fitPage, yet both posts returned by X still count toward the daily limit.
      expect(page.events.length).toBe(1)
      expect(run.dailyBudget.check("work", "mentions", undefined, now).used).toBe(2)

      // Also verify screenEvents-dropped post counts toward the limit.
      const budget2 = join(dir, "daily-limits-2.json")
      const run2 = harness({ dailyBudgetPath: budget2, dailyLimits: { mentions: 2 }, provider: pagedProvider(harness().fake, { mentions: screenedPosts }), now: () => now })
      const page2 = (await run2.handlers.events_list!.run({ source: "mentions", since: SINCE }, run2.call("work"))) as {
        events: unknown[]
        refused?: { reason: string }[]
      }
      expect(page2.refused?.some((entry) => entry.reason === "secret")).toBe(true)
      expect(page2.events).toHaveLength(1)
      expect(run2.dailyBudget.check("work", "mentions", undefined, now).used).toBe(2)
      const refused = await refusalOf(run2.handlers.events_list!.run({ source: "mentions", since: SINCE }, run2.call("work")))
      expect(refused.code).toBe("RATE_LIMITED")
    })
  })

  test("retryAfterUtcMidnight computes exact seconds and ISO UTC boundary", () => {
    expect(retryAfterUtcMidnight(Date.parse("2026-12-28T00:00:00.000Z"))).toEqual({
      retryAfterSec: 86_400,
      resumeAt: "2026-12-29T00:00:00Z",
    })
    expect(retryAfterUtcMidnight(Date.parse("2026-12-28T23:59:30.000Z"))).toEqual({
      retryAfterSec: 30,
      resumeAt: "2026-12-29T00:00:00Z",
    })
    expect(retryAfterUtcMidnight(Date.parse("2026-12-28T23:59:59.500Z"))).toEqual({
      retryAfterSec: 1,
      resumeAt: "2026-12-29T00:00:00Z",
    })
  })
})

describe("durability, rollover, isolation and privacy", () => {
  test("persists across simulated restart with mode 0600, resets at UTC midnight, and prunes days older than yesterday", async () => {
    await withTempDir(async (dir) => {
      const budgetFile = join(dir, "state", "daily-limits.json")
      let clock = Date.parse("2026-11-25T23:50:00.000Z")
      const day1 = createDailyBudget({
        filePath: budgetFile,
        defaults: { mentions: 2, bookmarks: 30, timeline: 100 },
        now: () => clock,
      })
      day1.record("work", "mentions", undefined, ["101", "102"], clock)
      expect(statSync(budgetFile).mode & 0o777).toBe(0o600)

      // Simulated restart: fresh instance reads same file and refuses without calling X (including uncached get_users_me).
      const restarted = harness({ dailyBudgetPath: budgetFile, dailyLimits: { mentions: 2 }, now: () => clock })
      const refused = await refusalOf(restarted.handlers.events_list!.run({ source: "mentions", since: SINCE }, restarted.call("work")))
      expect(refused.code).toBe("RATE_LIMITED")
      expect(refused.retryAfterSec).toBe(600)
      expect(refused.next).toContain("2026-11-26T00:00:00Z")
      expect(restarted.fake.calls).toEqual([])

      // Advance past UTC midnight: counts reset to 0 and yesterday is kept.
      clock = Date.parse("2026-11-26T00:00:01.000Z")
      expect(restarted.dailyBudget.check("work", "mentions", undefined, clock)).toMatchObject({ allowed: true, used: 0, remaining: 2, utcDay: "2026-11-26" })
      restarted.dailyBudget.record("work", "mentions", undefined, ["103"], clock)
      let saved = JSON.parse(readFileSync(budgetFile, "utf8")) as { days: Record<string, unknown> }
      expect(Object.keys(saved.days).sort()).toEqual(["2026-11-25", "2026-11-26"])

      // Advance one more UTC day: 2026-11-25 (older than yesterday) is pruned on next write.
      clock = Date.parse("2026-11-27T00:00:01.000Z")
      restarted.dailyBudget.record("work", "mentions", undefined, ["104"], clock)
      saved = JSON.parse(readFileSync(budgetFile, "utf8")) as { days: Record<string, unknown> }
      expect(Object.keys(saved.days).sort()).toEqual(["2026-11-26", "2026-11-27"])
      expect(utcDayOf(clock)).toBe("2026-11-27")
      expect(defaultDailyBudgetPath()).toContain(join("opencode", "plugins", "x", "daily-limits.json"))
    })
  })

  test("fails closed on a corrupt ledger file without overwriting it or calling X", async () => {
    await withTempDir(async (dir) => {
      const budgetFile = join(dir, "daily-limits.json")
      const corrupt = "{not valid json"
      writeFileSync(budgetFile, corrupt, "utf8")
      const run = harness({ dailyBudgetPath: budgetFile })
      const refused = await refusalOf(run.handlers.events_list!.run({ source: "mentions", since: SINCE }, run.call("work")))
      expect(refused.code).toBe("UNAVAILABLE")
      expect(refused.what).toContain(budgetFile)
      expect(run.fake.calls).toEqual([])
      expect(readFileSync(budgetFile, "utf8")).toBe(corrupt)
    })
  })

  test("isolates distinct aliases while sharing the verified owner bucket across aliases for the same X account", async () => {
    await withTempDir(async (dir) => {
      const budgetFile = join(dir, "daily-limits.json")
      const now = Date.parse("2026-11-25T12:00:00.000Z")
      const run = harness({ dailyBudgetPath: budgetFile, dailyLimits: { mentions: 2 }, now: () => now })

      // Alias `work` hits its cap of 2; alias `personal` (different X owner) is unaffected.
      await run.handlers.events_list!.run({ source: "mentions", since: SINCE }, run.call("work"))
      await expect(run.handlers.events_list!.run({ source: "mentions", since: SINCE }, run.call("work"))).rejects.toMatchObject({ refusal: { code: "RATE_LIMITED" } })
      const personalPage = (await run.handlers.events_list!.run({ source: "mentions", since: SINCE }, run.call("personal"))) as { events: unknown[] }
      expect(personalPage.events.length).toBeGreaterThan(0)

      // Two aliases pointing to the SAME X user ID share the owner bucket (prevents bypassing the cap via re-aliasing).
      const sharedFile = join(dir, "shared-owner.json")
      const base = harness()
      const sharedPosts = makePosts(3000, 2)
      const sharedProvider = pagedProvider(base.fake, { mentions: sharedPosts }, "9001", "SameUser")
      const shared = harness({
        accounts: { first: {}, second: {} },
        dailyBudgetPath: sharedFile,
        dailyLimits: { mentions: 2 },
        provider: sharedProvider,
        now: () => now,
      })
      await shared.handlers.events_list!.run({ source: "mentions", since: SINCE }, shared.call("first"))
      const beforeSecond = base.fake.calls.length
      const refused = await refusalOf(shared.handlers.events_list!.run({ source: "mentions", since: SINCE }, shared.call("second")))
      expect(refused.code).toBe("RATE_LIMITED")
      // Owner check stops before calling the feed tool even on the fresh alias.
      expect(base.fake.calls.slice(beforeSecond).some((entry) => entry.tool === "get_users_mentions")).toBe(false)
    })
  })

  test("multi-page initial fill stops cleanly at the daily limit, bounds max_results >= 5, and resumes next UTC day without losing posts", async () => {
    await withTempDir(async (dir) => {
      const budgetFile = join(dir, "daily-limits.json")
      let clock = Date.parse("2026-11-25T12:00:00.000Z")
      const bookmarks = makePosts(4000, 15, clock - 60_000)
      const base = harness()
      const provider = pagedProvider(base.fake, { bookmarks })
      const run = harness({ dailyBudgetPath: budgetFile, dailyLimits: { bookmarks: 10 }, provider, maxCalls: 5, now: () => clock })

      const day1 = (await run.handlers.events_list!.run({ source: "bookmarks", since: SINCE }, run.call("work"))) as {
        events: { external_id: string }[]
        cursor: string
        more: boolean
      }
      expect(day1.events).toHaveLength(10)
      expect(day1.more).toBe(true)
      const day1FeedCalls = base.fake.calls.filter((entry) => entry.tool === "get_users_bookmarks")
      expect(day1FeedCalls).toHaveLength(1)
      expect(day1FeedCalls[0]?.input["max_results"]).toBe(10)

      // Next call on Day 1 is RATE_LIMITED before any X call.
      await expect(run.handlers.events_list!.run({ source: "bookmarks", cursor: day1.cursor }, run.call("work"))).rejects.toMatchObject({ refusal: { code: "RATE_LIMITED" } })

      // Next UTC day resumes from cursor and fetches remaining 5 bookmarks with zero loss or duplicates.
      clock = Date.parse("2026-11-26T00:05:00.000Z")
      const day2 = (await run.handlers.events_list!.run({ source: "bookmarks", cursor: day1.cursor }, run.call("work"))) as {
        events: { external_id: string }[]
        more: boolean
      }
      expect(day2.events).toHaveLength(5)
      expect(day2.more).toBe(false)
      const allIds = [...day1.events, ...day2.events].map((event) => event.external_id)
      expect(new Set(allIds).size).toBe(15)
    })
  })

  test("persisted JSON contains only hashed IDs and metadata, never post text, raw post IDs, raw user IDs, or handles", async () => {
    await withTempDir(async (dir) => {
      const budgetFile = join(dir, "daily-limits.json")
      const now = Date.parse("2026-11-25T12:00:00.000Z")
      const secretText = "UNIQUE_SENSITIVE_POST_BODY_42"
      const postId = "888777666555444333"
      const authorId = "222333444555"
      const base = harness()
      const provider = pagedProvider(
        base.fake,
        {
          mentions: [
            {
              id: postId,
              text: secretText,
              created: now - 5_000,
              conversation: "999111",
              author: { id: authorId, username: "SensitiveHandle", name: "Sensitive Name" },
            },
          ],
        },
        "777666555444",
        "MyOwnerHandle",
      )
      const run = harness({ dailyBudgetPath: budgetFile, provider, now: () => now })
      await run.handlers.events_list!.run({ source: "mentions", since: SINCE }, run.call("work"))

      const raw = readFileSync(budgetFile, "utf8")
      expect(raw).toContain(postDigest(postId))
      expect(raw).not.toContain(secretText)
      expect(raw).not.toContain(postId)
      expect(raw).not.toContain(authorId)
      expect(raw).not.toContain("777666555444")
      expect(raw).not.toContain("SensitiveHandle")
      expect(raw).not.toContain("Sensitive Name")
      expect(raw).not.toContain("MyOwnerHandle")
    })
  })

  test("multi-day mentions initial fill emits paid posts immediately without re-fetching across UTC days (maxCalls 2 and 4)", async () => {
    for (const maxCalls of [2, 4]) {
      await withTempDir(async (dir) => {
        const budgetFile = join(dir, "daily-limits.json")
        let clock = Date.parse("2026-11-25T12:00:00.000Z")
        const mentions = makePosts(5000, 150, clock - 200_000)
        const base = harness()
        const provider = pagedProvider(base.fake, { mentions })
        const run = harness({ dailyBudgetPath: budgetFile, dailyLimits: { mentions: 60 }, provider, maxCalls, now: () => clock })

        const seenIds: string[] = []
        let totalPostsReturnedByX = 0
        const origPage = provider.page.bind(provider)
        provider.page = async (account, feed, input, call) => {
          const page = await origPage(account, feed, input, call)
          totalPostsReturnedByX += page.posts_read
          return page
        }

        // Day 1: fetches 60 posts (5150..5091), emits them immediately instead of discarding.
        const day1 = (await run.handlers.events_list!.run({ source: "mentions", since: SINCE, limit: 100 }, run.call("work"))) as {
          events: { external_id: string }[]
          cursor: string
          more: boolean
        }
        expect(day1.events).toHaveLength(60)
        expect(day1.more).toBe(true)
        seenIds.push(...day1.events.map((event) => event.external_id))
        await expect(run.handlers.events_list!.run({ source: "mentions", cursor: day1.cursor }, run.call("work"))).rejects.toMatchObject({ refusal: { code: "RATE_LIMITED" } })

        // Day 2: fetches next 60 older posts (5090..5031), emits them immediately.
        clock = Date.parse("2026-11-26T00:05:00.000Z")
        const day2 = (await run.handlers.events_list!.run({ source: "mentions", cursor: day1.cursor, limit: 100 }, run.call("work"))) as {
          events: { external_id: string }[]
          cursor: string
          more: boolean
        }
        expect(day2.events).toHaveLength(60)
        expect(day2.more).toBe(true)
        seenIds.push(...day2.events.map((event) => event.external_id))

        // Day 3: fetches oldest 30 posts (5030..5001), completes and jumps straight past 5150.
        clock = Date.parse("2026-11-27T00:05:00.000Z")
        const day3 = (await run.handlers.events_list!.run({ source: "mentions", cursor: day2.cursor, limit: 100 }, run.call("work"))) as {
          events: { external_id: string }[]
          cursor: string
          more: boolean
        }
        expect(day3.events).toHaveLength(30)
        expect(day3.more).toBe(false)
        seenIds.push(...day3.events.map((event) => event.external_id))

        expect(new Set(seenIds).size).toBe(150)
        expect(seenIds.length).toBe(150)
        expect(totalPostsReturnedByX).toBe(150)

        // Follow-up poll right after completion returns zero posts and pays for zero posts.
        const followUp = (await run.handlers.events_list!.run({ source: "mentions", cursor: day3.cursor, limit: 100 }, run.call("work"))) as {
          events: unknown[]
          more: boolean
        }
        expect(followUp.events).toEqual([])
        expect(followUp.more).toBe(false)
        expect(totalPostsReturnedByX).toBe(150)
      })
    }
  })

  test("multi-day timeline initial fill emits paid posts without re-fetching across UTC days", async () => {
    await withTempDir(async (dir) => {
      const budgetFile = join(dir, "daily-limits.json")
      let clock = Date.parse("2026-11-25T12:00:00.000Z")
      const timeline = makePosts(6000, 25, clock - 60_000)
      const base = harness()
      const provider = pagedProvider(base.fake, { timeline })
      let totalPostsReturnedByX = 0
      const origPage = provider.page.bind(provider)
      provider.page = async (account, feed, input, call) => {
        const page = await origPage(account, feed, input, call)
        totalPostsReturnedByX += page.posts_read
        return page
      }
      const run = harness({ dailyBudgetPath: budgetFile, dailyLimits: { timeline: 10 }, provider, maxCalls: 4, now: () => clock })

      const day1 = (await run.handlers.events_list!.run({ source: "timeline", since: SINCE, limit: 100 }, run.call("work"))) as {
        events: { external_id: string }[]
        cursor: string
        more: boolean
      }
      expect(day1.events).toHaveLength(10)
      expect(day1.more).toBe(true)

      clock = Date.parse("2026-11-26T00:05:00.000Z")
      const day2 = (await run.handlers.events_list!.run({ source: "timeline", cursor: day1.cursor, limit: 100 }, run.call("work"))) as {
        events: { external_id: string }[]
        cursor: string
        more: boolean
      }
      expect(day2.events).toHaveLength(10)
      expect(day2.more).toBe(true)

      clock = Date.parse("2026-11-27T00:05:00.000Z")
      const day3 = (await run.handlers.events_list!.run({ source: "timeline", cursor: day2.cursor, limit: 100 }, run.call("work"))) as {
        events: { external_id: string }[]
        more: boolean
      }
      expect(day3.events).toHaveLength(5)
      expect(day3.more).toBe(false)

      const allIds = [...day1.events, ...day2.events, ...day3.events].map((event) => event.external_id)
      expect(new Set(allIds).size).toBe(25)
      expect(totalPostsReturnedByX).toBe(25)
    })
  })

  test("withCostEvidence preserves retryAfterSec when owner bucket refuses after get_users_me", async () => {
    await withTempDir(async (dir) => {
      const budgetFile = join(dir, "shared-retry.json")
      const now = Date.parse("2026-11-25T12:00:00.000Z")
      const base = harness()
      const sharedProvider = pagedProvider(base.fake, { mentions: makePosts(7000, 2) }, "9001", "SameUser")
      const shared = harness({
        accounts: { first: {}, second: {} },
        dailyBudgetPath: budgetFile,
        dailyLimits: { mentions: 2 },
        provider: sharedProvider,
        now: () => now,
      })
      await shared.handlers.events_list!.run({ source: "mentions", since: SINCE }, shared.call("first"))
      const refused = await refusalOf(shared.handlers.events_list!.run({ source: "mentions", since: SINCE }, shared.call("second")))
      expect(refused.code).toBe("RATE_LIMITED")
      expect(refused.retryAfterSec).toBe(43_200)
      expect(refused.what).toContain("1 user")
    })
  })

  test("persists verified owner across restart with mode 0600 so status reports it before any read, and clears on revoke", async () => {
    await withTempDir(async (dir) => {
      const ownerFile = join(dir, "owners.json")
      const first = harness({ ownerStorePath: ownerFile })
      await first.handlers.probe!.run({}, first.call("work"))
      expect(statSync(ownerFile).mode & 0o777).toBe(0o600)

      // Simulated restart: fresh harness with zero X reads immediately reports the persisted owner in `status`.
      const restarted = harness({ ownerStorePath: ownerFile })
      const before = restarted.fake.calls.length
      const status = (await restarted.handlers.status!.run({}, restarted.call("work"))) as {
        accounts: { alias: string; owner?: { id: string; label?: string } }[]
      }
      expect(restarted.fake.calls.length).toBe(before)
      expect(status.accounts.find((entry) => entry.alias === "work")?.owner).toEqual({
        id: "x:@anawork",
        label: "@AnaWork",
      })
      expect(status.accounts.find((entry) => entry.alias === "personal")?.owner).toBeUndefined()

      // Revoke clears persisted owner for that alias only.
      const planned = (await restarted.handlers.plan_revoke!.run({}, restarted.call("work"))) as Record<string, unknown>
      await restarted.handlers.revoke!.run({}, restarted.call("work", { plan: { ...planned, planId: "plan_revoke_1" } }))
      const afterRevoke = harness({ ownerStorePath: ownerFile })
      const statusAfter = (await afterRevoke.handlers.status!.run({}, afterRevoke.call("work"))) as {
        accounts: { alias: string; owner?: { id: string } }[]
      }
      expect(statusAfter.accounts.find((entry) => entry.alias === "work")?.owner).toBeUndefined()
    })
  })

  test("recovers from a corrupt ledger without restart and refuses symlinks", async () => {
    await withTempDir(async (dir) => {
      const budgetFile = join(dir, "recoverable.json")
      writeFileSync(budgetFile, "{corrupt", { mode: 0o600 })
      const budget = createDailyBudget({ filePath: budgetFile, now: () => Date.parse("2026-11-25T12:00:00.000Z") })
      expect(() => budget.check("work", "mentions")).toThrow(/UNAVAILABLE/)

      // Removing the corrupt file lets the same instance recover immediately without restarting.
      rmSync(budgetFile)
      expect(budget.check("work", "mentions").used).toBe(0)
      budget.record("work", "mentions", undefined, ["101", "102"])
      expect(budget.check("work", "mentions").used).toBe(2)

      // Symlinked ledger path fails closed.
      const realFile = join(dir, "real.json")
      const linkFile = join(dir, "link.json")
      writeFileSync(realFile, JSON.stringify({ version: 1, days: {} }), { mode: 0o600 })
      symlinkSync(realFile, linkFile)
      const linked = createDailyBudget({ filePath: linkFile, now: () => Date.parse("2026-11-25T12:00:00.000Z") })
      expect(() => linked.check("work", "mentions")).toThrow(/UNAVAILABLE/)
    })
  })

  test("merges concurrent daily-budget instances without losing spend or bypassing limits", async () => {
    await withTempDir(async (dir) => {
      const budgetFile = join(dir, "concurrent.json")
      const now = Date.parse("2026-11-25T12:00:00.000Z")
      const instanceA = createDailyBudget({ filePath: budgetFile, defaults: { mentions: 60, bookmarks: 30, timeline: 100 }, now: () => now })
      const instanceB = createDailyBudget({ filePath: budgetFile, defaults: { mentions: 60, bookmarks: 30, timeline: 100 }, now: () => now })

      expect(instanceA.check("work", "mentions").used).toBe(0)
      expect(instanceB.check("work", "mentions").used).toBe(0)

      instanceA.record("work", "mentions", undefined, Array.from({ length: 40 }, (_, i) => String(1000 + i)))
      // instanceB sees A's spend immediately on check() and merges its own digests on record().
      expect(instanceB.check("work", "mentions").used).toBe(40)
      instanceB.record("work", "mentions", undefined, Array.from({ length: 20 }, (_, i) => String(2000 + i)))

      expect(instanceA.check("work", "mentions").used).toBe(60)
      expect(instanceA.check("work", "mentions").allowed).toBe(false)
      expect(instanceB.check("work", "mentions").allowed).toBe(false)
    })
  })

  test("window() with limit < remaining and maxCalls > 2 preserves and never re-fetches already-emitted posts", async () => {
    await withTempDir(async (dir) => {
      const budgetFile = join(dir, "limit-below-budget.json")
      const day1Now = Date.parse("2026-11-25T12:00:00.000Z")
      const day2Now = Date.parse("2026-11-26T00:01:00.000Z")
      const day3Now = Date.parse("2026-11-27T00:01:00.000Z")
      const allPosts = makePosts(1001, 75)
      const fetchCounts = new Map<string, number>()
      const base = harness()
      const provider: Provider = {
        ...base.fake,
        async page(account, feed, input, call) {
          const page = await pagedProvider(base.fake, { mentions: allPosts }).page(account, feed, input, call)
          for (const post of page.posts) fetchCounts.set(post.id, (fetchCounts.get(post.id) ?? 0) + 1)
          return page
        },
      }
      const makeRun = (at: number) =>
        harness({ dailyBudgetPath: budgetFile, dailyLimits: { mentions: 60 }, maxCalls: 4, provider, now: () => at })

      const seenIds: string[] = []
      const day1Emitted: string[] = []
      let cursor: string | undefined
      let more = true
      const times = [day1Now, day2Now, day3Now]
      for (const [dayIndex, at] of times.entries()) {
        const run = makeRun(at)
        for (let step = 0; step < 5 && more; step += 1) {
          let page: { events: { external_id: string }[]; cursor: string; more: boolean }
          try {
            page = (await run.handlers.events_list!.run({ source: "mentions", since: SINCE, limit: 20, ...(cursor === undefined ? {} : { cursor }) }, run.call("work"))) as {
              events: { external_id: string }[]
              cursor: string
              more: boolean
            }
          } catch (error) {
            if ((error as { refusal?: { code?: string } })?.refusal?.code === "RATE_LIMITED") break
            throw error
          }
          const ids = page.events.map((event) => event.external_id)
          if (dayIndex === 0) day1Emitted.push(...ids)
          seenIds.push(...ids)
          cursor = page.cursor
          more = page.more
        }
        if (!more) break
      }
      expect(more).toBe(false)
      expect(day1Emitted.length).toBe(20)
      expect(new Set(seenIds).size).toBe(75)
      expect(seenIds.length).toBe(75)
      // Every post already emitted on Day 1 (inside [u..h]) is never re-fetched on later days.
      for (const id of day1Emitted) {
        expect(fetchCounts.get(id)).toBe(1)
      }
    })
  })

  test("window() preserves h when a follow-up call runs out of reads before exhausting daily budget", async () => {
    await withTempDir(async (dir) => {
      const budgetFile = join(dir, "reads-before-budget.json")
      const day1Now = Date.parse("2026-11-25T12:00:00.000Z")
      const day2Now = Date.parse("2026-11-26T00:01:00.000Z")
      const allPosts = makePosts(2001, 80)
      let totalPostsReturnedByX = 0
      const base = harness()
      const provider: Provider = {
        ...base.fake,
        async page(account, feed, input, call) {
          const page = await pagedProvider(base.fake, { mentions: allPosts }).page(account, feed, input, call)
          totalPostsReturnedByX += page.posts.length
          return page
        },
      }
      const day1Run = harness({ dailyBudgetPath: budgetFile, dailyLimits: { mentions: 40 }, maxCalls: 2, provider, now: () => day1Now })
      const day1 = (await day1Run.handlers.events_list!.run({ source: "mentions", since: SINCE, limit: 100 }, day1Run.call("work"))) as {
        events: { external_id: string }[]
        cursor: string
        more: boolean
      }
      expect(day1.events.length).toBe(40)
      expect(day1.more).toBe(true)

      // Day 2 has fresh budget (200) and smaller limit (20) with maxCalls: 2 (`reads === 0` before daily budget runs out).
      const day2Run = harness({ dailyBudgetPath: budgetFile, dailyLimits: { mentions: 200 }, maxCalls: 2, provider, now: () => day2Now })
      const seen = day1.events.map((event) => event.external_id)
      let cursor = day1.cursor
      let more = true
      for (let i = 0; i < 6 && more; i += 1) {
        const page = (await day2Run.handlers.events_list!.run({ source: "mentions", since: SINCE, limit: 20, cursor }, day2Run.call("work"))) as {
          events: { external_id: string }[]
          cursor: string
          more: boolean
        }
        seen.push(...page.events.map((event) => event.external_id))
        cursor = page.cursor
        more = page.more
      }
      expect(more).toBe(false)
      expect(new Set(seen).size).toBe(80)
      expect(seen.length).toBe(80)
      expect(totalPostsReturnedByX).toBe(80)
    })
  })

  test("window() keeps disjoint skip spans `k` across consecutive byte-truncated paused days without re-fetching emitted spans", async () => {
    await withTempDir(async (dir) => {
      const budgetFile = join(dir, "skip-spans.json")
      const baseTime = Date.parse("2026-11-25T12:00:00.000Z")
      // `\u0007` is JSON-escaped to 6 bytes, so 4,096 chars (~24.6 KB/event) forces a 45-post page (~1.1 MB) over maxBytes (900,000).
      const bigText = "\u0007".repeat(4_096)
      const allPosts = makePosts(3001, 100).map((post) => ({ ...post, text: bigText }))
      const fetchCounts = new Map<string, number>()
      const base = harness()
      const provider: Provider = {
        ...base.fake,
        async page(account, feed, input, call) {
          const page = await pagedProvider(base.fake, { mentions: allPosts }).page(account, feed, input, call)
          for (const post of page.posts) fetchCounts.set(post.id, (fetchCounts.get(post.id) ?? 0) + 1)
          return page
        },
      }
      const seen: string[] = []
      const emittedDay1: string[] = []
      let sawSkipSpan = false
      let maxCursorLen = 0
      let cursor: string | undefined
      let more = true
      for (let day = 0; day < 8 && more; day += 1) {
        const at = baseTime + day * 86_400_000
        const run = harness({ dailyBudgetPath: budgetFile, dailyLimits: { mentions: 45 }, maxCalls: 2, provider, now: () => at })
        while (more) {
          let page: { events: { external_id: string }[]; cursor: string; more: boolean }
          try {
            page = (await run.handlers.events_list!.run({ source: "mentions", since: SINCE, limit: 100, ...(cursor === undefined ? {} : { cursor }) }, run.call("work"))) as {
              events: { external_id: string }[]
              cursor: string
              more: boolean
            }
          } catch (error) {
            if ((error as { refusal?: { code?: string } })?.refusal?.code === "RATE_LIMITED") break
            throw error
          }
          maxCursorLen = Math.max(maxCursorLen, page.cursor.length)
          const decoded = JSON.parse(Buffer.from(page.cursor, "base64url").toString("utf8")) as Record<string, unknown>
          if (Array.isArray(decoded["k"]) && decoded["k"].length > 0) sawSkipSpan = true
          const ids = page.events.map((event) => event.external_id)
          if (day === 0) emittedDay1.push(...ids)
          seen.push(...ids)
          cursor = page.cursor
          more = page.more
        }
      }
      expect(sawSkipSpan).toBe(true)
      expect(maxCursorLen).toBeLessThanOrEqual(1024)
      expect(more).toBe(false)
      expect(emittedDay1.length).toBeGreaterThan(0)
      expect(emittedDay1.length).toBeLessThan(45)
      expect(new Set(seen).size).toBe(100)
      expect(seen.length).toBe(100)
      for (const id of emittedDay1) {
        expect(fetchCounts.get(id)).toBe(1)
      }
    })
  })

  test("window() keeps encoded cursors under 1024 chars even across 10 consecutive byte-truncated paused days with 19-digit snowflakes", async () => {
    await withTempDir(async (dir) => {
      const budgetFile = join(dir, "skip-span-cap.json")
      const baseTime = Date.parse("2026-11-25T12:00:00.000Z")
      const snowflakeBase = 1900000000000000000n
      const bigText = "\u0007".repeat(4_096)
      const allPosts: Post[] = Array.from({ length: 520 }, (_, i) => ({
        id: String(snowflakeBase + BigInt(i)),
        text: bigText,
        created: baseTime - (520 - i) * 1_000,
        conversation: String(snowflakeBase + 10_000n + BigInt(i)),
        author: { id: "2002", username: "kai" },
      }))
      const base = harness()
      const provider = pagedProvider(base.fake, { mentions: allPosts })
      let cursor: string | undefined
      let maxCursorLen = 0
      let maxSpans = 0
      let sawFallback = false
      for (let day = 0; day < 11; day += 1) {
        const at = baseTime + day * 86_400_000
        const run = harness({ dailyBudgetPath: budgetFile, dailyLimits: { mentions: 45 }, maxCalls: 2, provider, now: () => at })
        const page = (await run.handlers.events_list!.run({ source: "mentions", since: SINCE, limit: 100, ...(cursor === undefined ? {} : { cursor }) }, run.call("work"))) as {
          events: { external_id: string }[]
          cursor: string
          more: boolean
        }
        maxCursorLen = Math.max(maxCursorLen, page.cursor.length)
        const decoded = JSON.parse(Buffer.from(page.cursor, "base64url").toString("utf8")) as Record<string, unknown>
        if (Array.isArray(decoded["k"])) maxSpans = Math.max(maxSpans, decoded["k"].length)
        if (day >= 9 && decoded["k"] === undefined && decoded["h"] === undefined && page.events.length === 0) sawFallback = true
        cursor = page.cursor
      }
      expect(maxSpans).toBe(8)
      expect(sawFallback).toBe(true)
      expect(maxCursorLen).toBeLessThanOrEqual(1024)
    })
  })

  test("clears persisted owner on NEEDS_SIGN_IN and SCOPE_MISSING across events_list, dms_inbox, and accounts_list", async () => {
    await withTempDir(async (dir) => {
      const ownerFile = join(dir, "owners-auth-clear.json")
      for (const code of ["NEEDS_SIGN_IN", "SCOPE_MISSING"] as const) {
        for (const handler of ["events_list", "dms_inbox", "accounts_list"] as const) {
          const seed = harness({ ownerStorePath: ownerFile })
          await seed.handlers.probe!.run({}, seed.call("work"))
          const before = harness({ ownerStorePath: ownerFile })
          const statusBefore = (await before.handlers.status!.run({}, before.call("work"))) as {
            accounts: { alias: string; owner?: { id: string } }[]
          }
          expect(statusBefore.accounts.find((entry) => entry.alias === "work")?.owner?.id).toBe("x:@anawork")

          const failingProvider: Provider = {
            ...before.fake,
            async me() {
              throw new ProviderError(code, `auth failed (${code})`, "Sign in again.")
            },
            async conversations() {
              throw new ProviderError(code, `auth failed (${code})`, "Sign in again.")
            },
          }
          const run = harness({ ownerStorePath: ownerFile, provider: failingProvider })
          if (handler === "accounts_list") {
            await run.handlers.accounts_list!.run({}, run.call("work"))
          } else if (handler === "dms_inbox") {
            await expect(run.handlers.dms_inbox!.run({}, run.call("work"))).rejects.toThrow()
          } else {
            await expect(run.handlers.events_list!.run({ source: "mentions", since: SINCE }, run.call("work"))).rejects.toThrow()
          }

          const restarted = harness({ ownerStorePath: ownerFile })
          const statusAfter = (await restarted.handlers.status!.run({}, restarted.call("work"))) as {
            accounts: { alias: string; owner?: { id: string } }[]
          }
          expect(statusAfter.accounts.find((entry) => entry.alias === "work")?.owner).toBeUndefined()
        }
      }
    })
  })

  test("rejects tampered window cursors with h without u or h < u, and degrades corrupt owners.json gracefully", async () => {
    await withTempDir(async (dir) => {
      const budgetFile = join(dir, "tamper.json")
      const ownerFile = join(dir, "owners-corrupt.json")
      writeFileSync(ownerFile, "{not json", { mode: 0o600 })
      const now = Date.parse("2026-11-25T12:00:00.000Z")
      const run = harness({ dailyBudgetPath: budgetFile, ownerStorePath: ownerFile, dailyLimits: { mentions: 5 }, maxCalls: 2, provider: pagedProvider(harness().fake, { mentions: makePosts(4001, 15) }), now: () => now })
      // Corrupt owners.json starts empty without crashing status.
      const status = (await run.handlers.status!.run({}, run.call("work"))) as { accounts: { alias: string; owner?: unknown }[] }
      expect(status.accounts.find((entry) => entry.alias === "work")?.owner).toBeUndefined()

      const page = (await run.handlers.events_list!.run({ source: "mentions", since: SINCE, limit: 100 }, run.call("work"))) as { cursor: string }
      const decoded = JSON.parse(Buffer.from(page.cursor, "base64url").toString("utf8")) as Record<string, unknown>
      const badCursors: Record<string, unknown>[] = [
        { ...decoded, u: undefined, h: "4005" },
        { ...decoded, u: "4010", h: "4005" },
        { ...decoded, p: "4010", u: "4010", h: "4012" },
        { ...decoded, u: "4010", h: "4012", k: [["4011", "4015"]] },
      ]
      // Check cursor validation with a fresh budget so preflight does not stop at RATE_LIMITED first.
      const checkRun = harness({ dailyBudgetPath: join(dir, "tamper-check.json"), ownerStorePath: ownerFile, dailyLimits: { mentions: 50 }, maxCalls: 2, provider: pagedProvider(harness().fake, { mentions: makePosts(4001, 15) }), now: () => now })
      for (const bad of badCursors) {
        const clean = Object.fromEntries(Object.entries(bad).filter(([, value]) => value !== undefined))
        const forged = Buffer.from(JSON.stringify(clean), "utf8").toString("base64url")
        const refused = await refusalOf(checkRun.handlers.events_list!.run({ source: "mentions", since: SINCE, cursor: forged }, checkRun.call("work")))
        expect(refused.code).toBe("CURSOR_INVALID")
      }
    })
  })

  test("withStateFileLock refuses symlinked lockfiles immediately with ELOOP and wraps record() errors as UNAVAILABLE", async () => {
    await withTempDir((dir) => {
      const target = join(dir, "target.txt")
      const stateFile = join(dir, "daily-limits.json")
      const lockPath = `${stateFile}.lock`
      writeFileSync(target, "do-not-touch\n", "utf8")
      symlinkSync(target, lockPath)

      const started = Date.now()
      let caughtCode: string | undefined
      try {
        withStateFileLock(stateFile, () => {
          throw new Error("should not execute")
        })
      } catch (error) {
        caughtCode = (error as NodeJS.ErrnoException).code
      }
      expect(caughtCode).toBe("ELOOP")
      expect(Date.now() - started).toBeLessThan(500)
      expect(readFileSync(target, "utf8")).toBe("do-not-touch\n")

      const budget = createDailyBudget({ filePath: stateFile, now: () => Date.parse("2026-11-25T12:00:00.000Z") })
      let refusalCode: string | undefined
      try {
        budget.record("work", "mentions", undefined, ["9001"])
      } catch (error) {
        refusalCode = (error as { refusal?: { code?: string } }).refusal?.code
      }
      expect(refusalCode).toBe("UNAVAILABLE")
    })
  })

  test("withStateFileLock reclaims stale locks and never unlinks a replacement lockfile", async () => {
    await withTempDir((dir) => {
      const stateFile = join(dir, "daily-limits.json")
      const lockPath = `${stateFile}.lock`
      writeFileSync(lockPath, "stale\n", { encoding: "utf8", mode: 0o600 })
      const staleDate = new Date(Date.now() - 60_000)
      utimesSync(lockPath, staleDate, staleDate)

      let ran = false
      withStateFileLock(stateFile, () => {
        ran = true
        // Simulate another process breaking our lock and acquiring a new one while we are inside `fn`.
        unlinkSync(lockPath)
        writeFileSync(lockPath, "replacement-owner\n", { encoding: "utf8", mode: 0o600 })
      })
      expect(ran).toBe(true)
      expect(existsSync(lockPath)).toBe(true)
      expect(readFileSync(lockPath, "utf8")).toBe("replacement-owner\n")
      expect(existsSync(`${lockPath}.reclaim`)).toBe(false)
    })
  })

  test("withStateFileLock waits and fails with EBUSY without deleting an active reclaim lock", async () => {
    await withTempDir((dir) => {
      const stateFile = join(dir, "daily-limits.json")
      const reclaimPath = `${stateFile}.lock.reclaim`
      writeFileSync(reclaimPath, `${hostname()}:${process.pid}:active\n`, { encoding: "utf8", mode: 0o600 })

      let caughtCode: string | undefined
      try {
        withStateFileLock(stateFile, () => {
          throw new Error("should not execute while reclaim lock exists")
        })
      } catch (error) {
        caughtCode = (error as NodeJS.ErrnoException).code
      }
      expect(caughtCode).toBe("EBUSY")
      expect(existsSync(reclaimPath)).toBe(true)
    })
  })

  test("withStateFileLock recovers from an abandoned reclaim lock left by a crashed process", async () => {
    await withTempDir((dir) => {
      const stateFile = join(dir, "daily-limits.json")
      const reclaimPath = `${stateFile}.lock.reclaim`
      // PID 2147483000 is unused; mtime older than STALE_RECLAIM_MS (15s) triggers safe recovery.
      writeFileSync(reclaimPath, `${hostname()}:2147483000:crashed\n`, { encoding: "utf8", mode: 0o600 })
      const oldDate = new Date(Date.now() - 20_000)
      utimesSync(reclaimPath, oldDate, oldDate)

      let ran = false
      withStateFileLock(stateFile, () => {
        ran = true
      })
      expect(ran).toBe(true)
      expect(existsSync(reclaimPath)).toBe(false)
    })
  })

  test("daily-limits rejects invalid calendar dates and unsafe integer options", async () => {
    await withTempDir((dir) => {
      const budgetFile = join(dir, "bad-date.json")
      writeFileSync(budgetFile, JSON.stringify({ version: 1, days: { "2026-02-30": {} } }), "utf8")
      const budget = createDailyBudget({ filePath: budgetFile, now: () => Date.parse("2026-11-25T12:00:00.000Z") })
      let code: string | undefined
      try {
        budget.check("work", "mentions")
      } catch (error) {
        code = (error as { refusal?: { code?: string } }).refusal?.code
      }
      expect(code).toBe("UNAVAILABLE")

      expect(() => dailyLimitsOf({ dailyLimits: { mentions: 1e30 } })).toThrow(/OPTIONS_INVALID/)
      expect(dailyLimitsOf({ dailyLimits: { mentions: -0 } }).defaults.mentions).toBe(0)
      expect(Object.is(dailyLimitsOf({ dailyLimits: { mentions: -0 } }).defaults.mentions, 0)).toBe(true)
    })
  })
})
