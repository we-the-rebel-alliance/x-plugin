// The seven preview-then-commit actions against the synthetic X, and the `x.dms` inbox snapshot.
//
// A plan writes nothing: the tests prove the provider was never asked to write, then read the preview's own output,
// reaches, changes and cost. A commit carries only the plan the preview answered, so every commit here is the plan the
// register would hand it; the tests also prove that a plan for another action, for another account, or a repeated
// commit never reaches X.
import { describe, expect, test } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import * as z from "zod"
import { act, type ActHost } from "@we-the-rebel-alliance/plugin-contract/act"
import { verifyGrant } from "@we-the-rebel-alliance/plugin-contract/grant"
import { manifestHash, type Manifest } from "@we-the-rebel-alliance/plugin-contract/manifest"
import { COMMIT_INPUT, methodEntries, PLAN_OUTPUT } from "@we-the-rebel-alliance/plugin-contract/register"
import { createObservations } from "../../src/accounts.js"
import { dmsInboxHandler } from "../../src/handlers/dms_inbox.js"
import { manifest, VERSION } from "../../src/manifest.js"
import type { Provider } from "../../src/provider/index.js"
import { harness } from "../support/handlers.js"
import { SYNTHETIC_BOUND, SYNTHETIC_COST_AUTHORITY } from "../support/paid.js"

const root = fileURLToPath(new URL("../..", import.meta.url))
const POST = "9101"
const ADD_POST = "9201"
const CONVERSATION = "g1w2x3y4z5"
const MESSAGE = "message_test_1"
const ARTICLE = { blocks: [{ key: "block_one", text: "Why evals matter.", type: "unstyled" }], entities: [] }

const meteredCost = () => ({ usd_micros: SYNTHETIC_BOUND })

interface Preview {
  readonly method: string
  readonly output: Record<string, unknown>
  readonly reaches?: { id: string; label?: string }[]
  readonly changes: string[]
  readonly cost: { readonly usd_micros?: number; readonly class?: string }
  readonly trust: string
}

describe("dms_inbox", () => {
  test("answers the contract's inbox snapshot with the billed conversation count", async () => {
    const { handlers, fake, call } = harness()
    const before = fake.calls.length
    const answer = (await handlers.dms_inbox!.run({ source: "dms" }, call("work"))) as {
      account: string
      data: { unread: number | null; unit: string; label: string; items: { id: string; title: string; at: string; count?: number; important?: boolean }[] }
      asOf: string
      cost: { units: { per: string; count: number }[] }
      trust: string
    }
    expect(fake.calls.slice(before)).toEqual([
      {
        account: "work",
        tool: "get_chat_conversations",
        input: {
          max_results: 25,
          "chat_conversation.fields": ["id", "created_at", "updated_at", "unread", "group_name", "type"],
          "user.fields": ["username", "name"],
          expansions: ["participant_ids"],
        },
      },
    ])
    expect(answer.account).toBe("work")
    expect(answer.data.unread).toBe(1)
    expect(answer.data.unit).toBe("conversations")
    expect(answer.data.label).toBe("Chat")
    expect(answer.data.items.map((item) => [item.id, item.title, item.at, item.count, item.important])).toEqual([
      ["g1w2x3y4z5", "Runbook review", "2026-11-20T09:30:00.000Z", undefined, true],
      // A 1:1 chat names its participants when the group name is absent.
      ["1001-1002", "@AnaWork, @AnaPersonal", "2026-11-19T16:05:00.000Z", undefined, undefined],
    ])
    expect(answer.asOf).toBe("2026-11-25T12:00:00.000Z")
    expect(answer.cost.units).toEqual([{ per: "conversation", count: 2 }])
    expect(answer.trust).toBe("untrusted")
    expect(fake.billed("work").at(-1)).toEqual({ account: "work", tool: "get_chat_conversations", units: [{ per: "conversation", count: 2 }] })
  })

  test("the personal alias reads its own conversations, never another alias's", async () => {
    const { handlers, call } = harness()
    const answer = (await handlers.dms_inbox!.run({ source: "dms" }, call("personal"))) as { account: string; data: { items: { id: string }[] } }
    expect(answer.account).toBe("personal")
    expect(answer.data.items.map((item) => item.id)).toEqual(["g9a8b7c6d5"])
  })

  test("the snapshot accepts only its fixed source and no cursor, scope, limit or page parameter", async () => {
    const { handlers, fake, call } = harness()
    const before = fake.calls.length
    for (const input of [{ source: "mentions" }, { source: "dms", cursor: "abc" }, { source: "dms", limit: 1 }, { source: "dms", scope: {} }]) {
      const refused = await handlers.dms_inbox!.run(input, call("work")).catch((error: unknown) => error)
      expect(refused).toMatchObject({ refusal: { code: "INPUT_INVALID" } })
    }
    expect(fake.calls.length).toBe(before)
    expect(await handlers.dms_inbox!.run({}, call("work"))).toMatchObject({ account: "work" })
  })
})

