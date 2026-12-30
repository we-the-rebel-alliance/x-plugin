// Synthetic action execution: every preview is effect-free, every action commits once under a valid host-signed grant,
// duplicate plans replay without a second provider write, wrong-account and wrong-input grants are refused, a declined
// or cancelled ask leaves no effect, and an ambiguous write stays failed and is never retried automatically.
import { describe, expect, test } from "vitest"
import { createRegisterFixture } from "../support/register-host.js"
import { SYNTHETIC_BOUND } from "../support/paid.js"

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

/** Attach synthetic measured usage for USD-bounded signed-grant tests; fake-x itself omits usage, like stock OpenCode. */
function withSyntheticUsage(fake: Awaited<ReturnType<typeof createRegisterFixture>>["fake"]): void {
  const original = fake.write.bind(fake)
  fake.write = async (account, tool, input, call) => {
    const result = await original(account, tool, input, call)
    const units = USAGE_BY_TOOL[tool]
    return units === undefined ? result : { ...result, usage: { units } }
  }
}

const ARTICLE = { blocks: [{ key: "block_one", text: "Why evals matter.", type: "unstyled" }], entities: [] }

const ACTION_INPUT: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {
  "x.revoke": {},
  "x.post-create": { text: "A release note from the fixture." },
  "x.chat-send": { conversation_id: "g1w2x3y4z5", message_id: "message_fixture_1", text: "The rollout is on for Thursday." },
  "x.bookmark-add": { post_id: "9201" },
  "x.bookmark-remove": { post_id: "9101" },
  "x.chat-read": { conversation_id: "g1w2x3y4z5" },
  "x.chat-archive": { conversation_id: "g1w2x3y4z5" },
  "x.article-draft": { title: "Why evals matter", content_state: ARTICLE },
  "x.post-reply": { text: "A reply.", reply_to: "9101" },
  "x.post-quote": { text: "A quote.", quote: "9101" },
  "x.post-edit": { text: "An edit.", edit_previous_post_id: "9101" },
  "x.chat-unread": { conversation_id: "g1w2x3y4z5" },
  "x.chat-unarchive": { conversation_id: "g1w2x3y4z5" },
}

describe("reads, accounts and scopes through the real register", () => {
  test("two aliases need an account, an unknown alias is refused, and scope or snapshot params are refused before X", async () => {
    const fixture = await createRegisterFixture()
    try {
      const since = "2026-11-01T00:00:00.000Z"
      assertRefused(await fixture.callRpc("events_list", { source: "mentions", since }), "ACCOUNT_REQUIRED")
      assertRefused(await fixture.callRpc("events_list", { source: "mentions", since, account: "nobodyhere" }), "ACCOUNT_UNKNOWN")
      assertRefused(await fixture.callRpc("events_list", { source: "mentions", since, account: "work", scope: {} }), "INPUT_INVALID")
      assertRefused(await fixture.callRpc("events_list", { source: "mentions", since, account: "work", scope: { labels: ["work"] } }), "INPUT_INVALID")
      assertRefused(await fixture.callRpc("dms_inbox", { source: "dms", account: "work", cursor: "cursor" }), "INPUT_INVALID")
      assertRefused(await fixture.callRpc("dms_inbox", { source: "dms", account: "work", scope: {} }), "INPUT_INVALID")
      assertRefused(await fixture.callRpc("dms_inbox", { source: "dms" }), "ACCOUNT_REQUIRED")
      expect(fixture.fake.calls).toEqual([])
    } finally {
      await fixture.dispose()
    }
  })
})

