// The greenfield rule (AGENTS.md rule 8): no dead code, and no capability wider than the code behind it.
//
// The first test asks the TypeScript compiler which declarations in `src/` and `test/support/` another file really
// imports. Matching text would count a comment, a local variable or the declaring file itself, so a re-exported name
// would pass while nothing imported it; the compiler resolves the identifier instead. The second runs the plugin's own
// handlers through the provider and records which X tools they execute, so a method cannot declare a tool it never runs
// and cannot run one it does not declare.
import { describe, expect, test } from "vitest"
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, relative, resolve, sep } from "node:path"
import { fileURLToPath } from "node:url"
import ts from "typescript"
import { manifest } from "../../src/manifest.js"
import { createDailyBudget } from "../../src/provider/daily-budget.js"
import { createProvider, FEEDS, type ToolExecutor } from "../../src/provider/index.js"
import { createObservations } from "../../src/accounts.js"
import { createHandlers } from "../../src/handlers/index.js"
import { accountsOf } from "@we-the-rebel-alliance/plugin-contract/accounts"
import type { MethodCall } from "@we-the-rebel-alliance/plugin-contract/register"
import { SYNTHETIC_COST_AUTHORITY } from "../support/paid.js"

const root = fileURLToPath(new URL("../..", import.meta.url))
const config = ts.readConfigFile(join(root, "tsconfig.json"), (path) => readFileSync(path, "utf8"))
if (config.error !== undefined) throw new Error(ts.flattenDiagnosticMessageText(config.error.messageText, "\n"))
const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, root)
const program = ts.createProgram({ rootNames: parsed.fileNames, options: parsed.options })

/** A file's path from the repository root, with `/` separators on every platform. */
const shown = (file: string): string => relative(root, file).split(sep).join("/")

/** The module a specifier names, resolved the way Node resolves a `.js` import of a `.ts` source, or undefined. */
function resolved(from: string, specifier: string): string | undefined {
  if (!specifier.startsWith(".")) return undefined
  const base = resolve(dirname(from), specifier)
  const candidate = base.replace(/\.js$/, ".ts")
  return existsSync(candidate) ? candidate : undefined
}

/**
 * Every exported declaration the compiler says no other file imports, for the directories that must not carry one.
 *
 * A name is live only when another file's source names it in an `import` statement that resolves back to this module: a
 * re-export nobody imports is dead, because nothing outside the file keeps the promise it makes. Reading the import
 * statements means a comment, a local variable or the declaring file itself cannot mask a dead export, which counting
 * text could.
 */
function deadExports(directories: readonly string[]): string[] {
  const named = new Map<string, Set<string>>()
  const declare = (file: string, name: string) => {
    const held = named.get(file) ?? new Set<string>()
    held.add(name)
    named.set(file, held)
  }
  const checker = program.getTypeChecker()
  for (const source of program.getSourceFiles()) {
    if (source.isDeclarationFile) continue
    const path = shown(source.fileName)
    if (!directories.some((directory) => path.startsWith(`${directory}/`))) continue
    // The checker speaks for every form of export: `const`, `function`, `class`, `interface`, `type`, `enum` and
    // `export { x }` alike. Reading statements by hand missed `export const`, whose names sit in its declaration list.
    const symbol = checker.getSymbolAtLocation(source)
    if (symbol === undefined) continue
    for (const exported of checker.getExportsOfModule(symbol)) {
      // `default` is not imported by a file here: the host loads `src/index.ts` as the package's `./server` entry, so
      // the export is the contract with OpenCode rather than dead weight.
      if (exported.getName() === "default") continue
      declare(source.fileName, exported.getName())
    }
  }

  const imported = new Map<string, Set<string>>()
  const add = (file: string, name: string) => {
    const held = imported.get(file) ?? new Set<string>()
    held.add(name)
    imported.set(file, held)
  }
  for (const source of program.getSourceFiles()) {
    if (source.isDeclarationFile) continue
    for (const statement of source.statements) {
      if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue
      const target = resolved(source.fileName, statement.moduleSpecifier.text)
      if (target === undefined) continue
      const bindings = statement.importClause?.namedBindings
      if (bindings !== undefined && ts.isNamedImports(bindings)) {
        for (const element of bindings.elements) add(target, (element.propertyName ?? element.name).text)
      } else if (bindings !== undefined) {
        add(target, "*")
      }
    }
  }

  const dead: string[] = []
  for (const [file, names] of named) {
    for (const name of names) {
      if (imported.get(file)?.has(name) === true) continue
      dead.push(`${shown(file)}: ${name}`)
    }
  }
  return dead.sort()
}

