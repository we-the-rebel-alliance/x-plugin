// The package and its manifest: the shape the standard names, and the methods inventory's classes.
import { describe, expect, test } from "vitest"
import { spawnSync } from "node:child_process"
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { evaluate, rulesFor } from "@we-the-rebel-alliance/plugin-contract/access"
import { checkManifest, manifestHash, readInstalledManifest, resolveSourceCategory } from "@we-the-rebel-alliance/plugin-contract/manifest"
import { manifest } from "../../src/manifest.js"
import { FEEDS } from "../../src/provider/index.js"

interface PackageFile {
  readonly name: string
  readonly version: string
  readonly private?: boolean
  readonly description: string
  readonly exports: Record<string, string>
  readonly files: string[]
  readonly devDependencies: Record<string, string>
  readonly dependencies?: Record<string, string>
  readonly peerDependencies?: Record<string, string>
  readonly scripts: Record<string, string>
  readonly capabilities: typeof manifest
}

const root = fileURLToPath(new URL("../..", import.meta.url))
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as PackageFile
const git = (...args: string[]) => spawnSync("git", args, { cwd: root, encoding: "utf8" })
const npm = (...args: string[]) =>
  spawnSync("npm", args, { cwd: root, encoding: "utf8", env: { ...process.env, npm_config_update_notifier: "false" } })

describe("the package", () => {
  test("is the standard's name, version, exports and files, with devDependencies only", () => {
    expect(pkg.name).toBe("@we-the-rebel-alliance/x-plugin")
    expect(pkg.version).toBe("0.0.12")
    expect(pkg.exports).toEqual({
      "./server": "./dist/index.js",
      "./package.json": "./package.json",
      "./presentation.v1.json": "./presentation.v1.json",
      "./icon.svg": "./assets/icon.svg",
      "./icon-128.png": "./assets/icon-128.png",
      "./icon-256.png": "./assets/icon-256.png",
    })
    expect(pkg.files).toEqual(["dist", "skills", "assets", "presentation.v1.json", "README.md", "LICENSE", "NOTICE"])
    expect(pkg.dependencies).toBeUndefined()
    expect(pkg.peerDependencies).toBeUndefined()
    expect(pkg.devDependencies["@we-the-rebel-alliance/plugin-contract"]).toBe(
      "git+https://github.com/we-the-rebel-alliance/plugin-contract.git#v0.8.3",
    )
    expect(pkg.devDependencies["@opencode/plugin"]).toBe("2.6.7")
    expect(pkg.devDependencies["@opencode/sdk"]).toBe("2.6.7")
    expect(pkg.scripts.check).toContain("npx plugin-kit check")
  })

  test("is private, and its description is one line of at most 120 characters with no full stop", () => {
    expect(pkg.private).toBe(true)
    expect(pkg.description.length).toBeLessThanOrEqual(120)
    expect(pkg.description).not.toMatch(/\.$/)
    expect(pkg.description).not.toMatch(/[\r\n]/)
  })

  test("runs the same lint, typecheck and tests the reusable workflow runs", () => {
    expect(pkg.scripts.lint).toBe("biome check .")
    expect(pkg.devDependencies["@biomejs/biome"]).toBe("2.6.9")
    expect(pkg.devDependencies["vitest"]).toBe("5.1.1")
    expect(pkg.devDependencies["@types/bun"]).toBeUndefined()
    expect(pkg.scripts.test).toBe("node scripts/check-presentation.mjs && vitest run")
    expect(pkg.scripts.check).toContain("npm run lint")
    expect(pkg.scripts.check).toContain("npm run check:brand")
  })

})

describe("the committed bundle", () => {
  test("dist/index.js is committed at HEAD and is what ./server names", () => {
    expect(pkg.exports["./server"]).toBe("./dist/index.js")
    expect(existsSync(join(root, "dist/index.js"))).toBe(true)
    expect(git("cat-file", "-e", "HEAD:dist/index.js").status).toBe(0)
  })

  test("a fresh bundle leaves the committed dist unchanged", () => {
    const built = npm("run", "bundle")
    expect(built.status).toBe(0)
    const diff = git("diff", "--exit-code", "--", "dist")
    expect(diff.stdout).toBe("")
    expect(diff.status).toBe(0)
    expect(git("status", "--porcelain", "--", "dist").stdout).toBe("")
  }, 120_000)

  test("no lifecycle script makes npm prepare a git install", () => {
    for (const name of ["prepack", "prepare", "preinstall", "install", "postinstall"]) expect(pkg.scripts[name]).toBeUndefined()
    expect(pkg.scripts["build"]).toBeUndefined()
    expect(pkg.scripts["bundle"]).toBe("node scripts/build.mjs")
    expect(readFileSync(join(root, "scripts", "build.mjs"), "utf8")).toContain("esbuild")
  })
})