describe("approved synthetic actions through the real register", () => {
  test("every action previews with no provider call and commits once; a repeated plan replays without another write", async () => {
    const fixture = await createRegisterFixture()
    withSyntheticUsage(fixture.fake)
    try {
      for (const [id, input] of Object.entries(ACTION_INPUT)) {
        const action = fixture.installed.manifest.actions.find((entry) => entry.id === id)
        expect(action, id).toBeDefined()
        if (action === undefined) continue
        const beforePreview = fixture.fake.calls.length
        const preview = await fixture.runAction(id, "preview", { input })
        expect(preview.ok, `${id} preview: ${preview.ok ? "" : preview.failure.message}`).toBe(true)
        if (!preview.ok || preview.phase !== "preview") continue
        expect(preview.preview.method).toBe(action.commit)
        expect(preview.preview.planId.length).toBeGreaterThan(0)
        if (id === "x.revoke") {
          expect(preview.preview.cost, id).toEqual({ class: "free" })
        } else {
          expect(preview.preview.cost, id).toEqual({ usd_micros: SYNTHETIC_BOUND })
        }
        expect(preview.preview.changes?.length).toBeGreaterThan(0)
        expect(fixture.fake.calls.length, `${id} preview must not call X`).toBe(beforePreview)

        const token = fixture.signCommit({ action: id, method: action.commit, account: "work", planId: preview.preview.planId })
        const committed = await fixture.runAction(id, "commit", { planId: preview.preview.planId, grantToken: token })
        expect(committed.ok, `${id} commit: ${committed.ok ? "" : committed.failure.message}`).toBe(true)
        if (!committed.ok || committed.phase !== "commit") continue
        expect(committed.result.output).toMatchObject({ account: "work" })
        const afterFirst = fixture.fake.calls.length

        const replay = fixture.signCommit({ action: id, method: action.commit, account: "work", planId: preview.preview.planId })
        const replayed = await fixture.runAction(id, "commit", { planId: preview.preview.planId, grantToken: replay })
        expect(replayed.ok, `${id} replay: ${replayed.ok ? "" : replayed.failure.message}`).toBe(true)
        if (replayed.ok && replayed.phase === "commit") expect(replayed.result).toEqual(committed.result)
        expect(fixture.fake.calls.length, `${id} replay must not call X again`).toBe(afterFirst)
      }
    } finally {
      await fixture.dispose()
    }
  })

  test("a valid grant commits the exact plan once and a spent grant is refused", async () => {
    const fixture = await createRegisterFixture()
    withSyntheticUsage(fixture.fake)
    try {
      const preview = await fixture.runAction("x.post-create", "preview", { input: { text: "A release note." } })
      expect(preview.ok).toBe(true)
      if (!preview.ok || preview.phase !== "preview") return
      expect(fixture.fake.state("work").posts).toEqual([])
      const token = fixture.signCommit({ action: "x.post-create", method: "commit_post_create", account: "work", planId: preview.preview.planId })
      const commit = await fixture.callRpc("commit_post_create", { planId: preview.preview.planId }, { grant: token, consumer: "consumer:fixture" })
      expect(commit.ok, commit.ok ? "" : `${commit.code}: ${commit.message}`).toBe(true)
      expect(fixture.fake.state("work").posts).toEqual([{ id: "9901", text: "A release note." }])
      expect(fixture.fake.calls.filter((call) => call.tool === "create_posts")).toHaveLength(1)
      expect(fixture.emitted.filter((entry) => entry.event === "changed").map((entry) => (entry.data as { capability: string }).capability)).toEqual(["x.mentions", "x.timeline"])
      const spent = await fixture.callRpc("commit_post_create", { planId: preview.preview.planId }, { grant: token, consumer: "consumer:fixture" })
      expect(spent.ok).toBe(false)
      if (!spent.ok) expect(spent.code).toBe("GRANT_INVALID")
      expect(fixture.fake.calls.filter((call) => call.tool === "create_posts")).toHaveLength(1)
    } finally {
      await fixture.dispose()
    }
  })

  test("a wrong account, changed input, wrong action, wrong manifest and expired grant are refused before any write", async () => {
    const fixture = await createRegisterFixture()
    try {
      const preview = await fixture.runAction("x.bookmark-add", "preview", { input: { post_id: "9201" } })
      expect(preview.ok).toBe(true)
      if (!preview.ok || preview.phase !== "preview") return
      const planId = preview.preview.planId
      const wrongAccount = fixture.signCommit({ action: "x.bookmark-add", method: "commit_bookmark_add", account: "personal", planId })
      assertRefused(await fixture.callRpc("commit_bookmark_add", { planId }, { grant: wrongAccount, consumer: "consumer:fixture" }), "ACCOUNT_MISMATCH")
      const wrongInput = fixture.signCommit({ action: "x.bookmark-add", method: "commit_bookmark_add", account: "work", planId, input: { planId: "other_plan" } })
      assertRefused(await fixture.callRpc("commit_bookmark_add", { planId }, { grant: wrongInput, consumer: "consumer:fixture" }), "GRANT_INVALID")
      const wrongAction = fixture.signCommit({ action: "x.chat-send", method: "commit_bookmark_add", account: "work", planId })
      assertRefused(await fixture.callRpc("commit_bookmark_add", { planId }, { grant: wrongAction, consumer: "consumer:fixture" }), "GRANT_INVALID")
      const wrongManifest = fixture.signCommit({ action: "x.bookmark-add", method: "commit_bookmark_add", account: "work", planId, manifest: `sha256:${"b".repeat(64)}` })
      assertRefused(await fixture.callRpc("commit_bookmark_add", { planId }, { grant: wrongManifest, consumer: "consumer:fixture" }), "GRANT_INVALID")
      const expired = fixture.signCommit({ action: "x.bookmark-add", method: "commit_bookmark_add", account: "work", planId, iat: 1_799_999_000, exp: 1_799_999_060 })
      assertRefused(await fixture.callRpc("commit_bookmark_add", { planId }, { grant: expired, consumer: "consumer:fixture" }), "GRANT_INVALID")
      const withAccount = fixture.signCommit({ action: "x.bookmark-add", method: "commit_bookmark_add", account: "work", planId, input: { planId, account: "work" } })
      assertRefused(await fixture.callRpc("commit_bookmark_add", { planId, account: "work" }, { grant: withAccount, consumer: "consumer:fixture" }), "PLAN_INVALID")
      expect(fixture.fake.calls).toEqual([])
      expect(fixture.fake.state("work").bookmarks).toEqual(["9101"])
    } finally {
      await fixture.dispose()
    }
  })

  test("a declined ask leaves no effect and the plan can still be committed later with a fresh grant", async () => {
    let decline = true
    const fixture = await createRegisterFixture({
      permissionAssert: async (input) => {
        if (decline && input.action === "x.commit_chat_send") throw new Error("the person declined this change")
      },
    })
    withSyntheticUsage(fixture.fake)
    try {
      const preview = await fixture.runAction("x.chat-send", "preview", { input: { conversation_id: "g1w2x3y4z5", message_id: "message_fixture_1", text: "Hello." } })
      expect(preview.ok).toBe(true)
      if (!preview.ok || preview.phase !== "preview") return
      const planId = preview.preview.planId
      const token = fixture.signCommit({ action: "x.chat-send", method: "commit_chat_send", account: "work", planId })
      const refused = await fixture.callRpc("commit_chat_send", { planId }, { grant: token, consumer: "consumer:fixture" })
      assertRefused(refused, "PERMISSION_DENIED")
      expect(fixture.fake.calls).toEqual([])
      expect(fixture.fake.state("work").messages).toEqual({})

      decline = false
      const freshToken = fixture.signCommit({ action: "x.chat-send", method: "commit_chat_send", account: "work", planId })
      const committed = await fixture.callRpc("commit_chat_send", { planId }, { grant: freshToken, consumer: "consumer:fixture" })
      expect(committed.ok, committed.ok ? "" : `${committed.code}: ${committed.message}`).toBe(true)
      expect(fixture.fake.state("work").messages["g1w2x3y4z5"]).toEqual([{ messageId: "message_fixture_1", text: "Hello." }])
    } finally {
      await fixture.dispose()
    }
  })

  test("cancelling a pending permission ask rejects it and never dispatches the write", async () => {
    let markStarted: (() => void) | undefined
    const startedPromise = new Promise<void>((resolve) => {
      markStarted = resolve
    })
    const pendingForever = new Promise<void>(() => undefined)
    let declinedAskID = ""
    const fixture = await createRegisterFixture({
      permissionAssert: async (input, askID) => {
        if (input.action !== "x.commit_bookmark_remove") return
        declinedAskID = askID
        markStarted?.()
        await pendingForever // left pending until the gate cancels it
      },
    })
    try {
      const preview = await fixture.runAction("x.bookmark-remove", "preview", { input: { post_id: "9101" } })
      expect(preview.ok).toBe(true)
      if (!preview.ok || preview.phase !== "preview") return
      const planId = preview.preview.planId
      const token = fixture.signCommit({ action: "x.bookmark-remove", method: "commit_bookmark_remove", account: "work", planId })
      const controller = new AbortController()
      const pending = fixture.callRpc("commit_bookmark_remove", { planId }, { grant: token, consumer: "consumer:fixture", signal: controller.signal })
      await startedPromise
      controller.abort()
      const refused = await pending
      expect(refused.ok).toBe(false)
      expect(declinedAskID).toMatch(/^ask_/)
      expect(fixture.replies).toContain(`${declinedAskID}:reject`)
      expect(fixture.fake.calls).toEqual([])
      expect(fixture.fake.state("work").bookmarks).toEqual(["9101"])
    } finally {
      await fixture.dispose()
    }
  })

  test("an aborted signal before a commit leaves no provider effect", async () => {
    const fixture = await createRegisterFixture()
    try {
      const preview = await fixture.runAction("x.post-create", "preview", { input: { text: "Never posted." } })
      expect(preview.ok).toBe(true)
      if (!preview.ok || preview.phase !== "preview") return
      const token = fixture.signCommit({ action: "x.post-create", method: "commit_post_create", account: "work", planId: preview.preview.planId })
      const controller = new AbortController()
      controller.abort()
      const refused = await fixture.callRpc("commit_post_create", { planId: preview.preview.planId }, { grant: token, consumer: "consumer:fixture", signal: controller.signal })
      expect(refused.ok).toBe(false)
      expect(fixture.fake.calls).toEqual([])
      expect(fixture.fake.state("work").posts).toEqual([])
    } finally {
      await fixture.dispose()
    }
  })

  test("a write that may have reached X stays failed and is never retried by a second commit of the plan", async () => {
    const fixture = await createRegisterFixture()
    try {
      const preview = await fixture.runAction("x.post-create", "preview", { input: { text: "An uncertain post." } })
      expect(preview.ok).toBe(true)
      if (!preview.ok || preview.phase !== "preview") return
      const planId = preview.preview.planId
      fixture.fake.loseNextWriteResponse()
      const firstToken = fixture.signCommit({ action: "x.post-create", method: "commit_post_create", account: "work", planId })
      const first = await fixture.callRpc("commit_post_create", { planId }, { grant: firstToken, consumer: "consumer:fixture" })
      assertRefused(first, "UNAVAILABLE")
      expect(fixture.fake.state("work").posts).toEqual([{ id: "9901", text: "An uncertain post." }])
      expect(fixture.fake.calls.filter((call) => call.tool === "create_posts")).toHaveLength(1)
      expect(fixture.emitted).toEqual([])

      const secondToken = fixture.signCommit({ action: "x.post-create", method: "commit_post_create", account: "work", planId })
      const second = await fixture.callRpc("commit_post_create", { planId }, { grant: secondToken, consumer: "consumer:fixture" })
      assertRefused(second, "PLAN_USED")
      expect(fixture.fake.calls.filter((call) => call.tool === "create_posts")).toHaveLength(1)
      expect(fixture.fake.state("work").posts).toHaveLength(1)
    } finally {
      await fixture.dispose()
    }
  })
})

function assertRefused(outcome: { readonly ok: boolean; readonly code?: string; readonly message?: string }, code: string): void {
  expect(outcome.ok, outcome.message).toBe(false)
  expect(outcome.code, outcome.message).toBe(code)
}
