/**
 * The programmatic X synthetic fixture and adapter.
 *
 * These tests validate the fixture through the public conformance surface, compare the independent 101-row MCP
 * classification with the manifest and guard routing, drive the actual adapter over the mutable synthetic X for every
 * action commit and raw MCP mutation on both aliases, and prove undeclared arguments, wrong server and account pairs,
 * payload changes and read-effect controls fail before dispatch or against the independent expected transition.
 * Pinned v0.8.3's generic worker is not invoked here.
 */
import { isTrustedSyntheticFixture, syntheticProviderFixture, type SyntheticEffectInput, type SyntheticExpectedEffect, type SyntheticMcpCall, type SyntheticProviderContext } from "@we-the-rebel-alliance/plugin-contract/conformance"
import { describe, expect, test } from "vitest"
import { manifest } from "../../src/manifest.js"
import { classifyMcpCall } from "../../src/mcp-classify.js"
import { MCP_ROUTES } from "../../src/mcp-routes.js"
import { applyExpectedTransition, atPath, effectProblems, sameJson } from "../support/synthetic-effects.js"
import { expectedXAnswer } from "../support/synthetic-answers.js"
import {
  X_ACTION_BACKED_TOOLS,
  X_EXPECTED_EFFECTS,
  X_EXPECTED_EFFECT_KEYS,
  X_FIXTURE_ALIASES,
  X_MCP_TOOL_SPECS,
  X_MCP_TOOLS,
  X_PLUGIN_NAME,
  callXMcp,
  createFixture,
  createXFixtureInputs,
  createXFixtureProvider,
  createXFixtureState,
  xAnswerAsk,
  xSyntheticFixture,
  type XFixtureState,
  type XMcpToolSpec,
} from "./synthetic-fixture.js"

interface AttemptResult {
  readonly ok: boolean
  readonly state: XFixtureState
  readonly effects: SyntheticEffectInput[]
  readonly attempts: number
  readonly result?: unknown
  readonly error?: string | undefined
}

interface FixtureCase {
  readonly label: string
  readonly expectedKey: string
  readonly tool: string
  readonly args: Record<string, unknown>
}

const toolForAction: Readonly<Record<string, string>> = {
  "x.post-create": "create_posts",
  "x.post-reply": "create_posts",
  "x.post-quote": "create_posts",
  "x.post-edit": "create_posts",
  "x.chat-send": "send_chat_message",
  "x.bookmark-add": "create_users_bookmark",
  "x.bookmark-remove": "delete_users_bookmark",
  "x.chat-read": "mark_chat_conversation_read",
  "x.chat-archive": "archive_chat_conversation",
  "x.article-draft": "article_create_draft",
  "x.chat-unread": "mark_chat_conversation_unread",
  "x.chat-unarchive": "unarchive_chat_conversation",
}

function actionInput(actionId: string): Record<string, unknown> {
  const action = manifest.actions.find((entry) => entry.id === actionId)
  if (action === undefined) throw new Error(`unknown action ${actionId}`)
  const input = xSyntheticFixture.inputs[action.preview]
  if (input === undefined) throw new Error(`no input for ${actionId}`)
  return structuredClone(input)
}

function vendorArgs(actionId: string): Record<string, unknown> {
  const input = actionInput(actionId)
  switch (actionId) {
    case "x.post-create":
      return { text: input["text"] }
    case "x.post-reply":
      return { text: input["text"], reply: { in_reply_to_tweet_id: input["reply_to"] } }
    case "x.post-quote":
      return { text: input["text"], quote_tweet_id: input["quote"] }
    case "x.post-edit":
      return { text: input["text"], edit_options: { previous_post_id: input["edit_previous_post_id"] } }
    case "x.chat-send":
      return {
        id: input["conversation_id"],
        message_id: input["message_id"],
        content: { message: { text: input["text"] } },
      }
    case "x.bookmark-add":
    case "x.bookmark-remove":
      return { id: "1001", tweet_id: input["post_id"] }
    case "x.chat-read":
    case "x.chat-archive":
    case "x.chat-unread":
    case "x.chat-unarchive":
      return { id: input["conversation_id"] }
    case "x.article-draft":
      return { title: input["title"], content_state: input["content_state"] }
    default:
      throw new Error(`no vendor arguments for ${actionId}`)
  }
}

