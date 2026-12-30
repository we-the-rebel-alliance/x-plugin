// Release path checks through the actual register and handler table over the stateful synthetic X.
//
// Each write action is previewed, accepted once, and repeated after a restart on the same durable journal: a completed
// plan replays its first answer and destination ids without another provider call, effect or simulated charge, while an
// accepted write whose response was lost stays used and is never resubmitted. The feed cursors are checked per source
// across an overlapping page, a restart and an account switch. No request leaves the machine.
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, test } from "vitest"
import { createRegisterFixture } from "../support/register-host.js"

const ARTICLE = { blocks: [{ key: "block_one", text: "Why evals matter.", type: "unstyled" }], entities: [] }
const CONVERSATION = "g1w2x3y4z5"
const MESSAGE = "message_once_1"
const SINCE = "2026-11-01T00:00:00.000Z"

interface ActionCase {
  readonly action: string
  readonly preview: string
  readonly commit: string
  readonly input: Readonly<Record<string, unknown>>
  readonly operation: string
  readonly target: (output: Readonly<Record<string, unknown>>) => string
  readonly reference?: string
}

const ACTIONS: readonly ActionCase[] = [
  {
    action: "x.post-create",
    preview: "plan_post_create",
    commit: "commit_post_create",
    input: { text: "Post only once." },
    operation: "create_posts",
    target: (output) => output["id"] as string,
  },
  {
    action: "x.post-reply",
    preview: "plan_post_reply",
    commit: "commit_post_reply",
    input: { text: "Reply only once.", reply_to: "9101" },
    operation: "create_posts",
    target: (output) => output["id"] as string,
    reference: "9101",
  },
  {
    action: "x.post-quote",
    preview: "plan_post_quote",
    commit: "commit_post_quote",
    input: { text: "Quote only once.", quote: "9101" },
    operation: "create_posts",
    target: (output) => output["id"] as string,
    reference: "9101",
  },
  {
    action: "x.post-edit",
    preview: "plan_post_edit",
    commit: "commit_post_edit",
    input: { text: "Edit only once.", edit_previous_post_id: "9101" },
    operation: "create_posts",
    target: (output) => output["id"] as string,
    reference: "9101",
  },
  {
    action: "x.chat-send",
    preview: "plan_chat_send",
    commit: "commit_chat_send",
    input: { conversation_id: CONVERSATION, message_id: MESSAGE, text: "Send only once." },
    operation: "send_chat_message",
    target: (output) => output["conversation_id"] as string,
    reference: MESSAGE,
  },
  {
    action: "x.bookmark-add",
    preview: "plan_bookmark_add",
    commit: "commit_bookmark_add",
    input: { post_id: "9201" },
    operation: "create_users_bookmark",
    target: (output) => output["post_id"] as string,
  },
  {
    action: "x.bookmark-remove",
    preview: "plan_bookmark_remove",
    commit: "commit_bookmark_remove",
    input: { post_id: "9101" },
    operation: "delete_users_bookmark",
    target: (output) => output["post_id"] as string,
  },
  {
    action: "x.chat-read",
    preview: "plan_chat_read",
    commit: "commit_chat_read",
    input: { conversation_id: CONVERSATION },
    operation: "mark_chat_conversation_read",
    target: (output) => output["conversation_id"] as string,
  },
  {
    action: "x.chat-archive",
    preview: "plan_chat_archive",
    commit: "commit_chat_archive",
    input: { conversation_id: CONVERSATION },
    operation: "archive_chat_conversation",
    target: (output) => output["conversation_id"] as string,
  },
  {
    action: "x.chat-unread",
    preview: "plan_chat_unread",
    commit: "commit_chat_unread",
    input: { conversation_id: CONVERSATION },
    operation: "mark_chat_conversation_unread",
    target: (output) => output["conversation_id"] as string,
  },
  {
    action: "x.chat-unarchive",
    preview: "plan_chat_unarchive",
    commit: "commit_chat_unarchive",
    input: { conversation_id: CONVERSATION },
    operation: "unarchive_chat_conversation",
    target: (output) => output["conversation_id"] as string,
  },
  {
    action: "x.article-draft",
    preview: "plan_article_draft",
    commit: "commit_article_draft",
    input: { title: "Why evals matter", content_state: ARTICLE },
    operation: "article_create_draft",
    target: (output) => output["id"] as string,
  },
]

