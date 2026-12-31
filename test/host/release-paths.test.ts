// Release path checks through the committed bundle in the real 2.6.7 host.
//
// The synthetic vendor tools live only in this test. They count calls and accepted effects separately, hold invented
// work and personal accounts with similar handles, and serve the mentions feed and the post and chat writes. The host is
// restarted over the same plugin data directory to prove that a completed plan replays its destination ids, a lost
// response stays used, and a mentions cursor resumes without cross-account carry-over. No request leaves the machine.
import { afterAll, describe, expect, test } from "vitest"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import type { Plugin } from "@opencode/plugin"
import { OpenCode } from "@opencode/sdk"

const root = fileURLToPath(new URL("../..", import.meta.url))
const work = mkdtempSync(join("/tmp", "x-host-release-"))
const dataHome = mkdtempSync(join("/tmp", "x-host-release-data-"))
const stateHome = mkdtempSync(join("/tmp", "x-host-release-state-"))
const previousData = process.env["XDG_DATA_HOME"]
const previousState = process.env["XDG_STATE_HOME"]
process.env["XDG_DATA_HOME"] = dataHome
process.env["XDG_STATE_HOME"] = stateHome
writeFileSync(join(work, "package.json"), JSON.stringify({ name: "x-host-release", private: true, type: "module" }))
afterAll(() => {
  if (previousData === undefined) delete process.env["XDG_DATA_HOME"]
  else process.env["XDG_DATA_HOME"] = previousData
  if (previousState === undefined) delete process.env["XDG_STATE_HOME"]
  else process.env["XDG_STATE_HOME"] = previousState
  rmSync(work, { recursive: true, force: true })
  rmSync(dataHome, { recursive: true, force: true })
  rmSync(stateHome, { recursive: true, force: true })
})

interface Mention {
  readonly id: string
  readonly text: string
  readonly created_at: string
  readonly author_id: string
  readonly conversation_id: string
}

interface Account {
  readonly user: { readonly id: string; readonly username: string; readonly name: string }
  readonly mentions: Mention[]
}

const accounts: Record<string, Account> = {
  work: {
    user: { id: "1001", username: "AnaWork", name: "Ana Work" },
    mentions: [
      { id: "9001", text: "A host mention before the cursor.", created_at: "2026-12-01T00:00:00.000Z", author_id: "2002", conversation_id: "7001" },
    ],
  },
  personal: {
    user: { id: "1002", username: "AnaPersonal", name: "Ana Personal" },
    mentions: [
      { id: "9301", text: "A personal host mention.", created_at: "2026-12-01T00:00:00.000Z", author_id: "2002", conversation_id: "7301" },
    ],
  },
}
const calls: { readonly account: string; readonly tool: string; readonly input: Readonly<Record<string, unknown>> }[] = []
const effects: { readonly account: string; readonly tool: string; readonly target: string; readonly reference?: string }[] = []
const counters = new Map<string, number>()
let loseNextPostResponse = false

const mint = (account: string) => {
  const key = `${account}:create_posts`
  const next = (counters.get(key) ?? 0) + 1
  counters.set(key, next)
  return String(9900 + next)
}

const executor = (server: "x-work" | "x-personal", tool: string) => {
  const account = server === "x-work" ? "work" : "personal"
  return {
    id: `${server}_${tool}`,
    execute: async (input: Readonly<Record<string, unknown>>) => {
      calls.push({ account, tool, input })
      const held = accounts[account]!
      if (tool === "get_users_me") return { output: { data: held.user } }
      if (tool === "get_users_mentions") {
        const since = typeof input["since_id"] === "string" ? BigInt(input["since_id"]) : undefined
        const until = typeof input["until_id"] === "string" ? BigInt(input["until_id"]) : undefined
        const start = typeof input["start_time"] === "string" ? Date.parse(input["start_time"]) : undefined
        const rows = [...held.mentions]
          .filter((entry) => since === undefined || BigInt(entry.id) > since)
          .filter((entry) => until === undefined || BigInt(entry.id) < until)
          .filter((entry) => start === undefined || Date.parse(entry.created_at) >= start)
          .sort((left, right) => (BigInt(left.id) < BigInt(right.id) ? 1 : BigInt(left.id) > BigInt(right.id) ? -1 : 0))
        return {
          output: {
            data: rows,
            includes: { users: [{ id: held.user.id, username: held.user.username, name: held.user.name }] },
            meta: { result_count: rows.length },
          },
        }
      }
      if (tool === "create_posts") {
        const id = mint(account)
        if (typeof input["text"] !== "string" || input["text"] === "") throw new Error("the synthetic host tool requires post text")
        const reply = (input["reply"] as { readonly in_reply_to_tweet_id?: string } | undefined)?.in_reply_to_tweet_id
        effects.push({ account, tool, target: id, ...(typeof reply === "string" ? { reference: reply } : {}) })
        if (loseNextPostResponse) {
          loseNextPostResponse = false
          throw new Error("the synthetic connection closed after X accepted the post")
        }
        return { output: { data: { id } } }
      }
      if (tool === "send_chat_message") {
        const conversation = input["id"]
        const messageId = input["message_id"]
        const content = input["content"] as { readonly message?: { readonly text?: string } } | undefined
        if (typeof conversation !== "string" || typeof messageId !== "string" || content?.message?.text === undefined) {
          throw new Error("the synthetic host tool requires a conversation, message id and text")
        }
        effects.push({ account, tool, target: conversation, reference: messageId })
        return { output: { data: { id: conversation, message_id: messageId } } }
      }
      throw new Error(`the synthetic host has no tool ${tool}`)
    },
  }
}