describe("dms_inbox bounds", () => {
  /** A provider whose conversations read answers whatever the test hands it, and nothing else. */
  const stub = (conversations: { id: string; updated?: string; title?: string; unread?: boolean }[]) =>
    ({
      async conversations() {
        // The handler asks for 25 conversations, so this synthetic read reports the requested bound even when the
        // oversized fixture exercises the snapshot's item cap.
        return { conversations, conversations_read: Math.min(conversations.length, 25) }
      },
    }) as unknown as Provider

  const inboxOf = async (conversations: { id: string; updated?: string; title?: string; unread?: boolean }[]) => {
    const handler = dmsInboxHandler({
      manifest,
      provider: stub(conversations),
      observations: createObservations(),
      cost: SYNTHETIC_COST_AUTHORITY,
      now: () => Date.parse("2026-11-25T12:00:00.000Z"),
    })
    return (await handler.run(
      { source: "dms" },
      { account: "work", door: "rpc", sessionID: "ses_fixture", signal: new AbortController().signal },
    )) as unknown as { data: { unread: number | null; items: { id: string; title: string; at: string; count?: number; important?: boolean }[] } }
  }

  test("a title is flattened to one line of at most 120 characters, and never splits a pair", async () => {
    const answer = await inboxOf([
      { id: "g1", updated: "2026-11-20T09:30:00.000Z", title: `  a\n\nb\tc${"😀".repeat(200)}`, unread: false },
    ])
    const [item] = answer.data.items
    // biome-ignore lint/suspicious/noControlCharactersInRegex: the test proves the flattened title holds no control character
    expect(item?.title).not.toMatch(/[\u0000-\u001f\u007f]/)
    expect(item?.title.length).toBeLessThanOrEqual(120)
    expect(item?.title.startsWith("a b c")).toBe(true)
  })

  test("an item whose title or id holds a credential is dropped, and unread becomes null", async () => {
    const answer = await inboxOf([
      { id: "g1", updated: "2026-11-20T09:30:00.000Z", title: "token: abcdefghijklmnopqrstuvwxyz123456", unread: true },
      { id: "g2", updated: "2026-11-20T09:30:00.000Z", title: "password = hunter2hunter2", unread: true },
      { id: "g3", updated: "2026-11-20T09:30:00.000Z", title: "Runbook review", unread: true },
    ])
    expect(answer.data.items.map((item) => item.id)).toEqual(["g3"])
    expect(answer.data.unread).toBeNull()
  })

  test("one snapshot lists at most 25 conversations inside the source's 65,536 bytes", async () => {
    const page = Array.from({ length: 40 }, (_, index) => ({
      id: `g${String(index).padStart(3, "0")}${"x".repeat(50)}`,
      updated: "2026-11-20T09:30:00.000Z",
      title: "😀".repeat(60),
      unread: true,
    }))
    const answer = await inboxOf(page)
    expect(answer.data.items.length).toBe(25)
    expect(answer.data.unread).toBeNull()
    expect(new TextEncoder().encode(JSON.stringify(answer)).length).toBeLessThanOrEqual(65_536)
  })
})