type Fixture = Awaited<ReturnType<typeof createRegisterFixture>>

const USAGE_BY_TOOL: Readonly<Record<string, readonly { readonly per: string; readonly count: number }[]>> = {
  create_posts: [{ per: "post", count: 1 }],
  send_chat_message: [{ per: "message", count: 1 }],
  create_users_bookmark: [{ per: "bookmark", count: 1 }],
  delete_users_bookmark: [{ per: "bookmark", count: 1 }],
  mark_chat_conversation_read: [{ per: "conversation", count: 1 }],
  archive_chat_conversation: [{ per: "conversation", count: 1 }],
  mark_chat_conversation_unread: [{ per: "conversation", count: 1 }],
  unarchive_chat_conversation: [{ per: "conversation", count: 1 }],
  article_create_draft: [{ per: "article", count: 1 }],
}

/** Attach synthetic measured usage to the fake write answer for the bounded-cost commit path. */
function withSyntheticUsage(fixture: Fixture): void {
  const original = fixture.fake.write.bind(fixture.fake)
  fixture.fake.write = async (account, tool, input, call) => {
    const result = await original(account, tool, input, call)
    const units = USAGE_BY_TOOL[tool]
    return units === undefined ? result : { ...result, usage: { units } }
  }
}

const expectedEffect = (item: ActionCase, output: Readonly<Record<string, unknown>>) => ({
  account: "work",
  operation: item.operation,
  target: item.target(output),
  ...(item.reference === undefined ? {} : { reference: item.reference }),
})

const snapshot = (fixture: Fixture) => JSON.stringify({ work: fixture.fake.state("work"), personal: fixture.fake.state("personal") })

async function previewPlan(fixture: Fixture, item: ActionCase, account = "work"): Promise<string> {
  const preview = await fixture.runAction(item.action, "preview", { input: item.input, account })
  expect(preview.ok, `${item.action} preview: ${preview.ok ? "" : preview.failure.message}`).toBe(true)
  if (!preview.ok || preview.phase !== "preview") throw new Error(`${item.action} preview failed`)
  return preview.preview.planId
}

async function commitPlan(fixture: Fixture, item: ActionCase, planId: string, account = "work") {
  const token = fixture.signCommit({ action: item.action, method: item.commit, account, planId })
  return fixture.callRpc(item.commit, { planId }, { grant: token, consumer: "consumer:fixture" })
}

