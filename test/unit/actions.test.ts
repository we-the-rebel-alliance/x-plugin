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
import { verifyGrant } from "@we-the-rebel-alliance/plugin-contract/grant"
import { COMMIT_INPUT, methodEntries, PLAN_OUTPUT } from "@we-the-rebel-alliance/plugin-contract/register"
import { manifest } from "../../src/manifest.js"
import { harness } from "../support/handlers.js"

const root = fileURLToPath(new URL("../..", import.meta.url))
const POST = "9101"
const CONVERSATION = "8001"
const MESSAGE = "message_test_1"
const ARTICLE = { blocks: [{ key: "block_one", text: "Why evals matter.", type: "unstyled" }], entities: [] }

interface Preview {
  readonly method: string
  readonly output: Record<string, unknown>
  readonly reaches?: { id: string; label?: string }[]
  readonly changes: string[]
  readonly cost: string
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
      { account: "work", tool: "get_chat_conversations", input: { max_results: 25, "chat_conversation.fields": "id,created_at,updated_at", "user.fields": "username,name" } },
    ])
    expect(answer.account).toBe("work")
    expect(answer.data.unread).toBe(2)
    expect(answer.data.unit).toBe("conversations")
    expect(answer.data.label).toBe("Chat")
    expect(answer.data.items.map((item) => [item.id, item.at, item.count, item.important])).toEqual([
      ["8001", "2026-11-20T09:30:00.000Z", 2, true],
      ["8002", "2026-11-19T16:05:00.000Z", 0, undefined],
    ])
    expect(answer.asOf).toBe("2026-11-25T12:00:00.000Z")
    expect(answer.cost.units).toEqual([{ per: "conversation", count: 2 }])
    expect(answer.trust).toBe("untrusted")
  })

  test("the personal alias reads its own conversations, never another alias's", async () => {
    const { handlers, call } = harness()
    const answer = (await handlers.dms_inbox!.run({ source: "dms" }, call("personal"))) as { account: string; data: { items: { id: string }[] } }
    expect(answer.account).toBe("personal")
    expect(answer.data.items.map((item) => item.id)).toEqual(["8101"])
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
      changes: ["Publish the post from this X account.", "Anyone on X can read it, on the profile and in followers' timelines."],
      cost: "X bills a post create at $0.015, or $0.200 when the text holds a link.",
      trust: "untrusted",
    })
  })

  test("a reply says the author is notified, and a quote with a reply is refused", async () => {
    const { handlers, call } = harness()
    const reply = (await handlers.plan_post_create!.run({ text: "A reply.", reply_to: POST }, call("work"))) as Preview
    expect(reply.output["reply_to"]).toBe(POST)
    expect(reply.changes).toContain("The author of the post it replies to is notified.")
    const both = await handlers.plan_post_create!.run({ text: "Both.", reply_to: POST, quote: POST }, call("work")).catch((error: unknown) => error)
    expect(both).toMatchObject({ refusal: { code: "INPUT_INVALID" } })
  })

  test("empty and over-long text, and a malformed id, are refused before anything is planned", async () => {
    const { handlers, call } = harness()
    for (const input of [{ text: "   " }, { text: "A".repeat(25_001) }, { text: "A post.", reply_to: "not-an-id" }]) {
      const refused = await handlers.plan_post_create!.run(input, call("work")).catch((error: unknown) => error)
      expect(refused).toMatchObject({ refusal: { code: "INPUT_INVALID" } })
    }
  })

  test("the commit publishes the planned text and answers the new post's id", async () => {
    const { handlers, fake, sent, call } = harness()
    const preview = await handlers.plan_post_create!.run({ text: "A release note." }, call("work"))
    const committed = (await handlers.commit_post_create!.run({ planId: "plan_post_1" }, call("work", { plan: { ...(preview as object), planId: "plan_post_1" } }))) as {
      output: { account: string; text: string; id: string; trust: string }
      trust: string
    }
    expect(committed.output).toEqual({ account: "work", text: "A release note.", id: "9901", trust: "untrusted" })
    expect(committed.trust).toBe("untrusted")
    expect(fake.calls.at(-1)).toEqual({ account: "work", tool: "create_posts", input: { text: "A release note." } })
    expect(sent.map((item) => (item.data as { capability: string; reason: string }))).toEqual([
      { capability: "x.mentions", account: "work", reason: "post" },
      { capability: "x.timeline", account: "work", reason: "post" },
    ])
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
    expect(preview.changes).toEqual(["Send the message in the chat conversation from this X account.", "Everyone in the conversation is notified and can read it."])
    expect(preview.cost).toBe("X bills a chat message at $0.015 per request.")
  })

  test("a message id X would refuse is refused here, before anything is sent", async () => {
    const { handlers, call } = harness()
    for (const messageId of ["short", "has space", "x".repeat(65)]) {
      const refused = await handlers.plan_chat_send!.run({ conversation_id: CONVERSATION, message_id: messageId, text: "Hello." }, call("work")).catch((error: unknown) => error)
      expect(refused).toMatchObject({ refusal: { code: "INPUT_INVALID" } })
    }
  })

  test("the commit sends the planned message under the planned id and nudges the inbox", async () => {
    const { handlers, fake, sent, call } = harness()
    const preview = await handlers.plan_chat_send!.run({ conversation_id: CONVERSATION, message_id: MESSAGE, text: "Running late." }, call("work"))
    await handlers.commit_chat_send!.run({ planId: "plan_chat_1" }, call("work", { plan: { ...(preview as object), planId: "plan_chat_1" } }))
    expect(fake.calls.at(-1)).toEqual({
      account: "work",
      tool: "send_chat_message",
      input: { id: CONVERSATION, message_id: MESSAGE, content: { message: { text: "Running late." } } },
    })
    expect(sent.map((item) => (item.data as { capability: string }).capability)).toEqual(["x.dms"])
  })
})