describe("x.post-create", () => {
  test("the plan publishes nothing and answers the exact text, the reach and the bill", async () => {
    const { handlers, fake, call } = harness()
    const before = fake.calls.length
    const preview = (await handlers.plan_post_create!.run({ text: "A release note." }, call("work"))) as Preview
    expect(fake.calls.length).toBe(before)
    expect(preview).toEqual({
      method: "commit_post_create",
      output: { account: "work", text: "A release note.", trust: "untrusted" },
      reaches: [{ id: "x:public", label: "Anyone on X" }],
      changes: ["Publish post: A release note.", "Anyone on X can read it, on the profile and in followers' timelines."],
      cost: meteredCost(),
      trust: "untrusted",
    })
  })

  test("a long post splits across changes entries within the kit cap", async () => {
    const { handlers, call } = harness()
    const body = `START_${"x".repeat(590)}_END`
    expect(body.length).toBe(600)
    const preview = (await handlers.plan_post_create!.run({ text: body }, call("work"))) as Preview
    expect(preview.changes.length).toBeLessThanOrEqual(10)
    for (const line of preview.changes) expect(line.length).toBeLessThanOrEqual(500)
    expect(preview.changes[0]).toContain("Publish post: START_")
    const combined = preview.changes.slice(0, -1).join("").replace(/^Publish post: /, "")
    expect(combined).toBe(body)

    const huge = "y".repeat(10_000)
    const hugePreview = (await handlers.plan_post_create!.run({ text: huge }, call("work"))) as Preview
    expect(hugePreview.changes.length).toBeLessThanOrEqual(10)
    for (const line of hugePreview.changes) expect(line.length).toBeLessThanOrEqual(500)
    expect(hugePreview.changes.at(-2)).toContain("chars)")
  })

  test("a reply says the author is notified, and a quote with a reply is refused", async () => {
    const { handlers, call } = harness()
    const reply = (await handlers.plan_post_create!.run({ text: "A reply.", reply_to: POST }, call("work"))) as Preview
    expect(reply.output["reply_to"]).toBe(POST)
    expect(reply.changes[0]).toBe(`Reply to ${POST}: A reply.`)
    expect(reply.changes.join(" ")).toContain("The author of the post it replies to is notified.")
    const both = await handlers.plan_post_create!.run({ text: "Both.", reply_to: POST, quote: POST }, call("work")).catch((error: unknown) => error)
    expect(both).toMatchObject({ refusal: { code: "INPUT_INVALID" } })
  })

  test("media ids, edits and polls are previewed in changes and sent to create_posts", async () => {
    const { handlers, fake, call } = harness({ costAuthority: null })
    const mediaPreview = (await handlers.plan_post_create!.run({ media_ids: ["11111", "22222"] }, call("work"))) as Preview
    expect(mediaPreview.changes.join(" ")).toContain("Media: 2 attachments (11111, 22222).")
    const mediaCommit = (await handlers.commit_post_create!.run(
      { planId: "plan_media_1" },
      call("work", { plan: { ...(mediaPreview as object), planId: "plan_media_1" } }),
    )) as { output: Record<string, unknown> }
    expect(mediaCommit.output["id"]).toBe("9901")
    expect(fake.calls.at(-1)).toEqual({ account: "work", tool: "create_posts", input: { media: { media_ids: ["11111", "22222"] } } })

    const editPreview = (await handlers.plan_post_create!.run(
      { text: "Fixed typo.", edit_previous_post_id: "9101" },
      call("work"),
    )) as Preview
    expect(editPreview.changes[0]).toBe("Edit post 9101: Fixed typo.")
    expect(editPreview.changes.join(" ")).toContain("Edits previous post 9101.")
    await handlers.commit_post_create!.run(
      { planId: "plan_edit_1" },
      call("work", { plan: { ...(editPreview as object), planId: "plan_edit_1" } }),
    )
    expect(fake.calls.at(-1)).toEqual({
      account: "work",
      tool: "create_posts",
      input: { text: "Fixed typo.", edit_options: { previous_post_id: "9101" } },
    })

    const pollPreview = (await handlers.plan_post_create!.run(
      { text: "Which day?", poll: { options: ["Thu", "Fri"], duration_minutes: 60 } },
      call("work"),
    )) as Preview
    expect(pollPreview.changes.join(" ")).toContain("Poll (60 min): Thu | Fri.")
    await handlers.commit_post_create!.run(
      { planId: "plan_poll_1" },
      call("work", { plan: { ...(pollPreview as object), planId: "plan_poll_1" } }),
    )
    expect(fake.calls.at(-1)).toEqual({
      account: "work",
      tool: "create_posts",
      input: { text: "Which day?", poll: { options: ["Thu", "Fri"], duration_minutes: 60 } },
    })

    for (const bad of [
      {},
      { text: "Both.", media_ids: ["11111"], poll: { options: ["A", "B"], duration_minutes: 60 } },
      { text: "Bad media.", media_ids: ["not-an-id"] },
      { text: "Dup media.", media_ids: ["11111", "11111"] },
      { text: "Bad poll.", poll: { options: ["Only one"], duration_minutes: 60 } },
      { text: "Short poll.", poll: { options: ["A", "B"], duration_minutes: 1 } },
      { text: "Bad edit.", edit_previous_post_id: "not-an-id" },
    ]) {
      const refused = await handlers.plan_post_create!.run(bad, call("work")).catch((error: unknown) => error)
      expect(refused, JSON.stringify(bad)).toMatchObject({ refusal: { code: "INPUT_INVALID" } })
    }
  })

  test("empty and over-long text, and a malformed id, are refused before anything is planned", async () => {
    const { handlers, call } = harness()
    for (const input of [{ text: "   " }, { text: "A".repeat(25_001) }, { text: "A post.", reply_to: "not-an-id" }]) {
      const refused = await handlers.plan_post_create!.run(input, call("work")).catch((error: unknown) => error)
      expect(refused).toMatchObject({ refusal: { code: "INPUT_INVALID" } })
    }
  })

  test("the commit publishes the planned text once and answers the new public post's id", async () => {
    const { handlers, fake, sent, call } = harness({ costAuthority: null })
    const preview = await handlers.plan_post_create!.run({ text: "A release note." }, call("work"))
    const beforePersonal = fake.state("personal")
    const committed = (await handlers.commit_post_create!.run({ planId: "plan_post_1" }, call("work", { plan: { ...(preview as object), planId: "plan_post_1" } }))) as {
      output: { account: string; text: string; id: string; trust: string }
      trust: string
    }
    expect(committed.output).toEqual({
      account: "work",
      text: "A release note.",
      id: "9901",
      trust: "untrusted",
    })
    expect(committed.trust).toBe("untrusted")
    expect(fake.calls.at(-1)).toEqual({ account: "work", tool: "create_posts", input: { text: "A release note." } })
    expect(fake.state("work").posts).toEqual([{ id: "9901", text: "A release note." }])
    expect(fake.state("work").timeline).toContain("9901")
    expect(fake.state("personal")).toEqual(beforePersonal)
    expect(fake.billed("work").at(-1)).toMatchObject({ account: "work", tool: "create_posts", units: [{ per: "post", count: 1 }] })
    expect(sent.map((item) => (item.data as { capability: string; reason: string; account: string }))).toEqual([
      { capability: "x.mentions", account: "work", reason: "post" },
      { capability: "x.timeline", account: "work", reason: "post" },
    ])
  })

  test("a post with a link keeps the host-verified upper bound and fails safely when the response is lost", async () => {
    const { handlers, fake, call } = harness()
    const preview = (await handlers.plan_post_create!.run({ text: "Read https://example.test/runbook" }, call("work"))) as Preview
    expect(preview.cost).toEqual(meteredCost())
    fake.loseNextWriteResponse()
    const refused = await handlers.commit_post_create!.run({ planId: "plan_post_loss" }, call("work", { plan: { ...(preview as object), planId: "plan_post_loss" } })).catch((error: unknown) => error)
    expect(refused).toMatchObject({ code: "UNAVAILABLE" })
    expect(fake.state("work").posts).toHaveLength(1)
    expect(fake.calls.filter((entry) => entry.tool === "create_posts")).toHaveLength(1)
    expect(fake.billed("work").at(-1)).toMatchObject({ tool: "create_posts", units: [{ per: "post", count: 1 }] })
  })

  test("a plan for another action is never committed", async () => {
    const { handlers, fake, call } = harness()
    const chat = await handlers.plan_chat_send!.run({ conversation_id: CONVERSATION, message_id: MESSAGE, text: "Hello." }, call("work"))
    const before = fake.calls.length
    const refused = await handlers.commit_post_create!.run({ planId: "plan_x_1" }, call("work", { plan: { ...(chat as object), planId: "plan_x_1" } })).catch((error: unknown) => error)
    expect(refused).toMatchObject({ refusal: { code: "PLAN_INVALID" } })
    expect(fake.calls.length).toBe(before)
  })

  test("a plan another alias made is never committed", async () => {
    const { handlers, fake, call } = harness()
    const preview = await handlers.plan_post_create!.run({ text: "A release note." }, call("personal"))
    const before = fake.calls.length
    const refused = await handlers.commit_post_create!.run({ planId: "plan_y_1" }, call("work", { plan: { ...(preview as object), planId: "plan_y_1" } })).catch((error: unknown) => error)
    expect(refused).toMatchObject({ refusal: { code: "PLAN_INVALID" } })
    expect(fake.calls.length).toBe(before)
  })
})