const tools = ["get_users_me", "get_users_mentions", "create_posts", "send_chat_message"].flatMap((tool) => [
  executor("x-work", tool),
  executor("x-personal", tool),
])

async function startHost() {
  // CI loads the checkout's committed bundle by default; X_RELEASE_ENTRY lets a verified extracted release bundle run
  // the same host checks, as documented in docs/development/testing.md.
  const entry = resolve(process.env["X_RELEASE_ENTRY"] ?? join(root, "dist", "index.js"))
  const loaded = (await import(pathToFileURL(entry).href)) as { default: Plugin.Plugin }
  const definition = loaded.default
  const wrapper: Plugin.Plugin = {
    id: definition.id,
    async setup(context) {
      const proxy = new Proxy(context, {
        get(target, property) {
          if (property === "options") {
            return {
              access: "all",
              accounts: {
                work: { clientId: "host-release-client" },
                personal: { clientId: "host-release-client" },
              },
            }
          }
          if (property === "tool") {
            const domain = target.tool
            return new Proxy(domain, {
              get(toolTarget, field) {
                if (field === "list") return async () => tools
                const value = Reflect.get(toolTarget, field)
                return typeof value === "function" ? value.bind(toolTarget) : value
              },
            })
          }
          if (property === "mcp") {
            const domain = target.mcp
            return new Proxy(domain, {
              get(mcpTarget, field) {
                if (field === "list") {
                  return async () => ({
                    data: [
                      { name: "x-work", status: { status: "connected" } },
                      { name: "x-personal", status: { status: "connected" } },
                    ],
                  })
                }
                const value = Reflect.get(mcpTarget, field)
                return typeof value === "function" ? value.bind(mcpTarget) : value
              },
            })
          }
          return Reflect.get(target, property)
        },
      })
      return definition.setup(proxy)
    },
  }
  const host = await OpenCode.create({
    plugins: [wrapper],
    config: { directory: work },
    app: { name: "opencode", version: "2.6.7" },
    log: { level: "error", emit: () => undefined },
  })
  const session = await host.sessions.create({
    location: { directory: work },
    agent: "build",
    permissions: [{ action: "*", resource: "*", effect: "allow" }],
  })
  await host.sessions.prompt({ sessionID: session.id, text: "activate the conformance plugin", delivery: "queue" }).catch(() => undefined)
  let active = false
  for (let attempt = 0; attempt < 100 && !active; attempt += 1) {
    const listed = await host.plugin.list({ location: { directory: work } }).catch(() => ({ data: [] as { id?: string }[] }))
    active = listed.data.some((entry: { id?: string }) => entry.id === definition.id)
    if (!active) await new Promise((resolve) => setTimeout(resolve, 100))
  }
  expect(active).toBe(true)
  const rpc = async (method: string, input: Record<string, unknown>) => {
    try {
      const answer = await host.rpc.call({ rpcID: definition.id, method, input: { sessionID: session.id, input }, location: { directory: work } })
      const value = typeof answer === "object" && answer !== null && "output" in answer ? (answer as { readonly output: unknown }).output : answer
      return { ok: true as const, value }
    } catch (error) {
      const detail = error as { readonly code?: string; readonly message?: string }
      return { ok: false as const, code: detail.code ?? "UNAVAILABLE", message: detail.message ?? String(error) }
    }
  }
  return { host, rpc }
}