const cases: readonly FixtureCase[] = [
  ...manifest.actions
    .filter((action) => action.id !== "x.revoke")
    .map((action) => ({
      label: action.id,
      expectedKey: action.commit,
      tool: toolForAction[action.id]!,
      args: vendorArgs(action.id),
    })),
  ...X_MCP_TOOLS.filter((tool) => tool.mutating === true).map((tool) => ({
    label: `mcp:${tool.name}`,
    expectedKey: `mcp:${tool.name}`,
    tool: tool.name,
    args: structuredClone((tool.arguments ?? {}) as Record<string, unknown>),
  })),
]

const WORK_USER = { id: "1001", username: "anawork", name: "Ana Work" }
const PERSONAL_USER = { id: "1002", username: "anapersonal", name: "Ana Personal" }

function argsForAlias(args: Record<string, unknown>, alias: "work" | "personal"): Record<string, unknown> {
  if (alias === "work") return structuredClone(args)
  const replace = (value: unknown): unknown => {
    if (value === "1001") return "1002"
    if (Array.isArray(value)) return value.map((entry) => replace(entry))
    if (typeof value === "object" && value !== null) {
      return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([key, item]) => [key, replace(item)]))
    }
    return value
  }
  return replace(args) as Record<string, unknown>
}

function expectedForAlias(expected: SyntheticExpectedEffect, alias: "work" | "personal"): SyntheticExpectedEffect {
  if (alias === "work") return expected
  const replaceUser = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map((entry) => replaceUser(entry))
    if (typeof value === "object" && value !== null) {
      const record = value as Record<string, unknown>
      if (sameJson(record, WORK_USER)) return { ...PERSONAL_USER }
      return Object.fromEntries(Object.entries(record).map(([key, item]) => [key, replaceUser(item)]))
    }
    return value
  }
  return {
    operation: expected.operation,
    account: alias,
    target: expected.target,
    state: {
      ...expected.state,
      path: expected.state.path.map((segment, index) => (index === 1 && segment === "work" ? "personal" : segment)),
      ...(Object.hasOwn(expected.state, "before") ? { before: replaceUser(expected.state.before) } : {}),
      ...(Object.hasOwn(expected.state, "after") ? { after: replaceUser(expected.state.after) } : {}),
    },
  }
}

async function attemptAdapter(
  tool: string,
  args: Record<string, unknown>,
  options: {
    readonly state?: XFixtureState
    readonly account?: "work" | "personal"
    readonly server?: string
    readonly callAccount?: unknown
    readonly contextAccount?: unknown
  } = {},
): Promise<AttemptResult> {
  const state = options.state ?? createXFixtureState()
  const account = options.account ?? "work"
  const server = Object.hasOwn(options, "server") ? (options.server as string) : account === "work" ? "x-work" : "x-personal"
  const callAccount = Object.hasOwn(options, "callAccount") ? options.callAccount : account
  const contextAccount = Object.hasOwn(options, "contextAccount") ? options.contextAccount : account
  const effects: SyntheticEffectInput[] = []
  const context = {
    state: state as unknown as Record<string, unknown>,
    ...(contextAccount === undefined ? {} : { account: contextAccount }),
    credentials: { work: "synthetic-x-work", personal: "synthetic-x-personal" },
    recordEffect(input: SyntheticEffectInput) {
      effects.push(input)
    },
  } as unknown as SyntheticProviderContext
  try {
    const attempts = 1
    const result = await callXMcp(
      {
        server,
        ...(callAccount === undefined ? {} : { account: callAccount as string }),
        tool,
        arguments: structuredClone(args),
      } as never,
      context,
    )
    return { ok: true, state, effects, attempts, result }
  } catch (error) {
    return { ok: false, state, effects, attempts: 1, error: error instanceof Error ? error.message : String(error) }
  }
}

async function callAdapter(tool: string, args: Record<string, unknown>, account: "work" | "personal" = "work"): Promise<AttemptResult> {
  const result = await attemptAdapter(tool, args, { account })
  if (!result.ok) throw new Error(result.error)
  return result
}