describe("bookmarks", () => {
  test("the plan costs nothing and names the account, and the commit saves through X's own tool", async () => {
    const { handlers, fake, sent, call } = harness()
    const before = fake.calls.length
    const preview = (await handlers.plan_bookmark_add!.run({ post_id: POST }, call("work"))) as Preview
    expect(fake.calls.length).toBe(before)
    expect(preview.output).toEqual({ account: "work", owner: "x-account:work", post_id: POST, trust: "untrusted" })
    expect(preview.reaches).toEqual([{ id: "x-account:work", label: "Account work" }])
    expect(preview.cost).toContain("$0.005")

    const committed = (await handlers.commit_bookmark_add!.run({ planId: "plan_add_1" }, call("work", { plan: { ...(preview as object), planId: "plan_add_1" } }))) as { output: Record<string, unknown> }
    expect(committed.output).toEqual({ account: "work", owner: "x:@anawork", user_id: "1001", post_id: POST, trust: "untrusted" })
    expect(fake.calls.slice(before).map((entry) => entry.tool)).toEqual(["get_users_me", "create_users_bookmark"])
    expect(fake.calls.at(-1)?.input).toEqual({ id: "1001", tweet_id: POST })
    expect(sent.map((item) => (item.data as { capability: string }).capability)).toEqual(["x.mentions", "x.timeline", "x.bookmarks"])
  })

  test("removing a bookmark reaches only the bookmarks source", async () => {
    const { handlers, fake, sent, call } = harness()
    const preview = await handlers.plan_bookmark_remove!.run({ post_id: POST }, call("work"))
    await handlers.commit_bookmark_remove!.run({ planId: "plan_remove_1" }, call("work", { plan: { ...(preview as object), planId: "plan_remove_1" } }))
    expect(fake.calls.at(-1)).toEqual({ account: "work", tool: "delete_users_bookmark", input: { id: "1001", tweet_id: POST } })
    expect(sent.map((item) => (item.data as { capability: string }).capability)).toEqual(["x.bookmarks"])
  })
})

describe("chat state", () => {
  test("read and archive change only the account's own view and nudge the inbox", async () => {
    const { handlers, fake, sent, call } = harness()
    for (const [plan, commit, tool, reason] of [
      ["plan_chat_read", "commit_chat_read", "mark_chat_conversation_read", "read"],
      ["plan_chat_archive", "commit_chat_archive", "archive_chat_conversation", "archive"],
    ] as const) {
      const preview = (await handlers[plan]!.run({ conversation_id: CONVERSATION }, call("work"))) as Preview
      expect(preview.changes.join(" ")).toContain("nobody is notified")
      const before = fake.calls.length
      await handlers[commit]!.run({ planId: `plan_${tool}` }, call("work", { plan: { ...(preview as object), planId: `plan_${tool}` } }))
      expect(fake.calls.slice(before)).toEqual([{ account: "work", tool, input: { id: CONVERSATION } }])
      const last = sent.at(-1)?.data as { capability: string; reason: string } | undefined
      expect(last?.reason).toBe(reason)
      expect(last?.capability).toBe("x.dms")
    }
  })
})

describe("x.article-draft", () => {
  test("the plan keeps the body, and the commit creates the draft and answers its id", async () => {
    const { handlers, fake, call } = harness()
    const preview = (await handlers.plan_article_draft!.run({ title: "  Why evals matter  ", content_state: ARTICLE }, call("work"))) as Preview
    expect(preview.output).toMatchObject({ account: "work", title: "Why evals matter", blocks: 1 })
    expect(preview.reaches).toBeUndefined()
    expect(preview.changes[0]).toBe('Create a private Article draft titled "Why evals matter" with 1 block.')
    const before = fake.calls.length
    const committed = (await handlers.commit_article_draft!.run({ planId: "plan_article_1" }, call("work", { plan: { ...(preview as object), planId: "plan_article_1" } }))) as { output: Record<string, unknown> }
    expect(committed.output).toEqual({ account: "work", title: "Why evals matter", blocks: 1, id: "article_9601", trust: "untrusted" })
    expect(fake.calls.slice(before)).toEqual([{ account: "work", tool: "article_create_draft", input: { title: "Why evals matter", content_state: ARTICLE } }])
  })

  test("a body X cannot read is refused before anything is created", async () => {
    const { handlers, call } = harness()
    for (const content_state of [{}, { blocks: [], entities: [] }, { blocks: [{ text: "No type." }], entities: [] }]) {
      const refused = await handlers.plan_article_draft!.run({ title: "A title", content_state }, call("work")).catch((error: unknown) => error)
      expect(refused).toMatchObject({ refusal: { code: "INPUT_INVALID" } })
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

  test("the handler table declares exactly the manifest's non-MCP methods", () => {
    const table = Object.keys(harness().handlers).sort()
    const declared = Object.keys(manifest.methods).filter((name) => !name.startsWith("mcp:")).sort()
    expect(table).toEqual(declared)
    for (const [name, handler] of Object.entries(harness().handlers)) expect(`${name}: ${handler.description.length > 40}`).toBe(`${name}: true`)
  })
})