describe("release write and feed paths on the bundled plugin in the 2.6.7 host", () => {
  test("two similar aliases preview and commit once, replay after restart, preserve a lost response and resume a cursor", async () => {
    const first = await startHost()
    let postPlan = ""
    let chatPlan = ""
    let lostPlan = ""
    let postOutput: unknown = undefined
    let chatOutput: unknown = undefined
    let cursor = ""
    try {
      const postPreview = await first.rpc("plan_post_create", { account: "work", text: "A host post with an exact destination." })
      expect(postPreview.ok, postPreview.ok ? "" : `${postPreview.code}: ${postPreview.message}`).toBe(true)
      const replyPreview = await first.rpc("plan_post_reply", { account: "work", text: "A host reply.", reply_to: "9101" })
      expect(replyPreview.ok, replyPreview.ok ? "" : `${replyPreview.code}: ${replyPreview.message}`).toBe(true)
      const chatPreview = await first.rpc("plan_chat_send", {
        account: "personal",
        conversation_id: "g1w2x3y4z5",
        message_id: "message_host_1",
        text: "A host direct message.",
      })
      expect(chatPreview.ok, chatPreview.ok ? "" : `${chatPreview.code}: ${chatPreview.message}`).toBe(true)
      expect(calls).toEqual([])
      expect(effects).toEqual([])
      if (!postPreview.ok || !chatPreview.ok || !replyPreview.ok) return
      postPlan = (postPreview.value as { readonly planId: string }).planId
      chatPlan = (chatPreview.value as { readonly planId: string }).planId

      const committedPost = await first.rpc("commit_post_create", { planId: postPlan })
      expect(committedPost.ok, committedPost.ok ? "" : `${committedPost.code}: ${committedPost.message}`).toBe(true)
      if (!committedPost.ok) return
      postOutput = (committedPost.value as { readonly output: unknown }).output
      expect(postOutput).toMatchObject({ account: "work", id: "9901" })
      expect(effects).toEqual([{ account: "work", tool: "create_posts", target: "9901" }])

      const committedChat = await first.rpc("commit_chat_send", { planId: chatPlan })
      expect(committedChat.ok, committedChat.ok ? "" : `${committedChat.code}: ${committedChat.message}`).toBe(true)
      if (!committedChat.ok) return
      chatOutput = (committedChat.value as { readonly output: unknown }).output
      expect(chatOutput).toMatchObject({ account: "personal", conversation_id: "g1w2x3y4z5", message_id: "message_host_1" })
      expect(effects).toEqual([
        { account: "work", tool: "create_posts", target: "9901" },
        { account: "personal", tool: "send_chat_message", target: "g1w2x3y4z5", reference: "message_host_1" },
      ])

      const lostPreview = await first.rpc("plan_post_create", { account: "work", text: "A host post whose response is lost." })
      expect(lostPreview.ok).toBe(true)
      if (!lostPreview.ok) return
      lostPlan = (lostPreview.value as { readonly planId: string }).planId
      loseNextPostResponse = true
      const lost = await first.rpc("commit_post_create", { planId: lostPlan })
      expect(lost.ok).toBe(false)
      if (!lost.ok) {
        expect(lost.code).toBe("UNAVAILABLE")
        expect(lost.message).toContain("outcome could not be confirmed")
      }
      expect(effects.filter((entry) => entry.tool === "create_posts")).toHaveLength(2)
      expect(calls.filter((entry) => entry.tool === "create_posts" && entry.account === "work")).toHaveLength(2)

      const feed = await first.rpc("events_list", { account: "work", source: "mentions", since: "2026-11-01T00:00:00.000Z" })
      expect(feed.ok, feed.ok ? "" : `${feed.code}: ${feed.message}`).toBe(true)
      if (!feed.ok) return
      const page = feed.value as { readonly events: { readonly external_id: string }[]; readonly cursor: string }
      expect(page.events.map((event) => event.external_id)).toEqual(["9001"])
      cursor = page.cursor
    } finally {
      await first.host.close()
    }

    calls.length = 0
    accounts["work"]!.mentions.push({
      id: "9002",
      text: "A host mention after the restart.",
      created_at: "2026-12-02T00:00:00.000Z",
      author_id: "2002",
      conversation_id: "7002",
    })
    const effectsAfterFirst = [...effects]
    const second = await startHost()
    try {
      const replayedPost = await second.rpc("commit_post_create", { planId: postPlan })
      expect(replayedPost.ok, replayedPost.ok ? "" : `${replayedPost.code}: ${replayedPost.message}`).toBe(true)
      if (replayedPost.ok) expect((replayedPost.value as { readonly output: unknown }).output).toEqual(postOutput)
      const replayedChat = await second.rpc("commit_chat_send", { planId: chatPlan })
      expect(replayedChat.ok, replayedChat.ok ? "" : `${replayedChat.code}: ${replayedChat.message}`).toBe(true)
      if (replayedChat.ok) expect((replayedChat.value as { readonly output: unknown }).output).toEqual(chatOutput)
      expect(calls).toEqual([])
      expect(effects).toEqual(effectsAfterFirst)

      const lostReplay = await second.rpc("commit_post_create", { planId: lostPlan })
      expect(lostReplay.ok).toBe(false)
      if (!lostReplay.ok) {
        expect(lostReplay.message).toContain("PLAN_USED")
        expect(lostReplay.message).toContain("uncertain outcome")
        expect(lostReplay.message).toContain("do not retry")
      }
      expect(calls.filter((entry) => entry.tool === "create_posts")).toEqual([])
      expect(effects).toEqual(effectsAfterFirst)

      const resumed = await second.rpc("events_list", { account: "work", source: "mentions", cursor })
      expect(resumed.ok, resumed.ok ? "" : `${resumed.code}: ${resumed.message}`).toBe(true)
      if (resumed.ok) {
        const page = resumed.value as { readonly events: { readonly external_id: string }[] }
        expect(page.events.map((event) => event.external_id)).toEqual(["9002"])
      }
      const callsBeforeCrossed = calls.length
      const crossed = await second.rpc("events_list", { account: "personal", source: "mentions", cursor })
      expect(crossed.ok).toBe(false)
      if (!crossed.ok) expect(crossed.message).toContain("CURSOR_INVALID")
      expect(calls).toHaveLength(callsBeforeCrossed)
    } finally {
      await second.host.close()
    }
  }, 180_000)
})
