/**
 * The programmatic X synthetic fixture and adapter.
 *
 * These tests validate the fixture through the public conformance surface, compare the independent 101-row MCP
 * classification with the manifest and guard routing, drive the actual adapter over the mutable synthetic X for every
 * action commit and raw MCP mutation on both aliases, and prove undeclared arguments, wrong server and account pairs,
 * payload changes and read-effect controls fail before dispatch or against the independent expected transition.
 * Pinned v0.8.3's generic worker is not invoked here.
 */
import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { isTrustedSyntheticFixture, syntheticProviderFixture, type SyntheticEffectInput, type SyntheticExpectedEffect, type SyntheticMcpCall, type SyntheticProviderContext, type SyntheticProviderFixture, type SyntheticProviderFixtureSpec } from "@we-the-rebel-alliance/plugin-contract/conformance"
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

    for (const alias of X_FIXTURE_ALIASES) {
      for (const [label, target, pattern] of [
        ["foreign edit target", "9101", /owned by another user 2002/i],
        ["nonexistent edit target", "999999", /has no post 999999 to edit/i],
      ] as const) {
        const editState = createXFixtureState()
        const editSnapshot = structuredClone(editState)
        const editRefusal = await attemptAdapter(
          "create_posts",
          { text: "An edit the fixture must refuse.", edit_options: { previous_post_id: target } },
          { state: editState, account: alias },
        )
        expect(editRefusal.ok, `${alias} ${label}`).toBe(false)
        expect(editRefusal.error, `${alias} ${label}`).toMatch(pattern)
        expect(editRefusal.effects, `${alias} ${label}`).toEqual([])
        expect(editState, `${alias} ${label} changed state`).toEqual(editSnapshot)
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
      const timeline = await callAdapter(
        "get_users_timeline",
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
      expect(atPath(timeline.result, ["data"]).value as unknown[]).toHaveLength(2)
      expect(timeline.effects).toEqual([])
      expect(timeline.state).toEqual(snapshot)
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
    ;(wrongState.accounts.work.timeline as { id: string; text: string }[]).find((post) => post.id === "9901")!.text = "Tampered post text."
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
    let factoryArity = -1
    const custom = createFixture((...args: [SyntheticProviderFixtureSpec]) => {
      factoryCalls += 1
      factoryArity = args.length
      const spec = args[0]
      capturedSpec = spec as unknown as Record<string, unknown>
      return syntheticProviderFixture(spec)
    })
    expect(factoryCalls).toBe(1)
    expect(factoryArity).toBe(1)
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
    expect(Object.isFrozen(capturedSpec)).toBe(true)
    expect(Object.isFrozen(capturedSpec!["state"])).toBe(true)
    const capturedState = capturedSpec!["state"] as { readonly accounts: Readonly<Record<string, unknown>> }
    expect(Object.isFrozen(capturedState.accounts)).toBe(true)
    expect(Object.isFrozen(capturedState.accounts["work"])).toBe(true)
    const specMcp = capturedSpec!["mcp"] as {
      readonly tools: readonly { readonly name: string }[]
      readonly call: (call: SyntheticMcpCall, context: SyntheticProviderContext) => Promise<unknown>
    }
    expect(Object.isFrozen(specMcp.tools)).toBe(true)
    expect(specMcp.tools).toHaveLength(101)
    expect(typeof specMcp.call).toBe("function")
    expect(specMcp.call).toBe(callXMcp)
    const specAsk = capturedSpec!["answerAsk"] as (ask: { action: string; resources: readonly string[]; probe: "refusal" | "normal" }) => string
    expect(specAsk).toBe(xAnswerAsk)
    expect(specAsk({ action: "x.commit_post_create", resources: ["*"], probe: "refusal" })).toBe("deny")
    expect(specAsk({ action: "x.commit_post_create", resources: ["*"], probe: "normal" })).toBe("approve")

    expect(() => createFixture(() => ({ kind: "synthetic-provider-fixture" }) as never)).toThrow(/not frozen/i)
    expect(() => createFixture(() => syntheticProviderFixture({ plugin: "other", accounts: [], state: {}, inputs: {}, expectedEffects: {} }))).toThrow(
      /plugin.*immutable pre-factory reference/i,
    )
    expect(() =>
      createFixture((spec) =>
        syntheticProviderFixture({
          ...spec,
          state: { accounts: {} },
        }),
      ),
    ).toThrow(/state.*immutable pre-factory reference/i)
    expect(() =>
      createFixture((spec) =>
        syntheticProviderFixture({
          ...spec,
          uncertain: { method: "unexpected_method" },
        }),
      ),
    ).toThrow(/uncertain/i)
    const frozenCopy = (base: SyntheticProviderFixture, extra: Readonly<Record<string, unknown>> = {}): SyntheticProviderFixture =>
      deepFreeze({ ...base, ...extra }) as unknown as SyntheticProviderFixture
    expect(() => createFixture((spec) => frozenCopy(syntheticProviderFixture(spec), { kind: "replacement" }))).toThrow(/unexpected fixture kind/i)
    expect(() => createFixture((spec) => frozenCopy(syntheticProviderFixture(spec), { extra: null }))).toThrow(/unexpected public field/i)
    expect(() =>
      createFixture((spec) => {
        const copy = { ...syntheticProviderFixture(spec) }
        Object.defineProperty(copy, "uncertain", { value: Object.freeze({ method: "extra" }), enumerable: false })
        return Object.freeze(copy)
      }),
    ).toThrow(/not an enumerable frozen data property/i)
    expect(() =>
      createFixture((spec) => {
        const copy = { ...syntheticProviderFixture(spec) }
        Object.defineProperty(copy, Symbol("extra"), { value: true, enumerable: true })
        return Object.freeze(copy)
      }),
    ).toThrow(/symbol key/i)
    expect(() => createFixture((spec) => frozenCopy(syntheticProviderFixture(spec), { accounts: null }))).toThrow(/accounts.*immutable pre-factory reference/i)
    expect(() =>
      createFixture((spec) =>
        frozenCopy(syntheticProviderFixture(spec), {
          accounts: deepFreeze([
            ...(syntheticProviderFixture(spec).accounts as readonly unknown[]),
            { alias: "other", credential: "synthetic-x-other", profile: {} },
          ]),
        }),
      ),
    ).toThrow(/accounts.*immutable pre-factory reference/i)
    expect(() =>
      createFixture((spec) => {
        const fixture = syntheticProviderFixture(spec)
        const copy = { ...fixture }
        Object.defineProperty(copy, "accounts", {
          get: () => fixture.accounts,
          enumerable: true,
        })
        return Object.freeze(copy)
      }),
    ).toThrow(/accounts is not an enumerable frozen data property/i)
    expect(() =>
      createFixture((spec) => {
        const fixture = syntheticProviderFixture(spec)
        const copy = { ...fixture }
        Object.defineProperty(copy, "state", {
          get: () => fixture.state,
          enumerable: true,
        })
        return Object.freeze(copy)
      }),
    ).toThrow(/state is not an enumerable frozen data property/i)
    expect(() =>
      createFixture(
        (spec) =>
          Object.freeze({
            ...syntheticProviderFixture(spec),
            state: Object.freeze(structuredClone(syntheticProviderFixture(spec).state)),
          }) as unknown as SyntheticProviderFixture,
      ),
    ).toThrow(/state.*not frozen/i)
    expect(() =>
      createFixture(
        (spec) =>
          Object.freeze({
            ...syntheticProviderFixture(spec),
            accounts: Object.freeze(syntheticProviderFixture(spec).accounts.map((account) => ({ ...account }))),
          }) as unknown as SyntheticProviderFixture,
      ),
    ).toThrow(/accounts\[\d+\].*not frozen/i)
    expect(() =>
      createFixture((spec) => {
        const fixture = syntheticProviderFixture(spec)
        const state = { ...(fixture.state as Readonly<Record<string, unknown>>) }
        Object.defineProperty(state, "hidden", { value: true, enumerable: false })
        Object.freeze(state)
        const copy = { ...fixture, state }
        return deepFreeze(copy)
      }),
    ).toThrow(/state\.hidden is not an enumerable frozen data property/i)
    expect(() =>
      createFixture((spec) =>
        frozenCopy(syntheticProviderFixture(spec), {
          inputs: { ...(syntheticProviderFixture(spec).inputs as Readonly<Record<string, unknown>>), extra: undefined },
        }),
      ),
    ).toThrow(/inputs.*immutable pre-factory reference/i)
    expect(() => createFixture((spec) => frozenCopy(syntheticProviderFixture(spec), { options: { maxCalls: 3 } }))).toThrow(/options/i)
    expect(() => createFixture((spec) => frozenCopy(syntheticProviderFixture(spec), { mcpStatus: { "x-work": { status: "connected" } } }))).toThrow(/mcpStatus/i)
    const defaultControls = createFixture((spec) => frozenCopy(syntheticProviderFixture(spec), { options: {}, mcpStatus: {} }))
    const defaultControlsFields = defaultControls as unknown as Record<string, unknown>
    expect(defaultControlsFields["options"]).toEqual({})
    expect(defaultControlsFields["mcpStatus"]).toEqual({})
    const controlledWithDefaults = createFixture(
      (spec) => frozenCopy(syntheticProviderFixture(spec), { options: { maxCalls: 2 }, mcpStatus: { "x-work": { status: "needs_auth", error: "Synthetic sign-in required." } } }),
      {
        options: { maxCalls: 2 },
        mcpStatus: { "x-work": { status: "needs_auth", error: "Synthetic sign-in required." } },
      },
    )
    const controlledWithDefaultsFields = controlledWithDefaults as unknown as Record<string, unknown>
    expect(controlledWithDefaultsFields["options"]).toEqual({ maxCalls: 2 })
    expect(controlledWithDefaultsFields["mcpStatus"]).toEqual({
      "x-work": { status: "needs_auth", error: "Synthetic sign-in required." },
    })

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

    interface ForeignContract {
      readonly isTrustedSyntheticFixture: (value: unknown) => boolean
      readonly syntheticProviderFixture: (spec: SyntheticProviderFixtureSpec) => SyntheticProviderFixture
    }
    interface ObservedFixture {
      readonly serialized: {
        readonly plugin: string
        readonly accounts: unknown
        readonly state: unknown
        readonly inputs: unknown
        readonly expectedEffects: unknown
        readonly uncertain?: unknown
        readonly mcpTools: readonly { readonly name: string; readonly mutating?: boolean; readonly arguments?: Readonly<Record<string, unknown>> }[]
        readonly hasFetch: boolean
        readonly hasAnswerAsk: boolean
        readonly hasMcp: boolean
        readonly hasMcpCall: boolean
      }
      readonly adapters: {
        readonly fetch?: ((request: unknown, context: SyntheticProviderContext) => unknown) | undefined
        readonly answerAsk?: ((ask: { readonly action: string; readonly resources: readonly string[]; readonly probe: string }) => string) | undefined
        readonly mcpCall?: ((call: SyntheticMcpCall, context: SyntheticProviderContext) => Promise<unknown>) | undefined
      }
    }
    interface ProbeCallbacks {
      readonly serializeSyntheticFixture: (fixture: unknown) => ObservedFixture
    }
    const graphRoot = mkdtempSync(join(tmpdir(), "x-factory-graph-"))
    try {
      writeFileSync(join(graphRoot, "package.json"), JSON.stringify({ private: true, type: "module" }))
      symlinkSync(join(fileURLToPath(new URL("../..", import.meta.url)), "node_modules"), join(graphRoot, "node_modules"), "dir")
      const contractDist = dirname(fileURLToPath(import.meta.resolve("@we-the-rebel-alliance/plugin-contract/conformance")))
      const cleanDir = join(graphRoot, "clean")
      const probeDir = join(graphRoot, "probe")
      cpSync(contractDist, cleanDir, { recursive: true })
      cpSync(contractDist, probeDir, { recursive: true })
      const chunksDirectory = join(probeDir, "chunks")
      const chunkName = readdirSync(chunksDirectory).find((name) =>
        readFileSync(join(chunksDirectory, name), "utf8").includes("function serializeSyntheticFixture("),
      )
      if (chunkName === undefined) throw new Error("the copied contract has no synthetic fixture chunk")
      const chunkPath = join(chunksDirectory, chunkName)
      writeFileSync(chunkPath, `${readFileSync(chunkPath, "utf8")}\nexport { syntheticFixtureSpec, serializeSyntheticFixture };\n`)
      const clean = (await import(pathToFileURL(join(cleanDir, "conformance.js")).href)) as ForeignContract
      const probe = (await import(pathToFileURL(join(probeDir, "conformance.js")).href)) as ForeignContract
      const probeCallbacks = (await import(pathToFileURL(chunkPath).href)) as ProbeCallbacks
      expect(clean.syntheticProviderFixture).not.toBe(syntheticProviderFixture)
      expect(probe.syntheticProviderFixture).not.toBe(syntheticProviderFixture)
      const cleanFixture = createFixture(clean.syntheticProviderFixture)
      expect(clean.isTrustedSyntheticFixture(cleanFixture)).toBe(true)
      expect(isTrustedSyntheticFixture(cleanFixture)).toBe(false)
      expect(cleanFixture.plugin).toBe(X_PLUGIN_NAME)
      expect(cleanFixture.accounts).toEqual(preFactory.accounts)
      expect(cleanFixture.state).toEqual(preFactory.state)
      expect(cleanFixture.inputs).toEqual(preFactory.inputs)
      expect(cleanFixture.expectedEffects).toEqual(preFactory.expectedEffects)

      let probeSpec: SyntheticProviderFixtureSpec | undefined
      const probeFixture = createFixture((spec) => {
        probeSpec = spec
        return probe.syntheticProviderFixture(spec)
      })
      expect(probe.isTrustedSyntheticFixture(probeFixture)).toBe(true)
      expect(isTrustedSyntheticFixture(probeFixture)).toBe(false)
      expect(probeSpec).toBeDefined()
      expect(Object.isFrozen(probeSpec)).toBe(true)
      expect(probeSpec!.answerAsk).toBe(xAnswerAsk)
      expect(probeSpec!.mcp?.call).toBe(callXMcp)
      expect(probeSpec!.mcp?.tools).toEqual(X_MCP_TOOLS)
      const observed = probeCallbacks.serializeSyntheticFixture(probeFixture)
      const { mcpTools, hasFetch, hasAnswerAsk, hasMcp, hasMcpCall, ...serializedFields } = observed.serialized
      expect(serializedFields).toEqual({
        plugin: X_PLUGIN_NAME,
        accounts: preFactory.accounts,
        state: preFactory.state,
        inputs: preFactory.inputs,
        expectedEffects: preFactory.expectedEffects,
      })
      expect(hasFetch).toBe(false)
      expect(hasAnswerAsk).toBe(true)
      expect(hasMcp).toBe(true)
      expect(hasMcpCall).toBe(true)
      expect(mcpTools).toEqual(X_MCP_TOOLS)
      expect(observed.adapters.fetch).toBeUndefined()
      expect(observed.adapters.answerAsk).toBe(xAnswerAsk)
      expect(observed.adapters.mcpCall).toBe(callXMcp)

      const callbackState = createXFixtureState() as unknown as Record<string, unknown>
      const callbackEffects: SyntheticEffectInput[] = []
      const callbackContext: SyntheticProviderContext = {
        state: callbackState,
        account: "work",
        credentials: { work: "synthetic-x-work", personal: "synthetic-x-personal" },
        recordEffect(effect) {
          callbackEffects.push(effect)
        },
      }
      await expect(
        observed.adapters.mcpCall!(
          { server: "x-work", account: "work", tool: "users_id_block", arguments: { user_id: "2003" } },
          callbackContext,
        ),
      ).resolves.toEqual(expectedXAnswer("users_id_block", { user_id: "2003" }))
      expect(callbackEffects).toEqual([{ operation: "x.users_id_block", account: "work", target: "2003", detail: { tool: "users_id_block" } }])
      expect(atPath(callbackState, ["accounts", "work", "blockedUsers"]).value).toEqual(["2002", "2003"])
      expect(atPath(callbackState, ["accounts", "personal", "blockedUsers"]).value).toEqual(["2002"])
      expect(await observed.adapters.answerAsk!({ action: "x.commit_post_create", resources: ["work:*"], probe: "refusal" })).toBe("deny")
      expect(await observed.adapters.answerAsk!({ action: "x.commit_post_create", resources: ["work:*"], probe: "normal" })).toBe("approve")

      const expectSpecIntact = (spec: SyntheticProviderFixtureSpec | undefined): void => {
        expect(spec).toBeDefined()
        expect(Object.isFrozen(spec)).toBe(true)
        expect(Object.keys(spec!).sort()).toEqual(["accounts", "answerAsk", "expectedEffects", "inputs", "mcp", "plugin", "state"])
        expect(spec!.plugin).toBe(X_PLUGIN_NAME)
        expect(spec!.accounts).toEqual(preFactory.accounts)
        expect(spec!.state).toEqual(preFactory.state)
        expect(spec!.inputs).toEqual(preFactory.inputs)
        expect(spec!.expectedEffects).toEqual(preFactory.expectedEffects)
        expect(spec!.answerAsk).toBe(xAnswerAsk)
        expect(spec!.mcp?.call).toBe(callXMcp)
        expect(spec!.mcp?.tools).toEqual(X_MCP_TOOLS)
        expect(Object.hasOwn(spec!, "fetch")).toBe(false)
      }
      expectSpecIntact(probeSpec)

      const combinedProblems = (fixture: SyntheticProviderFixture): string[] => {
        const problems: string[] = []
        if (
          !probe.isTrustedSyntheticFixture(fixture) ||
          isTrustedSyntheticFixture(fixture) ||
          clean.isTrustedSyntheticFixture(fixture)
        ) {
          return ["trust"]
        }
        const result = probeCallbacks.serializeSyntheticFixture(fixture)
        const { mcpTools: tools, hasFetch: fetchFlag, hasAnswerAsk: askFlag, hasMcp: mcpFlag, hasMcpCall: callFlag, ...fields } = result.serialized
        if (!sameJson(fields, {
          plugin: X_PLUGIN_NAME,
          accounts: preFactory.accounts,
          state: preFactory.state,
          inputs: preFactory.inputs,
          expectedEffects: preFactory.expectedEffects,
        })) problems.push("public fields")
        if (!sameJson(tools, X_MCP_TOOLS)) problems.push("mcp tools")
        if (fetchFlag !== false || result.adapters.fetch !== undefined) problems.push("fetch")
        if (!askFlag || result.adapters.answerAsk !== xAnswerAsk) problems.push("answerAsk")
        if (!mcpFlag || !callFlag || result.adapters.mcpCall !== callXMcp) problems.push("mcp callback")
        return problems
      }
      expect(combinedProblems(probeFixture)).toEqual([])
      expect(combinedProblems(cleanFixture)).toEqual(["trust"])

      const createObserved = (factory: (spec: SyntheticProviderFixtureSpec) => SyntheticProviderFixture) => {
        let captured: SyntheticProviderFixtureSpec | undefined
        const fixture = createFixture((spec) => {
          captured = spec
          return factory(spec)
        })
        expectSpecIntact(captured)
        return { fixture, spec: captured! }
      }
      const expectRefusedKeepingSpec = (
        factory: (spec: SyntheticProviderFixtureSpec) => SyntheticProviderFixture,
        pattern: RegExp,
      ): void => {
        let captured: SyntheticProviderFixtureSpec | undefined
        expect(() =>
          createFixture((spec) => {
            captured = spec
            return factory(spec)
          }),
        ).toThrow(pattern)
        expectSpecIntact(captured)
      }

      const hiddenControls = [
        {
          name: "missing mcp",
          expected: ["mcp callback", "mcp tools"],
          make: (spec: SyntheticProviderFixtureSpec) => probe.syntheticProviderFixture({ ...spec, mcp: undefined }),
        },
        {
          name: "substituted mcp call",
          expected: ["mcp callback"],
          absent: "mcp tools",
          make: (spec: SyntheticProviderFixtureSpec) =>
            probe.syntheticProviderFixture({ ...spec, mcp: { tools: spec.mcp?.tools ?? [], call: () => null } }),
        },
        {
          name: "substituted mcp tools",
          expected: ["mcp tools"],
          absent: "mcp callback",
          make: (spec: SyntheticProviderFixtureSpec) =>
            probe.syntheticProviderFixture({ ...spec, mcp: { tools: [], call: spec.mcp?.call } }),
        },
        {
          name: "unconditional approval",
          expected: ["answerAsk"],
          make: (spec: SyntheticProviderFixtureSpec) => probe.syntheticProviderFixture({ ...spec, answerAsk: () => "approve" }),
        },
        {
          name: "missing approval",
          expected: ["answerAsk"],
          make: (spec: SyntheticProviderFixtureSpec) => probe.syntheticProviderFixture({ ...spec, answerAsk: undefined }),
        },
        {
          name: "hidden fetch",
          expected: ["fetch"],
          make: (spec: SyntheticProviderFixtureSpec) =>
            probe.syntheticProviderFixture({ ...spec, fetch: () => ({ status: 200, body: {} }) }),
        },
      ] as const
      for (const control of hiddenControls) {
        const observed = createObserved(control.make)
        const problems = combinedProblems(observed.fixture)
        expect(problems, control.name).toContain(control.expected[0])
        for (const expected of control.expected.slice(1)) expect(problems, control.name).toContain(expected)
        if ("absent" in control) expect(problems, control.name).not.toContain(control.absent)
        expectSpecIntact(observed.spec)
      }

      const unconditionalApproval = createObserved((spec) => probe.syntheticProviderFixture({ ...spec, answerAsk: () => "approve" }))
      expect(combinedProblems(unconditionalApproval.fixture)).toEqual(["answerAsk"])
      expect(
        await probeCallbacks.serializeSyntheticFixture(unconditionalApproval.fixture).adapters.answerAsk!({
          action: "x.commit_post_create",
          resources: ["work:*"],
          probe: "refusal",
        }),
      ).toBe("approve")
      expect(
        await probeCallbacks.serializeSyntheticFixture(probeFixture).adapters.answerAsk!({
          action: "x.commit_post_create",
          resources: ["work:*"],
          probe: "refusal",
        }),
      ).toBe("deny")

      const distinctSubstitution = createObserved((spec) =>
        probe.syntheticProviderFixture({ ...spec, answerAsk: () => "approve" }),
      )
      expect(combinedProblems(distinctSubstitution.fixture)).toEqual(["answerAsk"])
      expect(distinctSubstitution.spec.answerAsk).toBe(xAnswerAsk)
      expect(distinctSubstitution.spec.mcp?.call).toBe(callXMcp)
      expect(distinctSubstitution.spec.mcp?.tools).toEqual(X_MCP_TOOLS)
      expectSpecIntact(distinctSubstitution.spec)
      expect(combinedProblems(probeFixture)).toEqual([])
      expectSpecIntact(probeSpec)

      expectRefusedKeepingSpec(
        (spec) => frozenCopy(probe.syntheticProviderFixture(spec), { uncertain: { method: "unexpected_method" } }),
        /uncertain/i,
      )
      expectRefusedKeepingSpec((spec) => {
        const fixture = probe.syntheticProviderFixture(spec)
        const copy = { ...fixture }
        Object.defineProperty(copy, "uncertain", { value: Object.freeze({ method: "unexpected_method" }), enumerable: false })
        return Object.freeze(copy)
      }, /not an enumerable frozen data property/i)
      expectRefusedKeepingSpec(
        (spec) => frozenCopy(probe.syntheticProviderFixture(spec), { uncertain: undefined }),
        /unexpected public field/i,
      )
      expectRefusedKeepingSpec(
        (spec) =>
          frozenCopy(probe.syntheticProviderFixture(spec), {
            accounts: deepFreeze([
              ...(spec.accounts as readonly unknown[]),
              { alias: "other", credential: "synthetic-x-other", profile: {} },
            ]),
          }),
        /accounts.*immutable pre-factory reference/i,
      )
      expectRefusedKeepingSpec(
        (spec) =>
          frozenCopy(probe.syntheticProviderFixture(spec), {
            state: deepFreeze({ ...(spec.state as Readonly<Record<string, unknown>>), accounts: {} }),
          }),
        /state.*immutable pre-factory reference/i,
      )
      expectSpecIntact(probeSpec)
      expect(combinedProblems(probeFixture)).toEqual([])
    } finally {
      rmSync(graphRoot, { recursive: true, force: true })
    }
  })
})