describe("no dead code", () => {
  test("every export in src/ is imported by another file", () => {
    expect(deadExports(["src"])).toEqual([])
  })

  test("every export in test/support/ is imported by another file", () => {
    // The harness and the synthetic X are a test's furniture too: an export no other file imports is as dead as one in
    // `src/`.
    expect(deadExports(["test/support"])).toEqual([])
  })

  test("every method declares exactly the X tools its handler runs", async () => {
    // One recording host: every execute records the alias's server and tool, and answers as X would, so the real
    // handlers run end to end and the provider is the code under test, not a stand-in for it.
    const called: string[] = []
    const executors: readonly ToolExecutor[] = ["x", "x-work"].flatMap((server) =>
      ["get_users_me", "get_users_mentions", "get_users_bookmarks", "get_users_timeline", "get_users_by_username", "get_chat_conversations", "get_trends_by_woeid", "get_users_owned_lists"].map((tool) => ({
        id: `${server}_${tool}`,
        async execute() {
          called.push(tool)
          if (tool === "get_users_me") {
            return { output: { data: { id: "1001", username: "anawork", name: "Ana Work" } } }
          }
          if (tool === "get_trends_by_woeid") {
            return { output: { data: [{ trend_name: "FixtureTrend" }] } }
          }
          return { output: { data: [], meta: { result_count: 0 } } }
        },
      })),
    )
    const provider = createProvider({
      tools: { async list() { return executors } },
      servers: async () => [{ name: "x", status: "connected" }, { name: "x-work", status: "connected" }],
    })
    const plan = accountsOf(manifest, { accounts: { work: {} } })
    if (!plan.ok) throw new Error(plan.problems.join("; "))
    const state = mkdtempSync(join(tmpdir(), "x-plugin-dead-code-"))
    try {
      const budgetFile = join(state, "daily-limits.json")
      const handlers = createHandlers({
        manifest,
        version: "0.0.11",
        hostVersion: "2.6.7",
        profiles: plan.value.accounts,
        provider,
        observations: createObservations(),
        dailyBudget: createDailyBudget({ filePath: budgetFile, now: () => Date.parse("2026-11-25T12:00:00.000Z") }),
        // Synthetic test-only cost authority: this recording proves which X tools the handlers run, not real provider
        // pricing.
        cost: SYNTHETIC_COST_AUTHORITY,
        maxCalls: 6,
        now: () => Date.parse("2026-11-25T12:00:00.000Z"),
        problems: () => [],
      })
      const call: MethodCall = {
        sessionID: "ses_fixture",
        agent: "build",
        messageID: "msg_fixture",
        id: "call_fixture",
        signal: new AbortController().signal,
        progress: async () => undefined,
        account: "work",
        bus: {} as MethodCall["bus"],
        unguardedAgents: async () => ({ ok: true, agents: [] }),
        door: "rpc",
        traceparent: "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01",
      }

      // `status` reads no tool at all, so it must leave the recorder empty.
      const before = called.length
      await handlers.status!.run({}, call)
      expect(called.slice(before)).toEqual([])
      expect(manifest.methods["status"]?.operations).toBeUndefined()

      // `probe` reads the identity, and only the identity.
      const probeAt = called.length
      await handlers.probe!.run({}, call)
      expect([...new Set(called.slice(probeAt))]).toEqual(["get_users_me"])
      expect(manifest.methods["probe"]?.operations).toEqual(["get_users_me"])

      // `events_list` reads the identity and one feed's own read, for every feed, with nothing else.
      const eventsHandlers = createHandlers({
        manifest,
        version: "0.0.11",
        hostVersion: "2.6.7",
        profiles: plan.value.accounts,
        provider,
        observations: createObservations(),
        dailyBudget: createDailyBudget({ filePath: budgetFile, now: () => Date.parse("2026-11-25T12:00:00.000Z") }),
        cost: SYNTHETIC_COST_AUTHORITY,
        maxCalls: 6,
        now: () => Date.parse("2026-11-25T12:00:00.000Z"),
        problems: () => [],
      })
      const seen = new Set<string>()
      for (const feed of FEEDS) {
        const at = called.length
        await eventsHandlers.events_list!.run({ source: feed, since: "2026-11-01T00:00:00.000Z" }, call)
        for (const tool of called.slice(at)) seen.add(tool)
      }
      const ran = [...seen].sort()
      expect(ran).toEqual(["get_users_bookmarks", "get_users_me", "get_users_mentions", "get_users_timeline"])
      expect([...(manifest.methods["events_list"]?.operations ?? [])].sort()).toEqual(ran)

      // Each source declares its own read, and the identity it needs, and nothing more.
      const reads = Object.fromEntries(manifest.sources.map((source) => [source.input?.["source"], [...(source.operations ?? [])].sort()]))
      expect(reads).toEqual({
        mentions: ["get_users_me", "get_users_mentions"],
        bookmarks: ["get_users_bookmarks", "get_users_me"],
        timeline: ["get_users_me", "get_users_timeline"],
        dms: ["get_chat_conversations"],
        trends: ["get_trends_by_woeid"],
        lists: ["get_users_me", "get_users_owned_lists"],
      })

      // `dms_inbox` reads the conversations, and nothing else.
      const atDms = called.length
      await handlers.dms_inbox!.run({ source: "dms" }, call)
      expect([...new Set(called.slice(atDms))]).toEqual(["get_chat_conversations"])
      expect(manifest.methods["dms_inbox"]?.operations).toEqual(["get_chat_conversations"])

      // `trends_list` reads trends, and nothing else.
      const atTrends = called.length
      await handlers.trends_list!.run({ source: "trends" }, call)
      expect([...new Set(called.slice(atTrends))]).toEqual(["get_trends_by_woeid"])
      expect(manifest.methods["trends_list"]?.operations).toEqual(["get_trends_by_woeid"])

      // `lists_list` reads the identity and the account's owned lists, and nothing else.
      const atLists = called.length
      await handlers.lists_list!.run({ source: "lists" }, call)
      expect([...new Set(called.slice(atLists))]).toEqual(["get_users_me", "get_users_owned_lists"])
      expect(manifest.methods["lists_list"]?.operations).toEqual(["get_users_me", "get_users_owned_lists"])

      // Every plan declines to declare an X tool, because a preview writes nothing and reads nothing.
      for (const action of manifest.actions) expect(`${action.preview}: ${manifest.methods[action.preview]?.operations === undefined}`).toBe(`${action.preview}: true`)
    } finally {
      rmSync(state, { recursive: true, force: true })
    }
  })
})
