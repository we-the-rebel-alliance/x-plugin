// The repository style: the README's sections and links, the docs site and its jobs, and no legacy word in prose.
// scripts/repository-check in principles checks the same rules from outside; this test fails first in the repository.
import { describe, expect, test } from "bun:test"
import { existsSync, readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { parse } from "yaml"

const root = fileURLToPath(new URL("../..", import.meta.url))

/** The repository style's README sections, in the order it gives them. */
const SECTIONS = ["What it does", "Highlights", "30-second start", "Documentation", "Development", "Release", "Licence"]

/** The standard's legacy words, as scripts/repository-check matches them in prose. */
const LEGACY: ReadonlyArray<readonly [RegExp, string]> = [
  [/(?<!@)joe-broadhead\//, "an old repository path"],
  [/\bopencode-mem(?:ory)?\b/, "opencode-mem"],
  [/@joe-broadhead\//, "a package name outside code"],
  [/\bhey[- ]?jelly\b/i, "HeyJelly"],
  [/\bJelly\b/, "Jelly, capitalised"],
  [/\bParley\b/, "Parley"],
  [/\bMneme\b/, "Mneme"],
  [/\btoqan artifacts\b/i, "toqan artifacts"],
  [/\b(?:split from|formerly|moved from|renamed from)\b/i, "history"],
]

interface Job {
  readonly "runs-on"?: unknown
  readonly needs?: unknown
  readonly if?: unknown
  readonly steps?: ReadonlyArray<{ readonly run?: unknown; readonly uses?: unknown }>
}

interface Workflow {
  readonly jobs?: Readonly<Record<string, Job>>
}

const read = (path: string): string => readFileSync(join(root, path), "utf8")

/** A Markdown file's prose: its fenced code blocks, HTML comments and inline code removed. */
function prose(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/`[^`\n]*`/g, "")
}

/** Every page a nav names, in order, flattening each section's list. */
function navPages(entries: unknown, into: string[] = []): string[] {
  if (typeof entries === "string") {
    into.push(entries)
    return into
  }
  if (Array.isArray(entries)) {
    for (const entry of entries) navPages(entry, into)
    return into
  }
  if (entries !== null && typeof entries === "object") for (const value of Object.values(entries)) navPages(value, into)
  return into
}

const workflow = (path: string): Workflow => parse(read(path), { logLevel: "error" }) as Workflow

describe("the repository style", () => {
  test("the README has the style's sections, in its order", () => {
    const text = prose(read("README.md"))
    const title = /^#\s+(.+)$/m.exec(text)?.[1]?.trim()
    expect(title).toBe("X")
    const heads = [...text.matchAll(/^##\s+(.+)$/gm)].map((match) => (match[1] ?? "").trim())
    const at = SECTIONS.map((section) => heads.findIndex((head) => head.toLowerCase().startsWith(section.toLowerCase())))
    at.forEach((position, index) => {
      expect(position).not.toBe(-1)
      if (index > 0) expect(position).toBeGreaterThan(at[index - 1] ?? -1)
    })
  })

  test("every local link in the README resolves", () => {
    for (const match of read("README.md").matchAll(/\]\(([^)\s]+)\)/g)) {
      const link = match[1] ?? ""
      if (/^(?:https?:|mailto:|#)/.test(link)) continue
      const path = link.split("#")[0] ?? ""
      expect(`${link}: ${existsSync(join(root, path))}`).toBe(`${link}: true`)
    }
  })

  test("the docs site is Material, and every page its nav names exists", () => {
    const text = read("mkdocs.yml")
    const site = parse(text, { logLevel: "error" }) as { theme?: { name?: unknown }; nav?: unknown }
    expect(site.theme?.name).toBe("material")
    for (const section of ["Getting started", "Guides", "Reference", "Development"])
      expect(text).toMatch(new RegExp(`^  - ${section}:`, "m"))
    const pages = navPages(site.nav).filter((page) => page.endsWith(".md"))
    expect(pages.length).toBeGreaterThanOrEqual(4)
    for (const page of pages) expect(`${page}: ${existsSync(join(root, "docs", page))}`).toBe(`${page}: true`)
    expect(existsSync(join(root, "docs/index.md"))).toBe(true)
    const requirements = read("docs/requirements.txt")
      .split("\n")
      .filter((line) => line.trim() !== "" && !line.startsWith("#"))
    expect(requirements.length).toBeGreaterThan(0)
    for (const line of requirements) expect(line).toContain("==")
  })

  test("the required ci job waits for a docs job that builds the site on the public runner", () => {
    const jobs = workflow(".github/workflows/ci.yml").jobs ?? {}
    const docs = jobs.docs
    expect(docs).toBeDefined()
    expect(docs?.["runs-on"]).toBe("boxd-public")
    expect(
      (docs?.steps ?? []).some((step) => typeof step.run === "string" && step.run.includes("mkdocs build --strict")),
    ).toBe(true)
    const needs = jobs.ci?.needs
    expect(Array.isArray(needs) && needs.includes("docs")).toBe(true)
  })

  test("the docs workflow deploys to Pages only from a push to master", () => {
    const jobs = workflow(".github/workflows/docs.yml").jobs ?? {}
    for (const [name, job] of Object.entries(jobs)) expect(`${name}: ${job["runs-on"]}`).toBe(`${name}: boxd-public`)
    const deploying = Object.entries(jobs).filter(([, job]) =>
      (job.steps ?? []).some((step) => typeof step.uses === "string" && step.uses.startsWith("actions/deploy-pages@")),
    )
    expect(deploying.length).toBe(1)
    expect(deploying[0]?.[1].if).toBe("github.event_name == 'push' && github.ref == 'refs/heads/master'")
  })

  test("no metadata file or docs page uses a legacy word", () => {
    const pages = readdirSync(join(root, "docs"), { recursive: true, encoding: "utf8" })
      .filter((path) => path.endsWith(".md"))
      .map((path) => `docs/${path}`)
    const files = ["README.md", "mkdocs.yml", "AGENTS.md", "CONTRIBUTING.md", "SECURITY.md", "package.json", ...pages]
    for (const file of files) {
      const text = prose(read(file))
      for (const [pattern, what] of LEGACY) expect(pattern.test(text) ? `${file} still uses ${what}` : null).toBeNull()
    }
  })
})
