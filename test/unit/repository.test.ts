// The repository style: the README's sections and links, the docs site and its jobs, and no legacy word in prose.
// scripts/repository-check in principles checks the same rules from outside; this test fails first in the repository.
import { describe, expect, test } from "bun:test"
import { execFileSync } from "node:child_process"
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { parse } from "yaml"

const root = fileURLToPath(new URL("../..", import.meta.url))

/** The repository style's README sections, in the order it gives them. */
const SECTIONS = ["What it does", "Contract", "Highlights", "30-second start", "Documentation", "Development", "Release", "Licence"]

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

/** The `run` scripts of a workflow's steps, in order across its jobs. */
function stepScripts(path: string): string[] {
  return Object.values(workflow(path).jobs ?? {}).flatMap((job) =>
    (job.steps ?? []).map((step) => (typeof step.run === "string" ? step.run : "")),
  )
}

/** Every trimmed curl line of every workflow, with the file it is in. */
function curlLines(): Array<{ readonly path: string; readonly line: string }> {
  return readdirSync(join(root, ".github/workflows"))
    .filter((name) => name.endsWith(".yml") || name.endsWith(".yaml"))
    .flatMap((name) => {
      const path = `.github/workflows/${name}`
      return stepScripts(path)
        .flatMap((script) => script.split("\n"))
        .map((line) => line.trim())
        .filter((line) => /\bcurl\b/.test(line))
        .map((line) => ({ path, line }))
    })
}

/** The first step script and trimmed line that match the pattern, with the script's place in the workflow. */
function findLine(path: string, pattern: RegExp): { readonly at: number; readonly line: string } | undefined {
  const scripts = stepScripts(path)
  for (const [at, script] of scripts.entries()) {
    for (const line of script.split("\n")) {
      if (pattern.test(line.trim())) return { at, line: line.trim() }
    }
  }
  return undefined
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
      Object.prototype.hasOwnProperty.call(entry, "Reference"),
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

  test("every actionlint download retries, so one failed request does not fail the check", () => {
    const flags = ["--retry 5", "--retry-delay 5", "--retry-all-errors", "--connect-timeout 20"]
    const downloads = curlLines().filter(({ line }) => /actionlint/.test(line))
    expect(downloads.length).toBeGreaterThan(0)
    const missing = downloads
      .filter(({ line }) => !flags.every((flag) => line.includes(flag)))
      .map(({ path, line }) => `${path}: ${line}`)
    expect(missing).toEqual([])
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

  test("the Release's SHA256SUMS names bare files, so sha256sum -c passes on a download", () => {
    const path = ".github/workflows/release.yml"
    const write = findLine(path, /sha256sum\b.*> .*SHA256SUMS\)?$/)
    const check = findLine(path, /sha256sum -c SHA256SUMS\)?$/)
    expect(`write: ${write?.line}`).toBe("write: (cd release && sha256sum ./*.tgz ./conformance.json > SHA256SUMS)")
    expect(`check: ${check?.line}`).toBe("check: (cd release && sha256sum -c SHA256SUMS)")
    expect(`order: ${(check?.at ?? -1) > (write?.at ?? -1)}`).toBe("order: true")

    const directory = mkdtempSync(join(tmpdir(), "release-sums-"))
    const download = mkdtempSync(join(tmpdir(), "release-download-"))
    const tarball = "we-the-rebel-alliance-x-plugin-0.0.0.tgz"
    try {
      mkdirSync(join(directory, "release"))
      writeFileSync(join(directory, "release", tarball), "the tarball")
      writeFileSync(join(directory, "release", "conformance.json"), "{}\n")
      execFileSync("bash", ["-c", `set -euo pipefail\n${write?.line}\n${check?.line}`], {
        cwd: directory,
        stdio: "pipe",
      })
      const sums = readFileSync(join(directory, "release", "SHA256SUMS"), "utf8").trim().split("\n")
      expect(sums.length).toBe(2)
      for (const line of sums) {
        const name = line.split(/\s+/).slice(1).join(" ")
        expect(name).toMatch(/^\.\/[^/]+$/)
      }
      for (const file of [tarball, "conformance.json", "SHA256SUMS"]) {
        copyFileSync(join(directory, "release", file), join(download, file))
      }
      execFileSync("sha256sum", ["-c", "SHA256SUMS"], { cwd: download, stdio: "pipe" })
    } finally {
      rmSync(directory, { recursive: true, force: true })
      rmSync(download, { recursive: true, force: true })
    }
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