describe("the manifest", () => {
  test("is the standard's identity, wire version and exact host range", () => {
    expect(manifest.version).toBe(2)
    expect(checkManifest(manifest)).toMatchObject({ ok: true })
    expect(manifest.plugin.name).toBe("x")
    expect(manifest.plugin.vendor).toEqual({ id: "x", name: "X", domain: "x.com" })
    expect(manifest.plugin.host).toEqual({ opencode: "2.6.7", tested: [] })
    expect(manifest.plugin.icons.length).toBeGreaterThan(0)
    expect(manifest.plugin.summary.length).toBeLessThanOrEqual(400)
    expect(manifest.plugin.summary.split("\n")).toHaveLength(1)
    const installed = readInstalledManifest(root, { version: pkg.version })
    expect(installed.ok).toBe(true)
    if (installed.ok) expect(installed.value.hash).toBe(manifestHash(manifest))
  })

  test("accounts are one vendor MCP server per alias", () => {
    expect(manifest.accounts).toEqual({
      via: "mcp",
      profile: { $ref: "#/options/properties/accounts/additionalProperties" },
      owner: "x",
    })
    const accounts = manifest.options["properties"] as Record<string, Record<string, unknown>>
    expect(accounts["access"]).toMatchObject({ default: "all", enum: ["all", "ask-changes", "read-only"] })
    expect(accounts["allowUntestedHost"]).toMatchObject({ default: false })
  })

  test("every callable is classified: 33 own methods and 101 pass-through tools", () => {
    const counts: Record<string, number> = {}
    for (const item of Object.values(manifest.methods)) counts[item.class] = (counts[item.class] ?? 0) + 1
    expect(Object.keys(manifest.methods)).toHaveLength(134)
    expect(counts).toEqual({ read: 77, write: 26, send: 17, delete: 6, export: 1, admin: 7 })
    for (const own of ["status", "accounts_list", "probe", "events_list", "dms_inbox", "trends_list", "lists_list", "plan_revoke"]) expect(manifest.methods[own]?.class).toBe("read")
    expect(manifest.methods["revoke"]).toMatchObject({ class: "write", accounts: "optional", commits: "plan_revoke" })
    expect(manifest.methods["status"]?.accounts).toBe("none")
    expect(manifest.methods["accounts_list"]?.accounts).toBe("none")
    expect(manifest.methods["probe"]?.accounts).toBe("optional")
    expect(manifest.methods["events_list"]?.accounts).toBe("optional")
    expect(manifest.methods["plan_revoke"]?.accounts).toBe("optional")
    for (const [name, item] of Object.entries(manifest.methods)) {
      if (!name.startsWith("mcp:")) continue
      expect(item.accounts).toBe("optional")
      expect(item.operations).toEqual([name.slice("mcp:".length)])
      expect(item.effect, name).toBeUndefined()
    }
    expect(Object.hasOwn(manifest.methods, "mcp:*")).toBe(false)
    expect(Object.hasOwn(manifest.methods, "mcp:made_up_tool")).toBe(false)
    // Allow-by-default: every method is unpinned and under `all` runs without an ask; no method declares effect: ask.
    for (const [name, item] of Object.entries(manifest.methods)) expect(item.effect, name).toBeUndefined()
    const rules = rulesFor(manifest, "all", ["work", "personal"])
    const effectOf = (action: string) => evaluate(rules, action, "*")
    expect(effectOf("x.accounts_list")).toBe("allow")
    expect(effectOf("x.probe")).toBe("allow")
    expect(effectOf("x-work_get_users_by_username")).toBe("allow")
    expect(effectOf("x-work_get_users_me")).toBe("allow")
    expect(effectOf("x-work_get_chat_conversations")).toBe("allow")
    expect(effectOf("x-work_create_posts")).toBe("allow")
    expect(effectOf("x-work_send_chat_message")).toBe("allow")
    expect(effectOf("x-work_users_id_block")).toBe("allow")
    expect(effectOf("x-work_media_upload")).toBe("allow")
    expect(effectOf("x-work_cancel_scheduled_call")).toBe("allow")
    expect(effectOf("x-work_chat_media_download")).toBe("allow")
    expect(rules.filter((rule) => rule.action.includes("*")).length).toBe(0)
    const askRules = rulesFor(manifest, "ask-changes", ["work", "personal"])
    const askOf = (action: string) => evaluate(askRules, action, "*")
    expect(askOf("x.probe")).toBe("allow")
    expect(askOf("x.commit_post_create")).toBe("ask")
    expect(askOf("x-work_create_posts")).toBe("ask")
    expect(askOf("x-work_send_chat_message")).toBe("ask")
    expect(askOf("x-work_users_id_block")).toBe("ask")
    expect(askOf("x-work_media_upload")).toBe("ask")
    expect(askOf("x-work_get_users_me")).toBe("allow")
    const readOnlyRules = rulesFor(manifest, "read-only", ["work", "personal"])
    const readOnlyOf = (action: string) => evaluate(readOnlyRules, action, "*")
    expect(readOnlyOf("x.probe")).toBe("allow")
    expect(readOnlyOf("x.commit_post_create")).toBe("deny")
    expect(readOnlyOf("x-work_create_posts")).toBe("deny")
    expect(readOnlyOf("x-work_get_users_me")).toBe("allow")
  })

  test("the inventory's harder classes are not flattened", () => {
    expect(manifest.methods["mcp:delete_users_bookmark"]?.class).toBe("delete")
    expect(manifest.methods["mcp:remove_lists_member_by_user_id"]?.class).toBe("delete")
    expect(manifest.methods["mcp:chat_media_download"]?.class).toBe("export")
    expect(manifest.methods["mcp:get_chat_message_request"]?.class).toBe("write")
    expect(manifest.methods["mcp:create_posts"]?.class).toBe("send")
    expect(manifest.methods["commit_chat_read"]?.class).toBe("send")
    expect(manifest.methods["mcp:users_id_block"]?.class).toBe("admin")
    for (const name of ["mcp:get_chat_conversation", "mcp:get_chat_conversation_events", "mcp:get_chat_conversations", "mcp:get_chat_message_requests", "mcp:get_users_public_key", "mcp:get_users_public_keys"]) {
      expect(manifest.methods[name]).toMatchObject({ class: "read" })
      expect(manifest.methods[name]?.effect).toBeUndefined()
    }
  })

  test("six sources: three feeds, a chat inbox, a private trends list and a private lists snapshot on one metered service", () => {
    const feeds = manifest.sources.filter((source) => source.kind === "events")
    expect(manifest.sources.map((source) => source.id)).toEqual(["x.mentions", "x.bookmarks", "x.timeline", "x.dms", "x.trends", "x.lists"])
    expect(feeds.map((source) => (source.kind === "events" ? source.reads : ""))).toEqual(["message", "bookmark", "message"])
    expect(manifest.sources.map((source) => source.category)).toEqual(["social", "social", "social", "chat", "social", "social"])
    expect(manifest.sources.map((source) => source.private)).toEqual([true, true, true, true, false, true])
    expect(manifest.sources.map((source) => source.scope)).toEqual([undefined, undefined, undefined, undefined, undefined, undefined])
    for (const source of manifest.sources) expect(resolveSourceCategory(source)).toEqual({ ok: true, category: source.category, via: "declared" })
    for (const source of feeds) {
      expect(source.method).toBe("events_list")
      expect(source.service).toEqual({ id: "x.feeds", label: "X" })
      expect(source.input).toEqual({ source: (source.input as { source: string }).source })
      expect(FEEDS).toContain((source.input as { source: string }).source as (typeof FEEDS)[number])
      expect(source.cost).toEqual({ class: "metered" })
      expect(source.maxBytes).toBe(900_000)
      expect(source.urlHosts).toEqual(["x.com"])
      expect(source.operations).toEqual(["get_users_me", { mentions: "get_users_mentions", bookmarks: "get_users_bookmarks", timeline: "get_users_timeline" }[(source.input as { source: "mentions" | "bookmarks" | "timeline" }).source]])
      expect(source.signals).toBeUndefined()
    }
    expect(manifest.methods["events_list"]?.operations).toEqual([
      "get_users_me",
      "get_users_mentions",
      "get_users_timeline",
      "get_users_bookmarks",
    ])
    const dms = manifest.sources.find((source) => source.id === "x.dms")
    expect(dms).toEqual({
      id: "x.dms",
      kind: "snapshot",
      category: "chat",
      output: "inbox",
      method: "dms_inbox",
      input: { source: "dms" },
      service: { id: "x.feeds", label: "X" },
      operations: ["get_chat_conversations"],
      signals: ["bus"],
      private: true,
      cost: { class: "metered" },
      maxBytes: 65_536,
    })
    expect(manifest.methods["dms_inbox"]).toEqual({ class: "read", accounts: "optional", operations: ["get_chat_conversations"] })
    expect(manifest.sources.find((source) => source.id === "x.trends")).toEqual({
      id: "x.trends",
      kind: "snapshot",
      category: "social",
      output: "list",
      method: "trends_list",
      input: { source: "trends" },
      service: { id: "x.feeds", label: "X" },
      operations: ["get_trends_by_woeid"],
      private: false,
      cost: { class: "metered" },
      maxBytes: 65_536,
    })
    expect(manifest.sources.find((source) => source.id === "x.lists")).toEqual({
      id: "x.lists",
      kind: "snapshot",
      category: "social",
      output: "list",
      method: "lists_list",
      input: { source: "lists" },
      service: { id: "x.feeds", label: "X" },
      operations: ["get_users_me", "get_users_owned_lists"],
      private: true,
      cost: { class: "metered" },
      maxBytes: 65_536,
    })
    expect(manifest.methods["trends_list"]).toEqual({ class: "read", accounts: "optional", operations: ["get_trends_by_woeid"] })
    expect(manifest.methods["lists_list"]).toEqual({ class: "read", accounts: "optional", operations: ["get_users_me", "get_users_owned_lists"] })
  })

  test("the thirteen actions preview one method and commit another, with real combined effects and no unproven undo claim", () => {
    expect(manifest.actions.map((action) => action.id)).toEqual([
      "x.revoke",
      "x.post-create",
      "x.chat-send",
      "x.bookmark-add",
      "x.bookmark-remove",
      "x.chat-read",
      "x.chat-archive",
      "x.article-draft",
      "x.post-reply",
      "x.post-quote",
      "x.post-edit",
      "x.chat-unread",
      "x.chat-unarchive",
    ])
    expect(manifest.actions.map((action) => [action.id, action.effects, action.reversible, action.undo, action.preview, action.commit])).toEqual([
      ["x.revoke", ["local"], false, undefined, "plan_revoke", "revoke"],
      ["x.post-create", ["notify", "spend", "irreversible"], false, undefined, "plan_post_create", "commit_post_create"],
      ["x.chat-send", ["notify", "spend", "irreversible"], false, undefined, "plan_chat_send", "commit_chat_send"],
      ["x.bookmark-add", ["spend"], false, undefined, "plan_bookmark_add", "commit_bookmark_add"],
      ["x.bookmark-remove", ["spend"], false, undefined, "plan_bookmark_remove", "commit_bookmark_remove"],
      ["x.chat-read", ["spend"], false, undefined, "plan_chat_read", "commit_chat_read"],
      ["x.chat-archive", ["spend"], false, undefined, "plan_chat_archive", "commit_chat_archive"],
      ["x.article-draft", ["spend"], false, undefined, "plan_article_draft", "commit_article_draft"],
      ["x.post-reply", ["notify", "spend", "irreversible"], false, undefined, "plan_post_reply", "commit_post_reply"],
      ["x.post-quote", ["notify", "spend", "irreversible"], false, undefined, "plan_post_quote", "commit_post_quote"],
      ["x.post-edit", ["notify", "spend", "irreversible"], false, undefined, "plan_post_edit", "commit_post_edit"],
      ["x.chat-unread", ["spend"], false, undefined, "plan_chat_unread", "commit_chat_unread"],
      ["x.chat-unarchive", ["spend"], false, undefined, "plan_chat_unarchive", "commit_chat_unarchive"],
    ])
    for (const action of manifest.actions) {
      expect(action.title.length).toBeGreaterThan(0)
      expect(action.description.length).toBeGreaterThan(0)
      expect(typeof action.title).toBe("string")
      expect(typeof action.description).toBe("string")
      expect(typeof action.reversible).toBe("boolean")
      expect(Array.isArray(action.effects)).toBe(true)
      if (action.reversible) {
        expect(action.undo).toBeDefined()
        expect(action.undo).not.toBe(action.id)
        expect(manifest.actions.some((other) => other.id === action.undo)).toBe(true)
        expect(action.effects).not.toContain("irreversible")
      } else {
        expect(action.undo).toBeUndefined()
      }
    }
    const appliesTo = Object.fromEntries(manifest.actions.map((action) => [action.id, action.appliesTo?.sources ?? []]))
    expect(appliesTo).toEqual({
      "x.revoke": [],
      "x.post-create": ["x.mentions", "x.timeline"],
      "x.chat-send": ["x.dms"],
      "x.bookmark-add": ["x.mentions", "x.timeline", "x.bookmarks"],
      "x.bookmark-remove": ["x.bookmarks"],
      "x.chat-read": ["x.dms"],
      "x.chat-archive": ["x.dms"],
      "x.article-draft": [],
      "x.post-reply": ["x.mentions", "x.timeline"],
      "x.post-quote": ["x.mentions", "x.timeline"],
      "x.post-edit": ["x.mentions", "x.timeline", "x.bookmarks"],
      "x.chat-unread": ["x.dms"],
      "x.chat-unarchive": ["x.dms"],
    })
    // Every rendered field, nested ones included, carries a title so a person can read the confirm form.
    const titled = (schema: unknown, path: string, out: string[]) => {
      if (typeof schema !== "object" || schema === null || Array.isArray(schema)) return
      const record = schema as Record<string, unknown>
      const properties = record["properties"]
      if (typeof properties === "object" && properties !== null && !Array.isArray(properties)) {
        for (const [name, property] of Object.entries(properties as Record<string, unknown>)) {
          const title = typeof property === "object" && property !== null ? (property as Record<string, unknown>)["title"] : undefined
          if (typeof title !== "string" || title.trim() === "") out.push(`${path}.${name}`)
          titled(property, `${path}.${name}`, out)
        }
      }
      for (const key of ["items", "additionalProperties", "if", "then", "else"]) titled(record[key], `${path}.${key}`, out)
      for (const key of ["allOf", "anyOf", "oneOf", "prefixItems"]) {
        const branches = record[key]
        if (Array.isArray(branches)) {
          branches.forEach((branch, index) => {
            titled(branch, `${path}.${key}[${index}]`, out)
          })
        }
      }
      for (const key of ["$defs", "definitions", "dependentSchemas", "patternProperties"]) {
        const entries = record[key]
        if (typeof entries === "object" && entries !== null && !Array.isArray(entries)) {
          for (const [id, branch] of Object.entries(entries as Record<string, unknown>)) titled(branch, `${path}.${key}.${id}`, out)
        }
      }
    }
    for (const action of manifest.actions) {
      const missing: string[] = []
      titled(action.input, `${action.id}.input`, missing)
      expect(missing).toEqual([])
      expect(action.input["additionalProperties"]).toBe(false)
    }
  })

  test("a commit declares the plan it commits and the X write tool it runs", () => {
    const pairs = { plan_post_create: "commit_post_create", plan_chat_send: "commit_chat_send", plan_bookmark_add: "commit_bookmark_add", plan_bookmark_remove: "commit_bookmark_remove", plan_chat_read: "commit_chat_read", plan_chat_archive: "commit_chat_archive", plan_article_draft: "commit_article_draft", plan_post_reply: "commit_post_reply", plan_post_quote: "commit_post_quote", plan_post_edit: "commit_post_edit", plan_chat_unread: "commit_chat_unread", plan_chat_unarchive: "commit_chat_unarchive" }
    for (const [plan, commit] of Object.entries(pairs)) {
      expect(manifest.methods[plan]).toMatchObject({ class: "read", accounts: "optional", plans: true })
      const item = manifest.methods[commit]!
      // A commit takes only its planId, so it names no account: the stored plan carries the alias.
      expect(item).toMatchObject({ accounts: "none", commits: plan })
      expect(item.effect).toBeUndefined()
      expect(item.class).not.toBe("read")
      expect(item.operations?.length).toBeGreaterThan(0)
      // A commit runs X's write tool and the identity read it needs, and nothing else.
      for (const tool of item.operations ?? []) {
        expect(manifest.methods[`mcp:${tool}`]?.class).toBeDefined()
        if (tool !== "get_users_me") expect(manifest.methods[`mcp:${tool}`]?.class).not.toBe("read")
      }
    }
    expect(manifest.events).toEqual({ changed: {} })
  })
})