describe("x.chat-send", () => {
  test("the plan names the conversation and the id, and sends nothing", async () => {
    const { handlers, fake, call } = harness()
    const before = fake.calls.length
    const preview = (await handlers.plan_chat_send!.run({ conversation_id: CONVERSATION, message_id: MESSAGE, text: "  Running late.  " }, call("work"))) as Preview
    expect(fake.calls.length).toBe(before)
    expect(preview.output).toEqual({ account: "work", conversation_id: CONVERSATION, message_id: MESSAGE, text: "Running late.", trust: "untrusted" })
    expect(preview.reaches).toEqual([{ id: `x-conversation:${CONVERSATION}`, label: `Conversation ${CONVERSATION}` }])
    expect(preview.changes).toEqual([`Send chat (${CONVERSATION}): Running late.`, "Everyone in the conversation is notified and can read it."])
    expect(preview.cost).toEqual(meteredCost())

    const longText = `CHAT_${"z".repeat(991)}_END`
    expect(longText.length).toBe(1000)
    const longPreview = (await handlers.plan_chat_send!.run({ conversation_id: CONVERSATION, message_id: MESSAGE, text: longText }, call("work"))) as Preview
    expect(longPreview.changes.length).toBeLessThanOrEqual(10)
    for (const line of longPreview.changes) expect(line.length).toBeLessThanOrEqual(500)
    const combined = longPreview.changes.slice(0, -1).join("").replace(`Send chat (${CONVERSATION}): `, "")
    expect(combined).toBe(longText)
  })

  test("encrypted chat events are previewed and sent through send_chat_message", async () => {
    const { handlers, fake, call } = harness({ costAuthority: null })
    const encoded = "ZW5jcnlwdGVkX2V2ZW50X3BheWxvYWQ="
    const preview = (await handlers.plan_chat_send!.run(
      { conversation_id: CONVERSATION, message_id: "message_enc_1", encoded_message_create_event: encoded },
      call("work"),
    )) as Preview
    expect(preview.changes.join(" ")).toContain("encoded_message_create_event")
    expect(preview.changes.join(" ")).toContain("encrypted")
    const committed = (await handlers.commit_chat_send!.run(
      { planId: "plan_chat_enc_1" },
      call("work", { plan: { ...(preview as object), planId: "plan_chat_enc_1" } }),
    )) as { output: Record<string, unknown> }
    expect(committed.output).toEqual({
      account: "work",
      conversation_id: CONVERSATION,
      message_id: "message_enc_1",
      encrypted: true,
      trust: "untrusted",
    })
    expect(fake.calls.at(-1)).toEqual({
      account: "work",
      tool: "send_chat_message",
      input: { id: CONVERSATION, message_id: "message_enc_1", encoded_message_create_event: encoded },
    })
    expect(fake.state("work").messages[CONVERSATION]).toEqual([{ messageId: "message_enc_1", encoded_message_create_event: encoded }])

    for (const bad of [
      { conversation_id: CONVERSATION, message_id: MESSAGE },
      { conversation_id: CONVERSATION, message_id: MESSAGE, text: "Hi", encoded_message_create_event: encoded },
    ]) {
      const refused = await handlers.plan_chat_send!.run(bad, call("work")).catch((error: unknown) => error)
      expect(refused).toMatchObject({ refusal: { code: "INPUT_INVALID" } })
    }
  })

  test("a message id X would refuse is refused here, before anything is sent", async () => {
    const { handlers, call } = harness()
    for (const messageId of ["short", "has space", "x".repeat(65)]) {
      const refused = await handlers.plan_chat_send!.run({ conversation_id: CONVERSATION, message_id: messageId, text: "Hello." }, call("work")).catch((error: unknown) => error)
      expect(refused).toMatchObject({ refusal: { code: "INPUT_INVALID" } })
    }
  })

  test("the commit sends the planned private message under the planned id and nudges the inbox", async () => {
    const { handlers, fake, sent, call } = harness({ costAuthority: null })
    const preview = await handlers.plan_chat_send!.run({ conversation_id: CONVERSATION, message_id: MESSAGE, text: "Running late." }, call("work"))
    await handlers.commit_chat_send!.run({ planId: "plan_chat_1" }, call("work", { plan: { ...(preview as object), planId: "plan_chat_1" } }))
    expect(fake.calls.at(-1)).toEqual({
      account: "work",
      tool: "send_chat_message",
      input: { id: CONVERSATION, message_id: MESSAGE, content: { message: { text: "Running late." } } },
    })
    expect(fake.state("work").messages[CONVERSATION]).toEqual([{ messageId: MESSAGE, text: "Running late." }])
    expect(fake.state("personal").messages).toEqual({})
    expect(fake.billed("work").at(-1)).toMatchObject({ tool: "send_chat_message", units: [{ per: "message", count: 1 }] })
    expect(sent.map((item) => (item.data as { capability: string; account: string }))).toEqual([{ capability: "x.dms", account: "work", reason: "send" }])
  })
})

