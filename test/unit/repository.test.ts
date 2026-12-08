// The repository style: the README's sections and links, the docs site and its jobs, and no legacy word in prose.
// scripts/repository-check in principles checks the same rules from outside; this test fails first in the repository.
import { describe, expect, test } from "vitest"
import { spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import { existsSync, readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { parse } from "yaml"

const root = fileURLToPath(new URL("../..", import.meta.url))

/** The repository style's README sections, in the order it gives them. */
const SECTIONS = ["What it does", "Contract", "Highlights", "30-second start", "Documentation", "Development", "Release", "Licence"]

/** The two app names the standard refuses, as code points so this file carries neither. */
const [APP, BRAND] = [
  [106, 101, 108, 108, 121],
  [116, 111, 113, 97, 110],
].map((points) => String.fromCharCode(...points))

/** The standard's legacy words, as scripts/repository-check matches them in prose. */
const LEGACY: ReadonlyArray<readonly [RegExp, string]> = [
  [/(?<!@)joe-broadhead\//, "an old repository path"],
  [/\bopencode-mem(?:ory)?\b/, "opencode-mem"],
  [/@joe-broadhead\//, "a package name outside code"],
  [new RegExp(`\\bhey[- ]?${APP}\\b`, "i"), "an old app name"],
  [new RegExp(`\\b${APP[0]?.toUpperCase()}${APP.slice(1)}\\b`), "an app name, capitalised"],
  [new RegExp(`\\b${BRAND} artifacts\\b`, "i"), "an old brand phrase"],
  [/\bParley\b/, "Parley"],
  [/\bMneme\b/, "Mneme"],
  [/\b(?:split from|formerly|moved from|renamed from)\b/i, "history"],
]

interface Job {
  readonly "runs-on"?: unknown
  readonly needs?: unknown
  readonly if?: unknown
  readonly uses?: unknown
  readonly with?: Readonly<Record<string, unknown>>
  readonly permissions?: Readonly<Record<string, unknown>>
  readonly steps?: ReadonlyArray<{ readonly run?: string; readonly uses?: string }>
}

interface Workflow {
  readonly on?: unknown
  readonly concurrency?: unknown
  readonly permissions?: Readonly<Record<string, unknown>>
  readonly jobs?: Readonly<Record<string, Job>>
}

/** The commit of we-the-rebel-alliance/.github that was reviewed, which every `uses:` of it pins. */
const REUSABLE = "9845d9676dc7424f09171cec82ebefa97e77b88a"

interface PackageFile {
  readonly version: string
  readonly devDependencies?: Readonly<Record<string, string>>
}

interface LockFile {
  readonly packages?: Readonly<Record<string, { readonly version?: string; readonly resolved?: string }>>
}

/** The contract's five lines, in the standard's order. */
const CONTRACT = ["For", "Not for", "Publishes", "Consumes", "Run by"]

const read = (path: string): string => readFileSync(join(root, path), "utf8")

/** The version and the plugin-contract tag and commit the package and its lock pin today. */
function pinned(): { readonly version: string; readonly contractVersion: string; readonly contractCommit: string } {
  const pkg = JSON.parse(read("package.json")) as PackageFile
  const lock = JSON.parse(read("package-lock.json")) as LockFile
  const pin = pkg.devDependencies?.["@we-the-rebel-alliance/plugin-contract"] ?? ""
  const resolved = lock.packages?.["node_modules/@we-the-rebel-alliance/plugin-contract"]?.resolved ?? ""
  return { version: pkg.version, contractVersion: pin.split("#")[1] ?? "", contractCommit: resolved.split("#")[1] ?? "" }
}

/** A Markdown file's contract bullets: each label with its full text, or an empty string when it is missing. */
function contractLines(text: string): Map<string, string> {
  const section = /^##\s+Contract\s*$([\s\S]*?)(?=^##\s|(?![\s\S]))/m.exec(text)?.[1] ?? ""
  const rows = section.split("\n")
  return new Map(
    CONTRACT.map((label) => {
      const start = rows.findIndex((line) => /^\s*[-*]\s+\*\*/.test(line) && line.includes(`**${label}:**`))
      if (start === -1) return [label, ""]
      const first = (rows[start] ?? "").replace(/^\s*[-*]\s+\*\*[^*]+:\*\*/, "").trim()
      const rest: string[] = []
      for (const line of rows.slice(start + 1)) {
        if (line.trim() === "" || /^\s*(?:[-*]\s+\*\*|##\s)/.test(line)) break
        rest.push(line.trim())
      }
      return [label, [first, ...rest].join(" ").trim()]
    }),
  )
}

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

/** Every workflow file in the repository, by path. */
function workflowPaths(): string[] {
  return readdirSync(join(root, ".github/workflows"))
    .filter((name) => name.endsWith(".yml") || name.endsWith(".yaml"))
    .map((name) => `.github/workflows/${name}`)
}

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

  test("the README's What it does and Highlights stay inside the style's bullet counts", () => {
    // Three to six bullets say what a person can do; at most eight set it apart. A ninth is bloat, so a new one merges
    // with the bullet it belongs beside.
    const text = read("README.md")
    const counts = ["What it does", "Highlights"].map((section) => {
      const body = new RegExp(`^##\\s+${section}\\s*$([\\s\\S]*?)(?=^##\\s|(?![\\s\\S]))`, "m").exec(text)?.[1] ?? ""
      return [section, [...body.matchAll(/^- \*\*/gm)].length] as const
    })
    expect(counts).toEqual([
      ["What it does", 6],
      ["Highlights", 8],
    ])
    for (const [section, count] of counts) expect(`${section}: ${count <= 8 && count >= 3}`).toBe(`${section}: true`)
  })

  test("the README has the contract's five lines, straight after What it does", () => {
    const text = read("README.md")
    const heads = [...text.matchAll(/^##\s+(.+)$/gm)].map((match) => (match[1] ?? "").trim())
    expect(heads.indexOf("Contract")).toBe(heads.indexOf("What it does") + 1)
    const lines = contractLines(text)
    for (const label of CONTRACT) expect(`${label}: ${lines.get(label) ?? ""}`).not.toBe(`${label}: `)

    const { version, contractVersion, contractCommit } = pinned()
    expect(contractVersion).not.toBe("")
    expect(contractCommit).toMatch(/^[0-9a-f]{40}$/)
    expect(lines.get("Publishes")).toContain(`v${version}`)
    expect(lines.get("Publishes")).toContain(`we-the-rebel-alliance-x-plugin-${version}.tgz`)
    expect(lines.get("Publishes")).toContain("conformance.json")
    expect(lines.get("Publishes")).toContain("SHA256SUMS")
    expect(lines.get("Consumes")).toContain(contractVersion)
    expect(lines.get("Consumes")).toContain(contractCommit)
    expect(lines.get("Consumes")).toContain("https://api.x.com/mcp")
    expect(lines.get("Run by")).toContain("app profile")
    expect(lines.get("Run by")).toContain("OpenCode")
  })

  test("the docs site carries the full contract under Reference", () => {
    const page = read("docs/reference/contract.md")
    const { version, contractVersion, contractCommit } = pinned()
    expect(page).toContain(`v${version}`)
    expect(page).toContain(`we-the-rebel-alliance-x-plugin-${version}.tgz`)
    expect(page).toContain(contractVersion)
    expect(page).toContain(contractCommit)
    expect(page).toContain("https://api.x.com/mcp")
    for (const label of CONTRACT) {
      const section = new RegExp(`^##\\s+${label}\\s*$([\\s\\S]*?)(?=^##\\s|(?![\\s\\S]))`, "m").exec(page)
      expect(`${label}: ${(section?.[1] ?? "").trim().length > 0}`).toBe(`${label}: true`)
    }

    const site = parse(read("mkdocs.yml"), { logLevel: "error" }) as { nav?: unknown }
    const reference = (site.nav as ReadonlyArray<Record<string, unknown>> | undefined)?.find((entry) =>
      Object.hasOwn(entry, "Reference"),
    )?.Reference
    expect(navPages(reference)).toContain("reference/contract.md")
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

  test("ci.yml calls the reusable plugin CI on the public runner, and the required ci job needs it", () => {
    const file = workflow(".github/workflows/ci.yml")
    const on = file.on as { pull_request?: unknown; push?: { branches?: string[] }; merge_group?: unknown }
    expect(Object.hasOwn(on, "pull_request")).toBe(true)
    expect(on.push?.branches).toEqual(["master"])
    expect(Object.hasOwn(on, "merge_group")).toBe(true)
    expect(file.concurrency).toEqual({
      group: "ci-${{ github.workflow }}-${{ github.ref }}",
      "cancel-in-progress": "${{ github.ref != 'refs/heads/master' }}",
    })
    expect(file.permissions).toEqual({ contents: "read" })

    const jobs = file.jobs ?? {}
    expect(jobs.plugin?.uses).toBe(
      `we-the-rebel-alliance/.github/.github/workflows/reusable-plugin-ci.yml@${REUSABLE}`,
    )
    expect(jobs.plugin?.with).toEqual({ runner: "boxd-public", install: true })

    const docs = jobs.docs
    expect(docs?.["runs-on"]).toBe("boxd-public")
    expect(docs?.steps?.some((step) => step.run?.includes("mkdocs build --strict"))).toBe(true)
    expect(docs?.steps?.some((step) => step.run?.includes("fonts/openmono"))).toBe(true)

    const brand = jobs.brand
    expect(brand?.["runs-on"]).toBe("boxd-public")
    expect(brand?.steps?.some((step) => step.run?.includes("check-brand"))).toBe(true)
    expect(brand?.steps?.some((step) => step.run?.includes("--self-test"))).toBe(true)

    const ci = jobs.ci
    expect(ci?.if).toBe("always()")
    expect(ci?.["runs-on"]).toBe("boxd-public")
    expect(ci?.needs).toEqual(["plugin", "docs", "brand"])
  })

  test("every call of an organisation reusable workflow pins the reviewed commit", () => {
    const used: string[] = []
    for (const path of workflowPaths()) {
      for (const job of Object.values(workflow(path).jobs ?? {})) {
        if (typeof job.uses !== "string" || !job.uses.startsWith("we-the-rebel-alliance/.github/")) continue
        used.push(`${path}: ${job.uses}`)
        expect(`${path}: ${job.uses.endsWith(`@${REUSABLE}`)}`).toBe(`${path}: true`)
      }
    }
    expect(used.length).toBe(2)
  })

  test("the docs workflow builds and publishes to GitHub Pages on a push to master", () => {
    const file = workflow(".github/workflows/docs.yml")
    const on = file.on as { push?: { branches?: string[] }; workflow_dispatch?: unknown }
    expect(on.push?.branches).toEqual(["master"])
    expect(Object.hasOwn(on, "workflow_dispatch")).toBe(true)
    expect(file.permissions).toEqual({ contents: "read" })

    const build = file.jobs?.build
    expect(build?.["runs-on"]).toBe("boxd-public")
    expect(build?.permissions).toEqual({ contents: "read", pages: "write" })
    expect(build?.steps?.some((step) => step.uses?.startsWith("actions/upload-pages-artifact@"))).toBe(true)
    expect(build?.steps?.some((step) => step.run?.includes("fonts/openmono"))).toBe(true)

    const deploy = file.jobs?.deploy
    expect(deploy?.if).toBe("github.event_name == 'push' && github.ref == 'refs/heads/master'")
    expect(deploy?.["runs-on"]).toBe("boxd-public")
    expect(deploy?.permissions).toEqual({ pages: "write", "id-token": "write" })
    expect(deploy?.steps?.some((step) => step.uses?.startsWith("actions/deploy-pages@"))).toBe(true)
  })

  test("the Release workflow calls the reusable plugin release and verifies the published sums", () => {
    const file = workflow(".github/workflows/release.yml")
    const on = file.on as { push?: { tags?: string[] } }
    expect(on.push?.tags).toEqual(["v*"])
    expect(file.permissions).toEqual({ contents: "read" })
    const release = file.jobs?.release
    expect(release?.uses).toBe(
      `we-the-rebel-alliance/.github/.github/workflows/reusable-plugin-release.yml@${REUSABLE}`,
    )
    expect(release?.with).toEqual({ runner: "boxd-public" })
    expect(release?.permissions).toEqual({ contents: "write" })
    expect(release?.steps).toBeUndefined()

    const verify = file.jobs?.verify
    expect(verify?.needs).toEqual(["release"])
    expect(verify?.permissions).toEqual({ contents: "read" })
    expect(verify?.steps?.some((step) => step.run?.includes("sha256sum -c SHA256SUMS"))).toBe(true)
  })

  test("the org defaults live once, in we-the-rebel-alliance/.github", () => {
    const removed = [
      ".github/ISSUE_TEMPLATE/bug.yml",
      ".github/ISSUE_TEMPLATE/feature.yml",
      ".github/PULL_REQUEST_TEMPLATE.md",
      "SECURITY.md",
    ]
    for (const path of removed) expect(`${path}: ${existsSync(join(root, path))}`).toBe(`${path}: false`)
  })

  test("the docs site sets code in OpenMono and text in Inter, both self-hosted and pinned", () => {
    const site = parse(read("mkdocs.yml"), { logLevel: "error" }) as { theme?: { font?: unknown } }
    expect(site.theme?.font).toBe(false)
    const css = read("docs/stylesheets/extra.css")
    expect(css).toContain('--md-code-font: "OpenMono"')
    expect(css).toContain('--md-text-font: "Inter"')
    expect(css).toContain('font-feature-settings: "kern", "calt"')

    const faces: ReadonlyArray<readonly [string, string, string]> = [
      ["openmono", "OpenMono-Regular.woff2", "anomalyco/openmono"],
      ["openmono", "OpenMono-Italic.woff2", "anomalyco/openmono"],
      ["openmono", "OpenMono-SemiBold.woff2", "anomalyco/openmono"],
      ["openmono", "OpenMono-Bold.woff2", "anomalyco/openmono"],
      ["inter", "InterVariable.woff2", "rsms/inter"],
      ["inter", "InterVariable-Italic.woff2", "rsms/inter"],
    ]
    for (const [directory, face, source] of faces) {
      const base = `docs/fonts/${directory}`
      expect(existsSync(join(root, base, face))).toBe(true)
      expect(existsSync(join(root, base, "OFL.txt"))).toBe(true)
      const attribution = read(`${base}/ATTRIBUTION.md`)
      expect(attribution).toContain(source)
      const digest = createHash("sha256").update(readFileSync(join(root, base, face))).digest("hex")
      const sums = read(`${base}/SHA256SUMS`)
      expect(sums).toContain(`${digest}  ${face}`)
      expect(attribution).toContain(digest)
      expect(css).toContain(`url("../fonts/${directory}/${face}")`)
    }
  })

  test("the kit's forbidden allow file holds no exception for an app name", () => {
    const path = ".plugin-kit/forbidden-allow"
    if (!existsSync(join(root, path))) return
    const allowances = read(path)
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line !== "" && !line.startsWith("#"))
    expect(allowances).toEqual([])
  })

  test("the brand guard proves a planted name fails and a clean file passes", () => {
    const result = spawnSync(process.execPath, ["scripts/check-brand.mjs", "--self-test"], {
      cwd: root,
      encoding: "utf8",
    })
    expect(result.status).toBe(0)
    expect(`${result.stdout}${result.stderr}`).toContain("brand guard self-test: pass")
  }, 120_000)

  test("no metadata file or docs page uses a legacy word", () => {
    const pages = readdirSync(join(root, "docs"), { recursive: true, encoding: "utf8" })
      .filter((path) => path.endsWith(".md"))
      .map((path) => `docs/${path}`)
    const files = ["README.md", "mkdocs.yml", "AGENTS.md", "CONTRIBUTING.md", "package.json", ...pages]
    for (const file of files) {
      const text = prose(read(file))
      for (const [pattern, what] of LEGACY) expect(pattern.test(text) ? `${file} still uses ${what}` : null).toBeNull()
    }
  })
})