function mutateValue(value: unknown): unknown {
  if (typeof value === "string") {
    if (/^\d+$/.test(value)) {
      const next = value.endsWith("9") ? `${value.slice(0, -1)}8` : `${value.slice(0, -1)}9`
      return next === value ? `${value}-mutated` : next
    }
    if (/^\d{4}-\d{2}-\d{2}T/.test(value)) return value.replace("2026-", "2027-")
    return `${value}-mutated`
  }
  if (typeof value === "number") return value + 1
  if (typeof value === "boolean") return !value
  if (Array.isArray(value)) {
    if (value.length === 0) return ["mutated"]
    return [mutateValue(value[0]), ...value.slice(1)]
  }
  if (typeof value === "object" && value !== null) {
    const record = value as Record<string, unknown>
    const key = Object.keys(record)[0]
    if (key === undefined) return { mutated: true }
    return { ...record, [key]: mutateValue(record[key]) }
  }
  return "mutated"
}

function sorted(values: readonly string[]): string[] {
  return [...values].sort()
}

function isMutatingSpec(spec: XMcpToolSpec): boolean {
  return spec.class !== "read"
}

describe("the programmatic X synthetic provider fixture", () => {
  test("is trusted, complete for all declared action and MCP paths, and independently classified", () => {
    expect(isTrustedSyntheticFixture(xSyntheticFixture)).toBe(true)
    expect(xSyntheticFixture.plugin).toBe(X_PLUGIN_NAME)
    expect(xSyntheticFixture.accounts.map((account) => account.alias)).toEqual([...X_FIXTURE_ALIASES])
    for (const account of xSyntheticFixture.accounts) {
      expect(account.credential).toMatch(/^synthetic-/)
      expect(account.profile).toEqual({})
    }

    expect(X_MCP_TOOL_SPECS).toHaveLength(101)
    expect(new Set(X_MCP_TOOL_SPECS.map((spec) => spec.name)).size).toBe(101)
    const declaredMcp = Object.keys(manifest.methods)
      .filter((method) => method.startsWith("mcp:"))
      .map((method) => method.slice("mcp:".length))
    expect(sorted(X_MCP_TOOL_SPECS.map((spec) => spec.name))).toEqual(sorted(declaredMcp))
    for (const spec of X_MCP_TOOL_SPECS) {
      const row = manifest.methods[`mcp:${spec.name}`]
      expect(row, spec.name).toBeDefined()
      expect(row?.class, spec.name).toBe(spec.class)
    }
    expect(X_MCP_TOOLS.map((tool) => tool.name)).toEqual(X_MCP_TOOL_SPECS.map((spec) => spec.name))
    for (const tool of X_MCP_TOOLS) {
      const spec = X_MCP_TOOL_SPECS.find((entry) => entry.name === tool.name)!
      expect(tool.mutating, tool.name).toBe(isMutatingSpec(spec))
      expect(tool.arguments, tool.name).toEqual(spec.arguments)
    }
    expect(sorted([...X_ACTION_BACKED_TOOLS])).toEqual(sorted(Object.keys(MCP_ROUTES)))
    for (const spec of X_MCP_TOOL_SPECS) {
      const classified = classifyMcpCall(spec.name)
      if (classified !== undefined) expect(classified.class, spec.name).toBe(spec.class)
    }
    const nonRead = X_MCP_TOOL_SPECS.filter(isMutatingSpec).map((spec) => spec.name)
    const coveredByGuard = new Set([...Object.keys(MCP_ROUTES), ...X_MCP_TOOL_SPECS.filter((spec) => classifyMcpCall(spec.name) !== undefined).map((spec) => spec.name)])
    expect(sorted([...coveredByGuard])).toEqual(sorted(nonRead))

    const expectedInputMethods = Object.entries(manifest.methods)
      .filter(([method, item]) => !method.startsWith("mcp:") && item.commits === undefined)
      .map(([method]) => method)
    expect(sorted(Object.keys(xSyntheticFixture.inputs))).toEqual(sorted(expectedInputMethods))
    for (const action of manifest.actions) expect(xSyntheticFixture.inputs[action.preview], action.id).toBeDefined()

    const commitMethods = manifest.actions.filter((action) => action.id !== "x.revoke").map((action) => action.commit)
    const rawMutations = X_MCP_TOOL_SPECS.filter(isMutatingSpec).map((spec) => `mcp:${spec.name}`)
    expect(X_EXPECTED_EFFECT_KEYS).toHaveLength(56)
    expect(sorted(X_EXPECTED_EFFECT_KEYS)).toEqual(sorted([...commitMethods, ...rawMutations]))
    expect(X_EXPECTED_EFFECTS["revoke"]).toBeUndefined()
    expect(expectedXAnswer("create_posts", { text: "A raw fixture post." })).toEqual({ data: { id: "9901" } })
    for (const tool of X_MCP_TOOLS.filter((entry) => entry.mutating === true)) {
      expect(() => expectedXAnswer(tool.name, (tool.arguments ?? {}) as Record<string, unknown>), tool.name).not.toThrow()
    }

    const initial = createXFixtureState() as unknown as Record<string, unknown>
    for (const [key, expected] of Object.entries(X_EXPECTED_EFFECTS)) {
      expect(expected.account, key).toBe("work")
      expect(expected.operation, key).toMatch(/^x\.[a-z0-9_]+$/)
      expect(expected.target, key).not.toBe("")
      const after = applyExpectedTransition(initial, expected.state)
      expect(effectProblems([{ operation: expected.operation, account: expected.account, target: expected.target }], initial, after, expected), key).toEqual([])
      expect(
        Object.values(X_MCP_TOOLS).some((tool) => tool.name === key.slice("mcp:".length)),
        key,
      ).toBe(key.startsWith("mcp:"))
    }
  })

  test("validates every positive input, rejects unknown or malformed calls, and keeps rejected calls effect-free", async () => {
    expect(cases).toHaveLength(56)
    for (const entry of cases) {
      const initial = createXFixtureState()
      const snapshot = structuredClone(initial)
      const extra = await attemptAdapter(entry.tool, { ...entry.args, __undeclared_argument: "sentinel" }, { state: initial, account: "work" })
      expect(extra.ok, `${entry.label} extra argument`).toBe(false)
      expect(extra.error, entry.label).toMatch(/not a declared argument|must be an object/i)
      expect(extra.attempts, entry.label).toBe(1)
      expect(extra.effects, entry.label).toEqual([])
      expect(initial, `${entry.label} extra argument changed state`).toEqual(snapshot)

      const serverState = createXFixtureState()
      const serverSnapshot = structuredClone(serverState)
      const wrongServer = await attemptAdapter(entry.tool, entry.args, {
        state: serverState,
        account: "work",
        server: "x-personal",
        callAccount: "work",
        contextAccount: "work",
      })
      expect(wrongServer.ok, `${entry.label} server mismatch`).toBe(false)
      expect(wrongServer.error, entry.label).toMatch(/server x-personal does not match account work/i)
      expect(wrongServer.attempts, entry.label).toBe(1)
      expect(wrongServer.effects, entry.label).toEqual([])
      expect(serverState, `${entry.label} server mismatch changed state`).toEqual(serverSnapshot)

      const accountState = createXFixtureState()
      const accountSnapshot = structuredClone(accountState)
      const wrongAccount = await attemptAdapter(entry.tool, entry.args, {
        state: accountState,
        account: "work",
        server: "x-personal",
        callAccount: "personal",
        contextAccount: "work",
      })
      expect(wrongAccount.ok, `${entry.label} account mismatch`).toBe(false)
      expect(wrongAccount.error, entry.label).toMatch(/does not match active account/i)
      expect(wrongAccount.attempts, entry.label).toBe(1)
      expect(wrongAccount.effects, entry.label).toEqual([])
      expect(accountState, `${entry.label} account mismatch changed state`).toEqual(accountSnapshot)

      const missingState = createXFixtureState()
      const missingSnapshot = structuredClone(missingState)
      const missing = await attemptAdapter(entry.tool, entry.args, {
        state: missingState,
        account: "work",
        server: "x-personal",
        callAccount: undefined,
        contextAccount: undefined,
      })
      expect(missing.ok, `${entry.label} missing account`).toBe(false)
      expect(missing.error).toMatch(/names no valid account/i)
      expect(missing.effects).toEqual([])
      expect(missingState).toEqual(missingSnapshot)

      const firstKey = Object.keys(entry.args)[0]
      if (firstKey !== undefined) {
        const malformedState = createXFixtureState()
        const malformedSnapshot = structuredClone(malformedState)
        const first = entry.args[firstKey]
        const malformed = typeof first === "string" ? 7 : typeof first === "number" ? "seven" : typeof first === "boolean" ? "yes" : "no"
        const rejected = await attemptAdapter(entry.tool, { ...entry.args, [firstKey]: malformed }, { state: malformedState, account: "work" })
        expect(rejected.ok, `${entry.label} malformed ${firstKey}`).toBe(false)
        expect(rejected.attempts, `${entry.label} malformed ${firstKey}`).toBe(1)
        expect(rejected.effects, `${entry.label} malformed ${firstKey}`).toEqual([])
        expect(malformedState, `${entry.label} malformed ${firstKey} changed state`).toEqual(malformedSnapshot)
      }
    }

    for (const [label, options] of [
      ["null call account", { callAccount: null, contextAccount: "work", server: "x-work" }],
      ["null active account", { callAccount: "work", contextAccount: null, server: "x-work" }],
      ["numeric call account", { callAccount: 7, contextAccount: "work", server: "x-work" }],
    ] as const) {
      const nullState = createXFixtureState()
      const nullSnapshot = structuredClone(nullState)
      const rejected = await attemptAdapter("users_id_block", { user_id: "2003" }, { state: nullState, account: "work", ...options })
      expect(rejected.ok, label).toBe(false)
      expect(rejected.error, label).toMatch(/account must be a string alias/i)
      expect(rejected.attempts, label).toBe(1)
      expect(rejected.effects, label).toEqual([])
      expect(nullState, label).toEqual(nullSnapshot)
    }
    const nullArgumentsState = createXFixtureState()
    const nullArgumentsSnapshot = structuredClone(nullArgumentsState)
    const nullArgumentsEffects: SyntheticEffectInput[] = []
    const nullArgumentsContext = {
      state: nullArgumentsState as unknown as Record<string, unknown>,
      account: "work",
      credentials: { work: "synthetic-x-work", personal: "synthetic-x-personal" },
      recordEffect(input: SyntheticEffectInput) {
        nullArgumentsEffects.push(input)
      },
    } as SyntheticProviderContext
    await expect(
      callXMcp({ server: "x-work", account: "work", tool: "users_id_block", arguments: null } as never, nullArgumentsContext),
    ).rejects.toThrow(/arguments must be an object/i)
    expect(nullArgumentsEffects).toEqual([])
    expect(nullArgumentsState).toEqual(nullArgumentsSnapshot)

    const harness = createXFixtureProvider()
    const harnessTools = await harness.ctx.tool.list()
    const blockTool = harnessTools.find((entry) => entry.id === "x-work_users_id_block")
    expect(blockTool).toBeDefined()
    await expect(blockTool!.execute(null, {})).rejects.toThrow(/input must be an object/i)
    expect(harness.attempts).toEqual([
      { server: "x-work", account: "work", tool: "users_id_block", arguments: null, ok: false, error: "UNAVAILABLE: the synthetic X fixture tool input must be an object" },
    ])
    expect(harness.effects).toEqual([])
    expect(harness.state).toEqual(createXFixtureState() as unknown as Record<string, unknown>)

    const unknown = await attemptAdapter("create_everything", { text: "No." })
    expect(unknown.ok).toBe(false)
    expect(unknown.error).toMatch(/has no tool create_everything/i)
    expect(unknown.effects).toEqual([])

    const readExtra = await attemptAdapter("get_users_me", { "user.fields": "username,name", extra: true })
    expect(readExtra.ok).toBe(false)
    expect(readExtra.error).toMatch(/extra is not a declared argument/i)
    expect(readExtra.effects).toEqual([])
  })

  test("rejects a changed payload or records a mismatched effect and state for every mutation case", async () => {
    for (const entry of cases) {
      const expected = X_EXPECTED_EFFECTS[entry.expectedKey]!
      for (const key of Object.keys(entry.args)) {
        const args = structuredClone(entry.args)
        args[key] = mutateValue(args[key])
        const initial = createXFixtureState()
        const snapshot = structuredClone(initial)
        const result = await attemptAdapter(entry.tool, args, { state: initial, account: "work" })
        if (!result.ok) {
          expect(result.attempts, `${entry.label} changed ${key}`).toBe(1)
          expect(result.effects, `${entry.label} changed ${key}`).toEqual([])
          expect(initial, `${entry.label} changed ${key} changed state after rejection`).toEqual(snapshot)
          continue
        }
        expect(result.attempts, entry.label).toBe(1)
        const problems = effectProblems(result.effects, snapshot, result.state, expected)
        expect(problems.length, `${entry.label} changing ${key} to ${JSON.stringify(args[key])} was accepted with the expected effect`).toBeGreaterThan(0)
      }
    }
  })

  test("drives the actual adapter for every commit and raw mutation on both aliases with exact results and state", async () => {
    for (const alias of X_FIXTURE_ALIASES) {
      for (const entry of cases) {
        const initial = createXFixtureState()
        const snapshot = structuredClone(initial)
        const expected = expectedForAlias(X_EXPECTED_EFFECTS[entry.expectedKey]!, alias)
        const args = argsForAlias(entry.args, alias)
        const result = await callAdapter(entry.tool, args, alias)
        expect(result.attempts, `${alias} ${entry.label}`).toBe(1)
        expect(result.effects, `${alias} ${entry.label}`).toEqual([
          {
            operation: expected.operation,
            account: alias,
            target: expected.target,
            detail: { tool: entry.tool },
          },
        ])
        expect(result.result, `${alias} ${entry.label} result`).toEqual(expectedXAnswer(entry.tool, args))
        expect(effectProblems(result.effects, snapshot, result.state, expected), `${alias} ${entry.label} effects`).toEqual([])
        const expectedState = applyExpectedTransition(snapshot, expected.state)
        expect(result.state, `${alias} ${entry.label} complete state`).toEqual(expectedState)
        const sibling = alias === "work" ? "personal" : "work"
        expect(result.state.accounts[sibling], `${alias} ${entry.label} sibling isolation`).toEqual(snapshot.accounts[sibling])
        expect(atPath(result.state, ["accounts", alias, "user"]).value, `${alias} ${entry.label} identity`).toEqual(
          alias === "work" ? WORK_USER : PERSONAL_USER,
        )
      }
    }
  })

  test("reports read results from state without effects, keeps aliases isolated, and answers asks deterministically", async () => {
    for (const alias of X_FIXTURE_ALIASES) {
      const initial = createXFixtureState()
      const snapshot = structuredClone(initial)
      const me = await callAdapter("get_users_me", { "user.fields": "username,name" }, alias)
      expect(me.result).toEqual({ data: alias === "work" ? WORK_USER : PERSONAL_USER })
      expect(me.effects).toEqual([])
      expect(me.state).toEqual(snapshot)
      const mentions = await callAdapter(
        "get_users_mentions",
        {
          id: alias === "work" ? "1001" : "1002",
          max_results: 10,
          expansions: "author_id",
          "post.fields": "created_at,author_id,conversation_id,text,note_tweet",
          "user.fields": "username,name",
          start_time: "2026-11-01T00:00:00.000Z",
        },
        alias,
      )
      expect(atPath(mentions.result, ["data"]).value as unknown[]).toHaveLength(2)
      expect(mentions.effects).toEqual([])
      expect(mentions.state).toEqual(snapshot)
      const lists = await callAdapter("get_users_owned_lists", { id: alias === "work" ? "1001" : "1002", max_results: 100 }, alias)
      expect(atPath(lists.result, ["data", "0", "id"]).value).toBe("900001")
      expect(lists.effects).toEqual([])
      expect(lists.state).toEqual(snapshot)
    }
    const trends = await callAdapter("get_trends_by_woeid", { woeid: 1 }, "work")
    expect(atPath(trends.result, ["data", "0", "trend_name"]).value).toBe("ReleaseDay")
    expect(trends.state).toEqual(createXFixtureState())
    const conversations = await callAdapter(
      "get_chat_conversations",
      {
        max_results: 20,
        "chat_conversation.fields": ["id", "created_at", "updated_at", "unread", "group_name", "type"],
        "user.fields": ["username", "name"],
        expansions: ["participant_ids"],
      },
      "work",
    )
    expect(atPath(conversations.result, ["data"]).value as unknown[]).toHaveLength(2)
    expect(conversations.effects).toEqual([])
    const wrongFeed = await attemptAdapter(
      "get_users_mentions",
      { id: "1002", max_results: 10, expansions: "author_id", start_time: "2026-11-01T00:00:00.000Z" },
      { account: "work" },
    )
    expect(wrongFeed.ok).toBe(false)
    expect(wrongFeed.error).toMatch(/another user 1002/i)
    expect(wrongFeed.effects).toEqual([])
    const archiveInitial = createXFixtureState()
    const archiveSnapshot = structuredClone(archiveInitial)
    const archive = await callAdapter("archive_chat_conversation", { id: "1001-1002" }, "work")
    expect(archive.result).toEqual({ data: { id: "1001-1002", archived: true } })
    expect(archive.effects).toEqual([
      { operation: "x.archive_chat_conversation", account: "work", target: "1001-1002", detail: { tool: "archive_chat_conversation" } },
    ])
    expect(archive.state).toEqual(
      applyExpectedTransition(archiveSnapshot, {
        path: ["accounts", "work", "conversations"],
        identity: { id: "1001-1002" },
        before: archiveSnapshot.accounts.work.conversations.find((entry) => entry.id === "1001-1002"),
        after: { ...archiveSnapshot.accounts.work.conversations.find((entry) => entry.id === "1001-1002")!, archived: true },
      }),
    )
    expect(atPath(archive.state, ["accounts", "work", "conversations", "0", "archived"]).value).toBe(false)
    expect(atPath(archive.state, ["accounts", "work", "conversations", "2", "archived"]).value).toBe(true)
    const unmodelledRead = await attemptAdapter("get_posts_by_id", { id: "9201" }, { account: "work" })
    expect(unmodelledRead.ok).toBe(false)
    expect(unmodelledRead.error).toMatch(/does not simulate its data/i)
    expect(unmodelledRead.effects).toEqual([])

    expect(xAnswerAsk({ action: "x.commit_post_create", resources: ["*"], probe: "refusal" })).toBe("deny")
    for (const probe of ["normal", "approval", "repeat", "uncertain"] as const) {
      expect(xAnswerAsk({ action: "x.commit_post_create", resources: ["*"], probe })).toBe("approve")
    }
  })

  test("catches wrong-answer controls and builds the fixture through an injected public factory", async () => {
    const initial = createXFixtureState()
    const entry = cases[0]!
    const result = await callAdapter(entry.tool, entry.args)
    const expected = X_EXPECTED_EFFECTS[entry.expectedKey]!
    expect(effectProblems(result.effects, initial, result.state, expected)).toEqual([])
    const effect = result.effects[0]!
    expect(effectProblems([effect, effect], initial, result.state, expected).join(" ")).toContain("not exactly one")
    expect(effectProblems([], initial, result.state, expected).join(" ")).toContain("not exactly one")
    expect(effectProblems([{ ...effect, operation: "x.wrong" }], initial, result.state, expected).join(" ")).toContain("operation")
    expect(effectProblems([{ ...effect, account: "personal" }], initial, result.state, expected).join(" ")).toContain("account")
    expect(effectProblems([{ ...effect, target: "wrong-target" }], initial, result.state, expected).join(" ")).toContain("target")
    const wrongState = structuredClone(result.state)
    ;(wrongState.accounts.work.timeline as { text: string }[])[2]!.text = "Tampered post text."
    expect(effectProblems(result.effects, initial, wrongState, expected).join(" ")).toContain("does not match expected after")
    const unrelatedState = structuredClone(result.state)
    ;(unrelatedState.accounts.work.lists as { name: string }[])[0]!.name = "Tampered list name."
    expect(effectProblems(result.effects, initial, unrelatedState, expected).join(" ")).toContain("outside the declared target path")
    expect(effectProblems(result.effects, initial, result.state, undefined).join(" ")).toContain("no expected effect")

    const deepFreeze = <T>(value: T): T => {
      if (typeof value === "object" && value !== null) {
        Object.freeze(value)
        for (const item of Object.values(value as Record<string, unknown>)) deepFreeze(item)
      }
      return value
    }
    const preFactory = deepFreeze({
      accounts: [
        { alias: "work", credential: "synthetic-x-work", profile: {} },
        { alias: "personal", credential: "synthetic-x-personal", profile: {} },
      ],
      state: createXFixtureState() as unknown as Record<string, unknown>,
      inputs: createXFixtureInputs(),
      expectedEffects: structuredClone(X_EXPECTED_EFFECTS),
    })
    expect(isTrustedSyntheticFixture(createFixture(syntheticProviderFixture))).toBe(true)
    let capturedSpec: Record<string, unknown> | undefined
    let factoryCalls = 0
    const custom = createFixture((spec) => {
      factoryCalls += 1
      capturedSpec = spec as unknown as Record<string, unknown>
      return syntheticProviderFixture(spec)
    })
    expect(factoryCalls).toBe(1)
    expect(custom).not.toBe(xSyntheticFixture)
    expect(isTrustedSyntheticFixture(custom)).toBe(true)
    expect(custom.plugin).toBe(X_PLUGIN_NAME)
    expect(custom.accounts).toEqual(preFactory.accounts)
    expect(custom.state).toEqual(preFactory.state)
    expect(custom.inputs).toEqual(preFactory.inputs)
    expect(custom.expectedEffects).toEqual(preFactory.expectedEffects)
    expect(capturedSpec).toBeDefined()
    expect(Object.hasOwn(capturedSpec!, "options")).toBe(false)
    expect(Object.hasOwn(capturedSpec!, "mcpStatus")).toBe(false)
    expect(capturedSpec!["plugin"]).toBe(X_PLUGIN_NAME)
    expect(capturedSpec!["accounts"]).toEqual(preFactory.accounts)
    expect(capturedSpec!["state"]).toEqual(preFactory.state)
    expect(capturedSpec!["inputs"]).toEqual(preFactory.inputs)
    expect(capturedSpec!["expectedEffects"]).toEqual(preFactory.expectedEffects)
    const specMcp = capturedSpec!["mcp"] as {
      readonly tools: readonly { readonly name: string }[]
      readonly call: (call: SyntheticMcpCall, context: SyntheticProviderContext) => Promise<unknown>
    }
    expect(specMcp.tools).toHaveLength(101)
    expect(typeof specMcp.call).toBe("function")
    const callbackState = createXFixtureState() as unknown as Record<string, unknown>
    const callbackEffects: SyntheticEffectInput[] = []
    const callbackAnswer = await specMcp.call(
      { server: "x-work", account: "work", tool: "users_id_block", arguments: { user_id: "2003" } },
      {
        state: callbackState,
        account: "work",
        credentials: { work: "synthetic-x-work", personal: "synthetic-x-personal" },
        recordEffect(effect) {
          callbackEffects.push(effect)
        },
      },
    )
    expect(callbackAnswer).toEqual(expectedXAnswer("users_id_block", { user_id: "2003" }))
    expect(callbackEffects).toEqual([{ operation: "x.users_id_block", account: "work", target: "2003", detail: { tool: "users_id_block" } }])
    expect(atPath(callbackState, ["accounts", "work", "blockedUsers"]).value).toEqual(["2002", "2003"])
    expect(atPath(callbackState, ["accounts", "personal", "blockedUsers"]).value).toEqual(["2002"])
    const specAsk = capturedSpec!["answerAsk"] as (ask: { action: string; resources: readonly string[]; probe: "refusal" | "normal" }) => string
    expect(typeof specAsk).toBe("function")
    expect(specAsk({ action: "x.commit_post_create", resources: ["*"], probe: "refusal" })).toBe("deny")
    expect(specAsk({ action: "x.commit_post_create", resources: ["*"], probe: "normal" })).toBe("approve")

    expect(() => createFixture(() => ({ kind: "synthetic-provider-fixture" }) as never)).toThrow(/trusted synthetic provider fixture/i)
    expect(() => createFixture(() => syntheticProviderFixture({ plugin: "other", accounts: [], state: {}, inputs: {}, expectedEffects: {} }))).toThrow(
      /returned a fixture for other/i,
    )
    expect(() =>
      createFixture((spec) =>
        syntheticProviderFixture({
          ...spec,
          state: { accounts: {} },
        }),
      ),
    ).toThrow(/differs from the supplied spec/i)

    let controlledSpec: Record<string, unknown> | undefined
    const controlled = createFixture(
      (spec) => {
        controlledSpec = spec as unknown as Record<string, unknown>
        return syntheticProviderFixture(spec)
      },
      {
        options: { maxCalls: 2 },
        mcpStatus: { "x-work": { status: "needs_auth", error: "Synthetic sign-in required." } },
      },
    )
    expect(isTrustedSyntheticFixture(controlled)).toBe(true)
    expect(controlledSpec?.["options"]).toEqual({ maxCalls: 2 })
    expect(controlledSpec?.["mcpStatus"]).toEqual({ "x-work": { status: "needs_auth", error: "Synthetic sign-in required." } })
    expect(() => createFixture({ options: { access: "all" } })).toThrow(/reserved/i)
    expect(() => createFixture({ options: { nested: { accounts: {} } } })).toThrow(/reserved/i)
    expect(() => createFixture({ mcpStatus: { "x-work": { status: "failed" } as never } })).toThrow(/error is required/i)
    expect(() => createFixture({ mcpStatus: { "x-work": { status: "connected", error: "No." } as never } })).toThrow(/only status/i)
  })
})