describe("bookmarks", () => {
  test("the plan costs nothing and names the private account change, and the commit saves through X's own tool", async () => {
    const { handlers, fake, sent, call } = harness({ costAuthority: null })
    const before = fake.calls.length
    const preview = (await handlers.plan_bookmark_add!.run({ post_id: ADD_POST }, call("work"))) as Preview
    expect(fake.calls.length).toBe(before)
    expect(preview.output).toEqual({ account: "work", owner: "x-account:work", post_id: ADD_POST, trust: "untrusted" })
    expect(preview.reaches).toEqual([{ id: "x-account:work", label: "Account work" }])
    expect(preview.cost).toMatchObject({ kind: "unknown" })

    const committed = (await handlers.commit_bookmark_add!.run({ planId: "plan_add_1" }, call("work", { plan: { ...(preview as object), planId: "plan_add_1" } }))) as { output: Record<string, unknown> }
    expect(committed.output).toEqual({
      account: "work",
      owner: "x:@anawork",
      user_id: "1001",
      post_id: ADD_POST,
      trust: "untrusted",
    })
    expect(fake.calls.slice(before).map((entry) => entry.tool)).toEqual(["get_users_me", "create_users_bookmark"])
    expect(fake.calls.at(-1)?.input).toEqual({ id: "1001", tweet_id: ADD_POST })
    expect(fake.state("work").bookmarks).toEqual(["9101", ADD_POST])
    expect(fake.state("personal").bookmarks).toEqual(["9401"])
    expect(fake.billed("work").slice(-2)).toMatchObject([{ tool: "get_users_me", units: [{ per: "user", count: 1 }] }, { tool: "create_users_bookmark", units: [{ per: "bookmark", count: 1 }] }])
    expect(sent.map((item) => (item.data as { capability: string }).capability)).toEqual(["x.mentions", "x.timeline", "x.bookmarks"])
  })

  test("removing a bookmark reaches only the bookmarks source and empties that bookmark", async () => {
    const { handlers, fake, sent, call } = harness({ costAuthority: null })
    const preview = await handlers.plan_bookmark_remove!.run({ post_id: POST }, call("work"))
    await handlers.commit_bookmark_remove!.run({ planId: "plan_remove_1" }, call("work", { plan: { ...(preview as object), planId: "plan_remove_1" } }))
    expect(fake.calls.at(-1)).toEqual({ account: "work", tool: "delete_users_bookmark", input: { id: "1001", tweet_id: POST } })
    expect(fake.state("work").bookmarks).toEqual([])
    expect(fake.state("personal").bookmarks).toEqual(["9401"])
    expect(sent.map((item) => (item.data as { capability: string }).capability)).toEqual(["x.bookmarks"])
  })

  test("bookmark add and remove claim no reversibility because folder state and previous membership are not restored", async () => {
    const { handlers, fake, call } = harness({ costAuthority: null })
    for (const id of ["x.bookmark-add", "x.bookmark-remove"]) {
      const action = manifest.actions.find((entry) => entry.id === id)
      expect(action).toMatchObject({ reversible: false })
      expect(action?.undo).toBeUndefined()
    }
    const addPlan = await handlers.plan_bookmark_add!.run({ post_id: ADD_POST }, call("work"))
    await handlers.commit_bookmark_add!.run({ planId: "plan_add_1" }, call("work", { plan: { ...(addPlan as object), planId: "plan_add_1" } }))
    expect(fake.state("work").bookmarks).toContain(ADD_POST)
    const removePlan = await handlers.plan_bookmark_remove!.run({ post_id: ADD_POST }, call("work"))
    await handlers.commit_bookmark_remove!.run({ planId: "plan_remove_1" }, call("work", { plan: { ...(removePlan as object), planId: "plan_remove_1" } }))
    expect(fake.state("work").bookmarks).toEqual(["9101"])
  })
})

describe("chat state", () => {
  test("read discloses possible read receipt, archive notifies nobody, and both nudge the inbox", async () => {
    const { handlers, fake, sent, call } = harness({ costAuthority: null })
    for (const [plan, commit, tool, reason, expectedLine] of [
      ["plan_chat_read", "commit_chat_read", "mark_chat_conversation_read", "read", "The others in the conversation may see that you read it."],
      ["plan_chat_archive", "commit_chat_archive", "archive_chat_conversation", "archive", "nobody is notified"],
    ] as const) {
      const preview = (await handlers[plan]!.run({ conversation_id: CONVERSATION }, call("work"))) as Preview
      expect(preview.changes.join(" ")).toContain(expectedLine)
      if (plan === "plan_chat_read") expect(preview.changes.join(" ")).not.toContain("nobody is notified")
      expect(preview.cost).toMatchObject({ kind: "unknown" })
      const before = fake.calls.length
      const committed = (await handlers[commit]!.run({ planId: `plan_${tool}` }, call("work", { plan: { ...(preview as object), planId: `plan_${tool}` } }))) as {
        output: { cost?: unknown }
      }
      expect(committed.output.cost).toBeUndefined()
      expect(fake.calls.slice(before)).toEqual([{ account: "work", tool, input: { id: CONVERSATION } }])
      const last = sent.at(-1)?.data as { capability: string; reason: string; account: string } | undefined
      expect(last).toEqual({ capability: "x.dms", account: "work", reason })
    }
    const current = fake.state("work").conversations.find((conversation) => conversation.id === CONVERSATION)
    expect(current).toMatchObject({ id: CONVERSATION, unread: false, archived: true })
    expect(fake.state("personal").conversations.find((conversation) => conversation.id === CONVERSATION)).toBeUndefined()
    // A second snapshot excludes the archived conversation, while the other alias is untouched.
    const inbox = (await handlers.dms_inbox!.run({ source: "dms" }, call("work"))) as { data: { items: { id: string }[] } }
    expect(inbox.data.items.map((item) => item.id)).toEqual(["1001-1002"])
  })
})