describe("account pinning for previews and commits", () => {
  test("two similar handles: post, reply and direct message previews make no provider call, and a declined or changed account makes no call or charge", async () => {
    let decline = true
    const fixture = await createRegisterFixture({
      permissionAssert: async (input) => {
        if (decline && input.action.startsWith("x.commit_")) throw new Error("the person declined this change")
      },
    })
    withSyntheticUsage(fixture)
    try {
      expect(fixture.fake.state("work").user).toEqual({ id: "1001", username: "AnaWork" })
      expect(fixture.fake.state("personal").user).toEqual({ id: "1002", username: "AnaPersonal" })
      const initial = snapshot(fixture)
      const paths = ACTIONS.filter((item) => ["x.post-create", "x.post-reply", "x.chat-send"].includes(item.action))
      for (const item of paths) {
        const planId = await previewPlan(fixture, item, "work")
        expect(fixture.fake.calls, `${item.action} preview calls`).toEqual([])
        expect(fixture.fake.effects(), `${item.action} preview effects`).toEqual([])
        expect(fixture.fake.billed(), `${item.action} preview charges`).toEqual([])
        expect(snapshot(fixture), `${item.action} preview state`).toBe(initial)

        const declined = await commitPlan(fixture, item, planId, "work")
        expect(declined.ok, `${item.action} declined`).toBe(false)
        if (!declined.ok) expect(declined.code).toBe("PERMISSION_DENIED")
        expect(fixture.fake.calls, `${item.action} declined calls`).toEqual([])
        expect(fixture.fake.effects(), `${item.action} declined effects`).toEqual([])
        expect(fixture.fake.billed(), `${item.action} declined charges`).toEqual([])
        expect(snapshot(fixture), `${item.action} declined state`).toBe(initial)

        decline = false
        const crossed = await commitPlan(fixture, item, planId, "personal")
        expect(crossed.ok, `${item.action} cross-account`).toBe(false)
        if (!crossed.ok) expect(crossed.code).toBe("ACCOUNT_MISMATCH")
        expect(fixture.fake.calls, `${item.action} cross-account calls`).toEqual([])
        expect(fixture.fake.effects(), `${item.action} cross-account effects`).toEqual([])
        expect(fixture.fake.billed(), `${item.action} cross-account charges`).toEqual([])
        expect(snapshot(fixture), `${item.action} cross-account state`).toBe(initial)
        decline = true
      }
    } finally {
      await fixture.dispose()
    }
  })

  test("a committed post, reply or direct message changes only the alias that previewed it", async () => {
    for (const item of ACTIONS.filter((entry) => ["x.post-create", "x.post-reply", "x.chat-send"].includes(entry.action))) {
      const fixture = await createRegisterFixture()
      withSyntheticUsage(fixture)
      try {
        const workBefore = JSON.stringify(fixture.fake.state("work"))
        const input = item.action === "x.chat-send" ? { ...item.input, conversation_id: "g9a8b7c6d5" } : item.input
        const personal = { ...item, input }
        const planId = await previewPlan(fixture, personal, "personal")
        const committed = await commitPlan(fixture, personal, planId, "personal")
        expect(committed.ok, `${item.action} personal commit: ${committed.ok ? "" : `${committed.code}: ${committed.message}`}`).toBe(true)
        if (!committed.ok) continue
        const output = (committed.value as { readonly output: Record<string, unknown> }).output
        expect(output["account"]).toBe("personal")
        const effects = fixture.fake.effects()
        expect(effects).toHaveLength(1)
        expect(effects[0]).toMatchObject({ account: "personal", operation: item.operation })
        expect(fixture.fake.effects("work")).toEqual([])
        expect(fixture.fake.billed("work")).toEqual([])
        expect(JSON.stringify(fixture.fake.state("work"))).toBe(workBefore)
      } finally {
        await fixture.dispose()
      }
    }
  })
})

