// The package and its manifest: the shape the standard names, and the methods inventory's classes.
import { describe, expect, test } from "vitest"
import { spawnSync } from "node:child_process"
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { resolveSourceCategory } from "@we-the-rebel-alliance/plugin-contract/manifest"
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
    expect(pkg.version).toBe("0.0.9")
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
      "git+https://github.com/we-the-rebel-alliance/plugin-contract.git#v0.0.0-beta",
    )
    expect(pkg.devDependencies["@opencode/plugin"]).toBe("2.6.4")
    expect(pkg.devDependencies["@opencode/sdk"]).toBe("2.6.4")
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
  test("is the standard's identity and host range", () => {
    expect(manifest.version).toBe(1)
    expect(manifest.plugin.name).toBe("x")
    expect(manifest.plugin.vendor).toEqual({ id: "x", name: "X", domain: "x.com" })
    expect(manifest.plugin.host).toEqual({ opencode: ">=2.5.1 <2.7.0", tested: ["2.6.4", "2.5.1"] })
    expect(manifest.plugin.icons.length).toBeGreaterThan(0)
    expect(manifest.plugin.summary.length).toBeLessThanOrEqual(400)
    expect(manifest.plugin.summary.split("\n")).toHaveLength(1)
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

  test("every callable is classified: 21 own methods and 101 pass-through tools", () => {
    const counts: Record<string, number> = {}
    for (const item of Object.values(manifest.methods)) counts[item.class] = (counts[item.class] ?? 0) + 1
    expect(Object.keys(manifest.methods)).toHaveLength(122)
    expect(counts).toEqual({ read: 70, write: 25, send: 13, delete: 6, export: 1, admin: 7 })
    for (const own of ["status", "accounts_list", "probe", "events_list", "dms_inbox", "plan_revoke"]) expect(manifest.methods[own]?.class).toBe("read")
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
    }
  })

  test("the inventory's harder classes are not flattened", () => {
    expect(manifest.methods["mcp:delete_users_bookmark"]?.class).toBe("delete")
    expect(manifest.methods["mcp:remove_lists_member_by_user_id"]?.class).toBe("delete")
    expect(manifest.methods["mcp:chat_media_download"]?.class).toBe("export")
    expect(manifest.methods["mcp:get_chat_message_request"]?.class).toBe("write")
    expect(manifest.methods["mcp:create_posts"]?.class).toBe("send")
    expect(manifest.methods["mcp:users_id_block"]?.class).toBe("admin")
    for (const name of ["mcp:get_chat_conversation", "mcp:get_chat_conversation_events", "mcp:get_chat_conversations", "mcp:get_chat_message_requests", "mcp:get_users_public_key", "mcp:get_users_public_keys"]) {
      expect(manifest.methods[name]).toMatchObject({ class: "read", effect: "ask" })
    }
  })

  test("three events feeds and one inbox snapshot on one billed service", () => {
    const feeds = manifest.sources.filter((source) => source.kind === "events")
    expect(manifest.sources.map((source) => source.id)).toEqual(["x.mentions", "x.bookmarks", "x.timeline", "x.dms"])
    expect(feeds.map((source) => (source.kind === "events" ? source.reads : ""))).toEqual(["message", "bookmark", "message"])
    expect(manifest.sources.map((source) => source.private)).toEqual([false, true, false, true])
    for (const source of feeds) {
      expect(source.method).toBe("events_list")
      expect(source.service).toEqual({ id: "x.feeds", label: "X" })
      expect(source.input).toEqual({ source: (source.input as { source: string }).source })
      expect(FEEDS).toContain((source.input as { source: string }).source as (typeof FEEDS)[number])
      expect(source.cost.class).toBe("billed")
      expect(source.cost.units).toEqual([
        { per: "post", usd: 0.005 },
        { per: "author", usd: 0.01 },
        { per: "user", usd: 0.01 },
      ])
      expect(source.maxBytes).toBe(900_000)
      expect(source.urlHosts).toEqual(["x.com"])
      expect(source.operations).toEqual(["get_users_me", { mentions: "get_users_mentions", bookmarks: "get_users_bookmarks", timeline: "get_users_timeline" }[(source.input as { source: "mentions" | "bookmarks" | "timeline" }).source]])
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
      output: "inbox",
      method: "dms_inbox",
      input: { source: "dms" },
      service: { id: "x.feeds", label: "X" },
      operations: ["get_chat_conversations"],
      signals: ["bus"],
      private: true,
      cost: { class: "billed", units: [{ per: "conversation", usd: 0.01 }] },
      maxBytes: 65_536,
    })
    expect(manifest.methods["dms_inbox"]).toEqual({ class: "read", accounts: "optional", operations: ["get_chat_conversations"] })
    // No source declares a category: the contract derives one from its id, so `x.dms` settles on `chat` it is a
    // direct-message inbox, and the three feeds declare one in prose rather than a word the contract guesses from.
    expect(manifest.sources.every((source) => source.category === undefined)).toBe(true)
    if (dms !== undefined) expect(resolveSourceCategory(dms)).toEqual({ ok: true, category: "chat", via: "id" })
  })

  test("the seven actions preview one method and commit another, and reach the sources they change", () => {
    expect(manifest.actions.map((action) => action.id)).toEqual([
      "x.revoke",
      "x.post-create",
      "x.chat-send",
      "x.bookmark-add",
      "x.bookmark-remove",
      "x.chat-read",
      "x.chat-archive",
      "x.article-draft",
    ])
    expect(manifest.actions.map((action) => [action.id, action.effect, action.reversible ?? false, action.preview, action.commit])).toEqual([
      ["x.revoke", "local", true, "plan_revoke", "revoke"],
      ["x.post-create", "notify", false, "plan_post_create", "commit_post_create"],
      ["x.chat-send", "notify", false, "plan_chat_send", "commit_chat_send"],
      ["x.bookmark-add", "local", true, "plan_bookmark_add", "commit_bookmark_add"],
      ["x.bookmark-remove", "local", true, "plan_bookmark_remove", "commit_bookmark_remove"],
      ["x.chat-read", "local", true, "plan_chat_read", "commit_chat_read"],
      ["x.chat-archive", "local", true, "plan_chat_archive", "commit_chat_archive"],
      ["x.article-draft", "local", false, "plan_article_draft", "commit_article_draft"],
    ])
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
    })
    // The action's own input is the plan's input, and every property is titled, so a person can read the confirm.
    for (const action of manifest.actions) {
      const properties = (action.input.properties ?? {}) as Record<string, Record<string, unknown>>
      for (const [name, property] of Object.entries(properties)) expect(`${action.id}.${name}: ${typeof property["title"] === "string" && (property["title"] as string).length > 0}`).toBe(`${action.id}.${name}: true`)
      expect(action.input["additionalProperties"]).toBe(false)
    }
  })

  test("a commit declares the plan it commits and the X write tool it runs", () => {
    const pairs = { plan_post_create: "commit_post_create", plan_chat_send: "commit_chat_send", plan_bookmark_add: "commit_bookmark_add", plan_bookmark_remove: "commit_bookmark_remove", plan_chat_read: "commit_chat_read", plan_chat_archive: "commit_chat_archive", plan_article_draft: "commit_article_draft" }
    for (const [plan, commit] of Object.entries(pairs)) {
      expect(manifest.methods[plan]).toMatchObject({ class: "read", accounts: "optional", plans: true })
      const item = manifest.methods[commit]!
      // A commit takes only its planId, so it names no account: the stored plan carries the alias.
      expect(item).toMatchObject({ accounts: "none", commits: plan })
      expect(item.class).not.toBe("read")
      expect(item.effect).toBeUndefined()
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