describe("post reply, quote and edit actions", () => {
  test("each dedicated plan requires its target and the commit sends the planned create_posts input", async () => {
    const { handlers, fake, sent, call } = harness({ costAuthority: null })
    const cases = [
      ["plan_post_reply", "commit_post_reply", "x.post-reply", { text: "A reply.", reply_to: "9201" }, { text: "A reply.", reply: { in_reply_to_tweet_id: "9201" } }, "Reply to 9201: A reply.", "x.timeline"],
      ["plan_post_quote", "commit_post_quote", "x.post-quote", { text: "A quote.", quote: "9201" }, { text: "A quote.", quote_tweet_id: "9201" }, "Quote 9201: A quote.", "x.timeline"],
      ["plan_post_edit", "commit_post_edit", "x.post-edit", { text: "An edit.", edit_previous_post_id: "9201" }, { text: "An edit.", edit_options: { previous_post_id: "9201" } }, "Edit post 9201: An edit.", "x.bookmarks"],
    ] as const
    for (const [plan, commit, action, input, expectedWrite, firstLine, lastCapability] of cases) {
      const beforePreview = fake.calls.length
      const preview = (await handlers[plan]!.run(input, call("work"))) as Preview
      expect(preview.method, action).toBe(commit)
      expect(preview.changes[0], action).toBe(firstLine)
      expect(preview.cost).toMatchObject({ kind: "unknown", unit: "posts" })
      expect(fake.calls.length, `${action} preview must not call X`).toBe(beforePreview)
      const before = fake.calls.length
      const committed = (await handlers[commit]!.run({ planId: `plan_${action}` }, call("work", { plan: { ...(preview as object), planId: `plan_${action}` } }))) as {
        output: { id?: string }
      }
      expect(committed.output.id, action).toBeDefined()
      const written = fake.calls.slice(before)
      expect(written, action).toEqual([{ account: "work", tool: "create_posts", input: expectedWrite }])
      expect(sent.at(-1)?.data, action).toMatchObject({ capability: lastCapability, reason: "post" })
    }
  })

  test("a dedicated action refuses a plan missing its required target", async () => {
    const { handlers, call } = harness()
    for (const [plan, input] of [
      ["plan_post_reply", { text: "No target.", reply_to: "bad" }],
      ["plan_post_quote", { text: "No target.", quote: "bad" }],
      ["plan_post_edit", { text: "No target.", edit_previous_post_id: "bad" }],
    ] as const) {
      const refused = await handlers[plan]!.run(input, call("work")).catch((error: unknown) => error)
      expect(refused, plan).toMatchObject({ refusal: { code: "INPUT_INVALID" } })
    }
  })
})

describe("chat unread and unarchive actions", () => {
  test("each previews, commits through its X tool, and nudges the inbox", async () => {
    const { handlers, fake, sent, call } = harness({ costAuthority: null })
    for (const [plan, commit, tool, reason, expectedLine] of [
      ["plan_chat_unread", "commit_chat_unread", "mark_chat_conversation_unread", "unread", "nobody is notified"],
      ["plan_chat_unarchive", "commit_chat_unarchive", "unarchive_chat_conversation", "unarchive", "nobody is notified"],
    ] as const) {
      const preview = (await handlers[plan]!.run({ conversation_id: CONVERSATION }, call("work"))) as Preview
      expect(preview.changes.join(" ")).toContain(expectedLine)
      expect(preview.cost).toMatchObject({ kind: "unknown", unit: "calls" })
      const before = fake.calls.length
      await handlers[commit]!.run({ planId: `plan_${tool}` }, call("work", { plan: { ...(preview as object), planId: `plan_${tool}` } }))
      expect(fake.calls.slice(before)).toEqual([{ account: "work", tool, input: { id: CONVERSATION } }])
      expect(sent.at(-1)?.data).toEqual({ capability: "x.dms", account: "work", reason })
    }
    expect(fake.state("work").conversations.find((conversation) => conversation.id === CONVERSATION)).toMatchObject({ unread: true, archived: false })
  })
})

describe("x.article-draft", () => {
  test("the plan keeps the body, and the commit creates the draft and answers its id", async () => {
    const { handlers, fake, call } = harness({ costAuthority: null })
    const preview = (await handlers.plan_article_draft!.run({ title: "  Why evals matter  ", content_state: ARTICLE }, call("work"))) as Preview
    expect(preview.output).toMatchObject({ account: "work", title: "Why evals matter", blocks: 1 })
    expect(preview.reaches).toBeUndefined()
    expect(preview.changes[0]).toBe('Create a private Article draft titled "Why evals matter" with 1 block.')
    const before = fake.calls.length
    const committed = (await handlers.commit_article_draft!.run({ planId: "plan_article_1" }, call("work", { plan: { ...(preview as object), planId: "plan_article_1" } }))) as { output: Record<string, unknown> }
    expect(committed.output).toEqual({
      account: "work",
      title: "Why evals matter",
      blocks: 1,
      id: "article_9601",
      trust: "untrusted",
    })
    expect(fake.calls.slice(before)).toEqual([{ account: "work", tool: "article_create_draft", input: { title: "Why evals matter", content_state: ARTICLE } }])
    expect(fake.state("work").drafts).toEqual([{ title: "Why evals matter", content_state: ARTICLE }])
    expect(fake.state("personal").drafts).toEqual([])
    expect(preview.cost).toMatchObject({ kind: "unknown" })
  })

  test("a body X cannot read is refused before anything is created", async () => {
    const { handlers, call } = harness()
    for (const content_state of [{}, { blocks: [], entities: [] }, { blocks: [{ text: "No type." }], entities: [] }]) {
      const refused = await handlers.plan_article_draft!.run({ title: "A title", content_state }, call("work")).catch((error: unknown) => error)
      expect(refused).toMatchObject({ refusal: { code: "INPUT_INVALID" } })
    }
  })

  test("a body over 40,000 bytes is refused, so a stored plan never overflows the register's 65,536", async () => {
    const { handlers, call } = harness()
    const huge = { blocks: Array.from({ length: 5 }, (_, index) => ({ key: `b${index}`, text: "x".repeat(9_000), type: "unstyled" })), entities: [] }
    expect(new TextEncoder().encode(JSON.stringify(huge)).length).toBeGreaterThan(40_000)
    const refused = await handlers.plan_article_draft!.run({ title: "A long article", content_state: huge }, call("work")).catch((error: unknown) => error)
    expect(refused).toMatchObject({ refusal: { code: "INPUT_INVALID" } })
    // A block's own text beyond X's 10,000 characters is refused too.
    const longBlock = { blocks: [{ text: "x".repeat(10_001), type: "unstyled" }], entities: [] }
    expect(await handlers.plan_article_draft!.run({ title: "A block", content_state: longBlock }, call("work")).catch((error: unknown) => error)).toMatchObject({ refusal: { code: "INPUT_INVALID" } })
  })
})