describe("once-only writes across restarts", () => {
  test.each(ACTIONS)("$action accepts once, restarts, replays its exact answer and destination ids, and keeps one effect", async (item) => {
    const dir = mkdtempSync(join(tmpdir(), "x-release-replay-"))
    const journalPath = join(dir, "execution.sqlite")
    const first = await createRegisterFixture({ journalPath })
    withSyntheticUsage(first)
    let second: Fixture | undefined
    try {
      const initial = snapshot(first)
      const planId = await previewPlan(first, item)
      expect(first.fake.calls, `${item.action} preview calls`).toEqual([])
      expect(first.fake.effects(), `${item.action} preview effects`).toEqual([])
      expect(first.fake.billed(), `${item.action} preview charges`).toEqual([])
      expect(snapshot(first)).toBe(initial)

      const committed = await commitPlan(first, item, planId)
      expect(committed.ok, `${item.action} commit: ${committed.ok ? "" : `${committed.code}: ${committed.message}`}`).toBe(true)
      if (!committed.ok) return
      const output = (committed.value as { readonly output: Record<string, unknown> }).output
      expect(output["account"]).toBe("work")
      expect(first.fake.effects("work")).toEqual([expectedEffect(item, output)])
      expect(first.fake.effects("personal")).toEqual([])

      const callsAfterFirst = first.fake.calls.length
      const effectsAfterFirst = first.fake.effects()
      const billsAfterFirst = first.fake.billed()
      const stateAfterFirst = snapshot(first)
      const emittedAfterFirst = first.emitted.length
      await first.dispose()

      second = await createRegisterFixture({ journalPath, fake: first.fake })
      withSyntheticUsage(second)
      const replayed = await commitPlan(second, item, planId)
      expect(replayed.ok, `${item.action} replay: ${replayed.ok ? "" : `${replayed.code}: ${replayed.message}`}`).toBe(true)
      if (!replayed.ok) return
      expect((replayed.value as { readonly output: unknown }).output).toEqual(output)
      expect(first.fake.calls, `${item.action} replay calls`).toHaveLength(callsAfterFirst)
      expect(first.fake.effects(), `${item.action} replay effects`).toEqual(effectsAfterFirst)
      expect(first.fake.billed(), `${item.action} replay charges`).toEqual(billsAfterFirst)
      expect(snapshot(first), `${item.action} replay state`).toBe(stateAfterFirst)
      expect(first.emitted, `${item.action} replay nudges`).toHaveLength(emittedAfterFirst)
      expect(second.emitted, `${item.action} replay nudges after restart`).toEqual([])
    } finally {
      await second?.dispose()
      await first.dispose().catch(() => undefined)
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test.each(ACTIONS)("$action drops an accepted response and preserves the unknown outcome across a restart without resubmitting", async (item) => {
    const dir = mkdtempSync(join(tmpdir(), "x-release-lost-"))
    const journalPath = join(dir, "execution.sqlite")
    const first = await createRegisterFixture({ journalPath })
    withSyntheticUsage(first)
    let second: Fixture | undefined
    try {
      const planId = await previewPlan(first, item)
      first.fake.loseNextWriteResponse()
      const lost = await commitPlan(first, item, planId)
      expect(lost.ok, `${item.action} lost response`).toBe(false)
      if (!lost.ok) {
        expect(lost.code).toBe("UNAVAILABLE")
        expect(lost.message).toContain("outcome could not be confirmed")
      }
      const effectsAfterLoss = first.fake.effects()
      expect(effectsAfterLoss).toHaveLength(1)
      expect(effectsAfterLoss[0]?.account).toBe("work")
      expect(effectsAfterLoss[0]?.operation).toBe(item.operation)
      expect(first.fake.effects("personal")).toEqual([])
      expect(first.fake.calls.filter((entry) => entry.account === "work" && entry.tool === item.operation)).toHaveLength(1)
      expect(first.emitted).toEqual([])

      const callsAfterLoss = first.fake.calls.length
      const billsAfterLoss = first.fake.billed()
      const stateAfterLoss = snapshot(first)
      await first.dispose()

      second = await createRegisterFixture({ journalPath, fake: first.fake })
      withSyntheticUsage(second)
      const replay = await commitPlan(second, item, planId)
      expect(replay.ok, `${item.action} lost replay`).toBe(false)
      if (!replay.ok) expect(replay.code).toBe("PLAN_USED")
      expect(first.fake.calls, `${item.action} lost replay calls`).toHaveLength(callsAfterLoss)
      expect(first.fake.effects(), `${item.action} lost replay effects`).toEqual(effectsAfterLoss)
      expect(first.fake.billed(), `${item.action} lost replay charges`).toEqual(billsAfterLoss)
      expect(snapshot(first), `${item.action} lost replay state`).toBe(stateAfterLoss)
      expect(second.emitted, `${item.action} lost replay nudges`).toEqual([])
    } finally {
      await second?.dispose()
      await first.dispose().catch(() => undefined)
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe("events_list cursors per feed across overlap, restart and account switch", () => {
  const FEEDS = [
    {
      source: "mentions",
      initial: "9001",
      rest: ["9002"],
      overlapId: "9003",
      overlapText: "A mention after the cursor.",
      delivered: { id: "9001", text: "The queue migration is on for Thursday. The runbook is in the shared space.", created: Date.parse("2026-11-18T10:15:00.000Z"), conversation: "7001", author: { id: "2002", username: "kaim" } },
    },
    {
      source: "timeline",
      initial: "9201",
      rest: ["9202"],
      overlapId: "9203",
      overlapText: "A timeline post after the cursor.",
      delivered: { id: "9201", text: "A timeline post about a release.", created: Date.parse("2026-11-20T09:05:00.000Z"), conversation: "7201", author: { id: "2002", username: "kaim" } },
    },
    {
      source: "bookmarks",
      initial: "bookmark:9101",
      rest: ["bookmark:9102"],
      overlapId: "9103",
      overlapText: "A bookmark saved after the cursor.",
      delivered: { id: "9101", text: "A bookmarked note on billing units.", created: Date.parse("2026-11-19T08:40:00.000Z"), conversation: "7101", author: { id: "2002", username: "kaim" } },
    },
  ] as const

  test.each(FEEDS)("$source keeps every event once across an overlapping page, restart and account switch", async (feed) => {
    const dir = mkdtempSync(join(tmpdir(), "x-release-cursor-"))
    const journalPath = join(dir, "execution.sqlite")
    const first = await createRegisterFixture({ costAuthority: null, journalPath })
    let second: Fixture | undefined
    try {
      if (feed.source === "bookmarks") {
        first.fake.savePost("work", "bookmarks", {
          id: "9102",
          created: "2026-11-19T08:50:00.000Z",
          text: "A second bookmark before the cursor.",
          conversation: "7102",
        })
      }
      const page = async (fixture: Fixture, input: Record<string, unknown>, account = "work") => {
        const result = await fixture.callRpc("events_list", { source: feed.source, ...input, account })
        expect(result.ok, `${feed.source} ${account}: ${result.ok ? "" : `${result.code}: ${result.message}`}`).toBe(true)
        if (!result.ok) throw new Error(`${feed.source} read failed`)
        return result.value as { readonly events: readonly { readonly external_id: string }[]; readonly cursor: string; readonly more: boolean }
      }
      const initialInput = feed.source === "bookmarks" ? { since: SINCE, limit: 100 } : { since: SINCE, limit: 1 }
      const firstPage = await page(first, initialInput)
      expect(firstPage.events.map((event) => event.external_id)).toEqual(
        feed.source === "bookmarks" ? ["bookmark:9101", "bookmark:9102"] : [feed.initial],
      )
      if (feed.source !== "bookmarks") expect(firstPage.more).toBe(true)

      const callsBeforeSwitch = first.fake.calls.length
      const crossed = await first.callRpc("events_list", { source: feed.source, cursor: firstPage.cursor, account: "personal" })
      expect(crossed.ok, `${feed.source} cross-account cursor`).toBe(false)
      if (!crossed.ok) expect(crossed.code).toBe("CURSOR_INVALID")
      expect(first.fake.calls, `${feed.source} cross-account calls`).toHaveLength(callsBeforeSwitch)
      await first.dispose()

      const originalPage = first.fake.page.bind(first.fake)
      let overlapped = false
      const overlappingProvider = {
        ...first.fake,
        async page(
          account: Parameters<typeof first.fake.page>[0],
          source: Parameters<typeof first.fake.page>[1],
          input: Readonly<Record<string, unknown>>,
          call: unknown,
        ) {
          const result = await originalPage(account, source, input, call)
          if (source === feed.source && account === "work" && !overlapped) {
            overlapped = true
            return { ...result, posts: [...result.posts, feed.delivered], posts_read: result.posts_read + 1, authors_read: result.authors_read + 1 }
          }
          return result
        },
      }
      second = await createRegisterFixture({ costAuthority: null, journalPath, fake: first.fake, provider: overlappingProvider })
      if (feed.source === "bookmarks") {
        second.fake.savePost("work", "bookmarks", {
          id: feed.overlapId,
          created: "2026-11-19T08:55:00.000Z",
          text: feed.overlapText,
          conversation: "7103",
        })
        second.fake.savePost("work", "bookmarks", {
          id: "9104",
          created: "2026-11-19T08:56:00.000Z",
          text: "A fourth bookmark after the cursor.",
          conversation: "7104",
        })
      } else {
        second.fake.savePost("work", feed.source, {
          id: feed.overlapId,
          created: feed.source === "mentions" ? "2026-11-18T10:45:00.000Z" : "2026-11-20T09:30:00.000Z",
          text: feed.overlapText,
          conversation: feed.source === "mentions" ? "7003" : "7203",
        })
      }

      const collected = firstPage.events.map((event) => event.external_id)
      let cursor = firstPage.cursor
      const expected =
        feed.source === "bookmarks"
          ? ["bookmark:9101", "bookmark:9102", "bookmark:9103", "bookmark:9104"]
          : [feed.initial, ...feed.rest, feed.overlapId]
      for (let attempt = 0; attempt < 8 && collected.length < expected.length; attempt += 1) {
        const next = await page(second, { cursor, ...(feed.source === "bookmarks" ? { limit: 100 } : { limit: 1 }) })
        collected.push(...next.events.map((event) => event.external_id))
        cursor = next.cursor
        if (feed.source === "bookmarks" && !next.more) break
      }
      expect(collected).toEqual(expected)
      expect(new Set(collected).size).toBe(collected.length)
      expect(second.fake.calls.every((entry) => entry.account === "work"), `${feed.source} account leaks`).toBe(true)
      expect(second.fake.calls.some((entry) => entry.account === "personal"), `${feed.source} personal calls`).toBe(false)
    } finally {
      await second?.dispose()
      await first.dispose().catch(() => undefined)
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
