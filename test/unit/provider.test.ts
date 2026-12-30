// The provider: X's answer parsing, per-alias executor selection, and the contract code each host failure becomes.
import { describe, expect, test } from "vitest"
import { createProvider, serverStates, type ProviderHost, type ToolExecutor } from "../../src/provider/index.js"
import { listsPage, postsPage, trendsPage, userOf, type XResult } from "../../src/provider/parse.js"

const signal = new AbortController().signal
const call = { signal } as unknown as { readonly signal: AbortSignal }

const result = (payload: unknown): XResult => ({ content: [{ type: "text", text: JSON.stringify(payload) }] })

const executor = (id: string, answer: XResult | Error): ToolExecutor => ({
  id,
  async execute() {
    if (answer instanceof Error) throw answer
    return answer
  },
})

const host = (tools: readonly ToolExecutor[], servers: readonly { name: string; status: string; error?: string }[] = []): ProviderHost => ({
  tools: { list: async () => tools },
  servers: async () => servers as never,
})

describe("X's answers", () => {
  test("a user read names the id, the handle and the name", () => {
    const user = userOf("get_users_me", result({ data: { id: "1001", username: "AnaWork", name: "Ana Silva" } }))
    expect(user).toEqual({ id: "1001", username: "AnaWork", name: "Ana Silva" })
  })

  test("a posts page counts the posts and the authors it returned", () => {
    // The synthetic page token: X's own meta.next_token carries it, and it is not a credential.
    const paging = "offset:2"
    const page = postsPage(
      "get_users_mentions",
      result({
        data: [
          { id: "9001", text: "one", created_at: "2026-11-18T10:15:00.000Z", conversation_id: "7001", author_id: "2002" },
          { id: "9002", text: "two", created_at: "2026-11-18T10:31:00.000Z", conversation_id: "7001", author_id: "2001" },
        ],
        includes: { users: [{ id: "2002", username: "kaim", name: "Kai Mensah" }, { id: "2001", username: "anawork", name: "Ana Silva" }] },
        meta: { next_token: paging },
      }),
    )
    expect(page.posts.map((post) => post.id)).toEqual(["9001", "9002"])
    expect(page.posts[0]!.author).toEqual({ id: "2002", username: "kaim", name: "Kai Mensah" })
    expect(page.next).toBe(paging)
    expect({ posts: page.posts_read, authors: page.authors_read }).toEqual({ posts: 2, authors: 2 })
  })

  test("a trends answer parses trend names, queries and the returned count", () => {
    const page = trendsPage(
      "get_trends_by_woeid",
      result({ data: [{ trend_name: "ReleaseDay", query: "ReleaseDay", url: "https://x.com/search?q=ReleaseDay" }, { name: "OpenSource" }] }),
    )
    expect(page.trends).toEqual([
      { name: "ReleaseDay", query: "ReleaseDay", url: "https://x.com/search?q=ReleaseDay" },
      { name: "OpenSource" },
    ])
    expect(page.trends_read).toBe(2)
  })

  test("a lists answer parses list ids, names, descriptions and privacy and counts the returned lists", () => {
    const page = listsPage(
      "get_users_owned_lists",
      result({ data: [{ id: "900001", name: "Release tracking", description: "Posts.", private: false }, { id: "900002", name: "Private research", private: true }] }),
    )
    expect(page.lists).toEqual([
      { id: "900001", name: "Release tracking", description: "Posts.", isPrivate: false },
      { id: "900002", name: "Private research", isPrivate: true },
    ])
    expect(page.lists_read).toBe(2)
  })

  test("an answer that is not X's shape is UNAVAILABLE, never a guess", () => {
    expect(() => userOf("get_users_me", result({ data: { id: "x", username: "no spaces" } }))).toThrow(/UNAVAILABLE: X's get_users_me answered in a shape/)
    expect(() => postsPage("get_users_mentions", result({ errors: [{ detail: "Something went wrong" }] }))).toThrow(/UNAVAILABLE: X's get_users_mentions failed: Something went wrong/)
  })
})

describe("per-alias executors", () => {
  test("the work alias reads through x-work_ and never x_", async () => {
    const seen: string[] = []
    const tools = [
      { id: "x_get_users_me", async execute() { seen.push("x"); return result({ data: { id: "1000", username: "Wrong" } }) } },
      { id: "x-work_get_users_me", async execute() { seen.push("x-work"); return result({ data: { id: "1001", username: "AnaWork", name: "Ana Silva" } }) } },
    ]
    const answer = await createProvider(host(tools)).me("work", call)
    expect(seen).toEqual(["x-work"])
    expect(answer.user.username).toBe("AnaWork")
    expect(answer.cost).toEqual({ posts: 0, authors: 0, users: 1 })
  })

  test("each feed read uses its own tool with the alias's exact prefix", async () => {
    const seen: string[] = []
    const answer = (server: string, label: string) => ({
      id: `${server}_${label}`,
      async execute() {
        seen.push(`${server}:${label}`)
        if (label === "get_users_me") return result({ data: { id: server === "x" ? "1001" : "1002", username: server === "x" ? "AnaWork" : "AnaPersonal" } })
        return result({ data: [] })
      },
    })
    const provider = createProvider(host([
      answer("x", "get_users_me"),
      answer("x-personal", "get_users_me"),
      answer("x", "get_users_mentions"),
      answer("x", "get_users_bookmarks"),
      answer("x", "get_users_timeline"),
      answer("x-personal", "get_users_mentions"),
      answer("x-personal", "get_users_bookmarks"),
      answer("x-personal", "get_users_timeline"),
    ]))
    await provider.me("default", call)
    await provider.me("personal", call)
    await provider.page("default", "mentions", {}, call)
    await provider.page("default", "bookmarks", {}, call)
    await provider.page("default", "timeline", {}, call)
    await provider.page("personal", "mentions", {}, call)
    await provider.page("personal", "bookmarks", {}, call)
    await provider.page("personal", "timeline", {}, call)
    expect(seen).toEqual([
      "x:get_users_me",
      "x-personal:get_users_me",
      "x:get_users_mentions",
      "x:get_users_bookmarks",
      "x:get_users_timeline",
      "x-personal:get_users_mentions",
      "x-personal:get_users_bookmarks",
      "x-personal:get_users_timeline",
    ])
  })

  test("a cancelled call never starts an executor, and a cancellation during execute is not treated as success", async () => {
    let started = 0
    const tools = [
      {
        id: "x_get_users_me",
        async execute() {
          started += 1
          return result({ data: { id: "1001", username: "AnaWork" } })
        },
      },
    ]
    const provider = createProvider(host(tools))
    const before = new AbortController()
    before.abort()
    await expect(provider.me("default", { signal: before.signal })).rejects.toMatchObject({ name: "AbortError" })
    expect(started).toBe(0)

    const during = new AbortController()
    const slow = createProvider(host([
      {
        id: "x_get_users_me",
        async execute() {
          during.abort()
          return result({ data: { id: "1001", username: "AnaWork" } })
        },
      },
    ]))
    await expect(slow.me("default", { signal: during.signal })).rejects.toMatchObject({ name: "AbortError" })
  })
})

describe("failures", () => {
  test("a server that needs a sign-in is NEEDS_SIGN_IN with the credential redacted", async () => {
    // An invented credential for this test only: assembled at runtime, never committed.
    const refusedToken = ["sk", "abcdefghijklmnop"].join("-")
    const provider = createProvider(host([], [{ name: "x-work", status: "needs_auth", error: `the refresh token ${refusedToken} was refused` }]))
    const failure = await provider.me("work", call).catch((error: unknown) => error)
    expect(failure).toMatchObject({ code: "NEEDS_SIGN_IN" })
    expect((failure as Error).message).toContain("Next step: ")
    expect((failure as Error).message).not.toContain(refusedToken)
  })

  test("a missing server names the server, not a tool", async () => {
    const provider = createProvider(host([], []))
    const failure = await provider.me("work", call).catch((error: unknown) => error)
    expect(failure).toMatchObject({ code: "UNAVAILABLE" })
    expect((failure as Error).message).toContain("x-work")
  })

  test("a server list that could not be read is unknown, never a missing server", async () => {
    const provider = createProvider({ tools: { list: async () => [] }, servers: async () => { throw new Error("the host refused") } })
    const failure = await provider.me("work", call).catch((error: unknown) => error)
    expect(failure).toMatchObject({ code: "UNAVAILABLE" })
    expect((failure as Error).message).toContain("could not list its MCP servers")
    expect((failure as Error).message).not.toContain("lists no X MCP server")
  })

  test("X's own failures map to its rate, scope and sign-in codes", async () => {
    const limited = createProvider(host([executor("x_get_users_me", Object.assign(new Error("429 Too Many Requests"), { _tag: "Tool.Error" }))]))
    expect(await limited.me("default", call).catch((error: unknown) => error)).toMatchObject({ code: "RATE_LIMITED" })
    const scope = createProvider(host([executor("x_get_users_me", Object.assign(new Error("403 Forbidden: missing scope"), { _tag: "Tool.Error" }))]))
    expect(await scope.me("default", call).catch((error: unknown) => error)).toMatchObject({ code: "SCOPE_MISSING" })
    const auth = createProvider(host([executor("x_get_users_me", Object.assign(new Error("401 Unauthorized: token expired"), { _tag: "Tool.Error" }))]))
    expect(await auth.me("default", call).catch((error: unknown) => error)).toMatchObject({ code: "NEEDS_SIGN_IN" })
  })

  test("a refused permission check reaches the caller unchanged", async () => {
    const blocked = Object.assign(new Error("denied"), { _tag: "Permission.BlockedError" })
    const provider = createProvider(host([executor("x_get_users_me", blocked)]))
    expect(await provider.me("default", call).catch((error: unknown) => error)).toBe(blocked)
  })

  test("ctx.mcp.list output is narrowed to the states status reads", () => {
    const states = serverStates({
      location: {},
      data: [
        { name: "x", status: { status: "connected" } },
        { name: "x-work", status: { status: "needs_auth", error: "expired" } },
        { name: "x-failed", status: { status: "failed", error: "connection reset" } },
        { name: "other", status: { status: "not-a-status" } },
      ],
    })
    expect(states).toEqual([
      { name: "x", status: "connected" },
      { name: "x-work", status: "needs_auth", error: "expired" },
      { name: "x-failed", status: "failed", error: "connection reset" },
    ])
  })

  test("malformed server entries are dropped without throwing", () => {
    const states = serverStates({
      location: {},
      data: [
        null,
        "x",
        ["x"],
        { name: "x-old-shape", status: "connected" },
        { name: "x-no-status" },
        { name: "x-empty-status", status: {} },
        { status: { status: "connected" } },
        { name: "x-array-status", status: [] },
        { name: "x-bad-error", status: { status: "failed", error: 42 } },
        { name: "x", status: { status: "pending" } },
      ],
    })
    expect(states).toEqual([
      { name: "x-bad-error", status: "failed" },
      { name: "x", status: "pending" },
    ])
  })

  test("a non-list input yields no server states", () => {
    expect(serverStates(undefined)).toEqual([])
    expect(serverStates({ data: "not-an-array" })).toEqual([])
  })
})