describe("a commit re-validates its stored plan", () => {
  /** The plan a preview answered, as the register hands it to the commit, with fields the test overwrites. */
  const planOf = async (name: string, input: Record<string, unknown>, overrides: Record<string, unknown> = {}) => {
    const run = harness({ costAuthority: null })
    const preview = (await run.handlers[name]!.run(input, run.call("work"))) as unknown as Record<string, unknown>
    return { ...run, plan: { ...preview, output: { ...(preview["output"] as object), ...overrides }, planId: "plan_revalidated_1" } }
  }

  test("a post plan with empty text, an over-long body, a malformed id or conflicting media and poll never reaches X", async () => {
    for (const overrides of [
      { text: "   " },
      { text: "A".repeat(25_001) },
      { reply_to: "not-an-id" },
      { media_ids: ["11111"], poll: { options: ["A", "B"], duration_minutes: 60 } },
      { edit_previous_post_id: "not-an-id" },
    ]) {
      const { handlers, fake, call, plan } = await planOf("plan_post_create", { text: "A release note." }, overrides)
      const before = fake.calls.length
      const refused = await handlers.commit_post_create!.run({ planId: "plan_revalidated_1" }, call("work", { plan: plan as never })).catch((error: unknown) => error)
      expect(refused, JSON.stringify(overrides)).toMatchObject({ refusal: { code: "PLAN_INVALID" } })
      expect(fake.calls.length).toBe(before)
    }
  })

  test("a chat plan with a malformed id, message id, empty text or both text and encrypted event never reaches X", async () => {
    for (const overrides of [
      { conversation_id: "not-a-conversation" },
      { message_id: "short" },
      { text: "  " },
      { text: "Hello.", encoded_message_create_event: "ZW5jcnlwdGVk" },
    ]) {
      const { handlers, fake, call, plan } = await planOf("plan_chat_send", { conversation_id: CONVERSATION, message_id: MESSAGE, text: "Hello." }, overrides)
      const before = fake.calls.length
      const refused = await handlers.commit_chat_send!.run({ planId: "plan_revalidated_1" }, call("work", { plan: plan as never })).catch((error: unknown) => error)
      expect(refused, JSON.stringify(overrides)).toMatchObject({ refusal: { code: "PLAN_INVALID" } })
      expect(fake.calls.length).toBe(before)
    }
  })

  test("an Article plan with an empty title or a body of no block never reaches X", async () => {
    for (const [overrides, code] of [
      [{ title: "   " }, "PLAN_INVALID"],
      [{ title: "A".repeat(201) }, "PLAN_INVALID"],
      [{ content_state: { blocks: [], entities: [] } }, "PLAN_INVALID"],
      // A stored body that is not a list of blocks still has to be X's shape, and the commit re-checks it.
      [{ content_state: { blocks: [{ text: "No type." }], entities: [] } }, "INPUT_INVALID"],
    ] as const) {
      const { handlers, fake, call, plan } = await planOf("plan_article_draft", { title: "A title", content_state: ARTICLE }, overrides)
      const before = fake.calls.length
      const refused = await handlers.commit_article_draft!.run({ planId: "plan_revalidated_1" }, call("work", { plan: plan as never })).catch((error: unknown) => error)
      expect(refused, JSON.stringify(overrides)).toMatchObject({ refusal: { code } })
      expect(fake.calls.length).toBe(before)
    }
  })

  test("a chat plan in a group id and a 1:1 id is committed as the plan says", async () => {
    for (const conversation of ["g1w2x3y4z5", "1001-1002", "8001"]) {
      const { handlers, fake, call, plan } = await planOf("plan_chat_read", { conversation_id: CONVERSATION }, { conversation_id: conversation })
      await handlers.commit_chat_read!.run({ planId: "plan_revalidated_1" }, call("work", { plan: plan as never }))
      expect(fake.calls.at(-1)).toEqual({ account: "work", tool: "mark_chat_conversation_read", input: { id: conversation } })
    }
  })
})

describe("the recorded grants", () => {
  test("the fixture's host key proves one valid grant and exactly the four refusals #40 names", async () => {
    const fixture = JSON.parse(readFileSync(join(root, "fixtures", "conformance.json"), "utf8")) as {
      grants: { publicKey: string; cases: { name: string; token: string; input: unknown; request: Record<string, unknown>; store: { used: string[] }; expect: { ok: boolean; code?: string } }[] }
    }
    expect(fixture.grants.publicKey).toMatch(/^-----BEGIN PUBLIC KEY-----/)
    expect(fixture.grants.cases.map((item) => item.name)).toEqual(["valid", "wrong audience", "replayed", "expired", "digest mismatch"])
    for (const item of fixture.grants.cases) {
      const used = new Set(item.store.used)
      const request = {
        grant: item.token,
        input: item.input,
        keys: { keys: { host_2026_12: fixture.grants.publicKey } },
        store: {
          async consume(claims: { readonly jti: string }) {
            if (used.has(claims.jti)) return false
            used.add(claims.jti)
            return true
          },
        },
        ...item.request,
      }
      const outcome = await verifyGrant(request as never)
      if (item.expect.ok) expect(outcome.ok, `${item.name}: ${outcome.ok ? "" : outcome.reason}`).toBe(true)
      else expect(outcome).toMatchObject({ ok: false, code: item.expect.code })
    }
  })
})

describe("every action through the register", () => {
  test("a preview answers the contract's plan shape, and a commit takes only its planId", () => {
    const entries = methodEntries(manifest, harness().handlers)
    for (const action of manifest.actions) {
      const preview = entries.find((entry) => entry.name === action.preview)
      const commit = entries.find((entry) => entry.name === action.commit)
      expect(preview, action.preview).toBeDefined()
      expect(commit, action.commit).toBeDefined()
      if (preview === undefined || commit === undefined) return
      expect(preview.item.plans).toBe(true)
      expect(preview.commit).toBe(action.commit)
      expect(preview.output).toEqual(PLAN_OUTPUT)
      expect(commit.item.commits).toBe(action.preview)
      expect(commit.input).toEqual(COMMIT_INPUT)
    }
  })

  test("a commit declares no account, because its plan already names one", () => {
    for (const action of manifest.actions.filter((entry) => entry.commit !== "revoke")) {
      expect(`${action.commit}: ${manifest.methods[action.commit]?.accounts ?? "none"}`).toBe(`${action.commit}: none`)
    }
  })

  test("the handler table declares exactly the manifest's non-MCP methods", () => {
    const table = Object.keys(harness().handlers).sort()
    const declared = Object.keys(manifest.methods).filter((name) => !name.startsWith("mcp:")).sort()
    expect(table).toEqual(declared)
    for (const [name, handler] of Object.entries(harness().handlers)) expect(`${name}: ${handler.description.length > 40}`).toBe(`${name}: true`)
  })
})

/** The input each of the seven actions' previews takes, so an end-to-end `act` call can preview every one. */
const ACTION_INPUT: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {
  "x.post-create": { text: "A release note from the fixture." },
  "x.chat-send": { conversation_id: CONVERSATION, message_id: MESSAGE, text: "The rollout is on for Thursday." },
  "x.bookmark-add": { post_id: POST },
  "x.bookmark-remove": { post_id: POST },
  "x.chat-read": { conversation_id: CONVERSATION },
  "x.chat-archive": { conversation_id: CONVERSATION },
  "x.article-draft": { title: "Why evals matter", content_state: ARTICLE },
  "x.post-reply": { text: "A reply.", reply_to: POST },
  "x.post-quote": { text: "A quote.", quote: POST },
  "x.post-edit": { text: "An edit.", edit_previous_post_id: POST },
  "x.chat-unread": { conversation_id: CONVERSATION },
  "x.chat-unarchive": { conversation_id: CONVERSATION },
}

/** An `act` host over the real handlers: the preview runs the plan, the commit runs the commit it answered. */
function actHost(): { readonly host: ActHost } {
  const run = harness({ costAuthority: null })
  let plan: unknown
  const host: ActHost = {
    async openSession() {
      return { sessionID: "ses_act_fixture", async close() {} }
    },
    async status() {
      return { accounts: [{ alias: "work", state: "ready" }] }
    },
    async call(request) {
      const handler = run.handlers[request.method]
      if (handler === undefined) throw new Error(`no handler ${request.method}`)
      if (!request.method.startsWith("commit_")) {
        const preview = (await handler.run(request.input, run.call("work"))) as Record<string, unknown>
        plan = { ...preview, planId: "plan_act_fixture", method: preview["method"] }
        return plan
      }
      return await handler.run(request.input, run.call("work", { plan: plan as never }))
    },
  }
  return { host }
}

describe("every new action through act", () => {
  test("each action's schema accepts the answer its commit gives act", async () => {
    const run = harness({ costAuthority: null })
    for (const action of manifest.actions.filter((entry) => entry.commit !== "revoke")) {
      const input = ACTION_INPUT[action.id]
      expect(input, action.id).toBeDefined()
      if (input === undefined) continue
      const preview = (await run.handlers[action.preview]!.run(input, run.call("work"))) as { output: unknown }
      const plan = { ...(preview as unknown as Record<string, unknown>), planId: `plan_${action.id}`, method: action.commit }
      const commitAnswer = (await run.handlers[action.commit]!.run({ planId: `plan_${action.id}` }, run.call("work", { plan: plan as never }))) as {
        output: unknown
        trust: string
      }
      // The schema `act` checks: the action's declared output, read exactly as the contract reads it.
      const schema = z.fromJSONSchema(action.output as never)
      expect(schema.safeParse(preview.output).success, `${action.id} preview output`).toBe(true)
      expect(commitAnswer.trust).toBe("untrusted")
      expect(schema.safeParse(commitAnswer.output).success, `${action.id} commit output`).toBe(true)
    }
  })

  test("act previews and commits every one of the seven, and the commit's own output passes the action schema", async () => {
    const { host } = actHost()
    const installed = { package: "@we-the-rebel-alliance/x-plugin", version: VERSION, directory: process.cwd(), manifest: manifest as Manifest, hash: manifestHash(manifest) }
    for (const action of manifest.actions.filter((entry) => entry.commit !== "revoke")) {
      const input = ACTION_INPUT[action.id]
      if (input === undefined) continue
      const grant = { consumer: "consumer:test", action: action.id, account: "work", manifestHash: installed.hash }
      const preview = await act(host, { installed, action: action.id, grant, consumer: "consumer:test", phase: "preview", input })
      expect(preview.ok, `${action.id}: ${preview.ok ? "" : preview.failure.message}`).toBe(true)
      if (!preview.ok || preview.phase !== "preview") continue
      expect(preview.preview.method).toBe(action.commit)
      const commit = await act(host, {
        installed,
        action: action.id,
        grant,
        consumer: "consumer:test",
        phase: "commit",
        planId: preview.preview.planId,
        grantToken: "fixture",
      })
      expect(commit.ok, `${action.id}: ${commit.ok ? "" : commit.failure.message}`).toBe(true)
      if (commit.ok && commit.phase === "commit") {
        const schema = z.fromJSONSchema(action.output as never)
        expect(schema.safeParse(commit.result.output).success, `${action.id} commit output`).toBe(true)
      }
    }
  })
})
