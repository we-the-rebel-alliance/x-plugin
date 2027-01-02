// Docs and install paths: every install example names the package's own release tag, every generated section has its
// markers, and the fixed-context budget holds.
import { describe, expect, test } from "vitest"
import { readFileSync, readdirSync, statSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { parse as parseYaml } from "yaml"
import { manifest } from "../../src/manifest.js"

const root = fileURLToPath(new URL("../..", import.meta.url))
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { version: string }
const read = (path: string) => readFileSync(join(root, path), "utf8")

/** A `## [<major>.<minor>.<patch>] - <date>` or `## <major>.<minor>.<patch> (<date>)` heading as one number. */
function releaseNumber(heading: string): number {
  const version = (heading.replace(/^##\s+\[?/, "").split(/[\]\s(]/)[0] ?? "").split("-")[0] ?? ""
  const [major = 0, minor = 0, patch = 0] = version.split(".").map(Number)
  return major * 1_000_000 + minor * 1_000 + patch
}

const DOC_FILES = ["README.md", "docs/capabilities.md", "docs/configuration.md", "docs/accounts.md", "docs/automations.md"]
const INSTALL_FILES = ["README.md", "CONTRIBUTING.md", "docs/configuration.md", "docs/accounts.md", "docs/getting-started/installation.md", "AGENTS.md"]

/** Every markdown file in the repository's docs and skills, and the root files that carry install lines. */
function markdown(directory: string, found: string[] = []): string[] {
  for (const entry of readdirSync(directory)) {
    const path = join(directory, entry)
    if (statSync(path).isDirectory()) markdown(path, found)
    else if (entry.endsWith(".md")) found.push(path)
  }
  return found
}

describe("install paths", () => {
  test("every install example names the package's release tag", () => {
    const tag = `#v${pkg.version}`
    for (const file of INSTALL_FILES) {
      const text = read(file)
      for (const match of text.matchAll(/github:we-the-rebel-alliance\/x-plugin(#[\w./-]+)?/g)) {
        expect(`${file}: ${match[0]}`).toBe(`${file}: github:we-the-rebel-alliance/x-plugin${tag}`)
      }
      for (const line of text.split("\n")) {
        if (!/opencode plugin add/.test(line)) continue
        expect(`${file}: ${line.trim()}`).toContain(`github:we-the-rebel-alliance/x-plugin${tag}`)
      }
      expect(text).not.toMatch(/x-plugin#master/)
    }
  })

  test("the files that name the contract pin carry the tag and the commit the package and lock hold", () => {
    const packageFile = JSON.parse(read("package.json")) as { devDependencies?: Record<string, string> }
    const pin = packageFile.devDependencies?.["@we-the-rebel-alliance/plugin-contract"] ?? ""
    const tag = pin.split("#")[1] ?? ""
    // A release tag may carry a prerelease suffix, such as v0.0.0-beta.3, beside a plain v1.2.3.
    expect(tag).toMatch(/^v\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/)
    const lock = JSON.parse(read("package-lock.json")) as {
      packages?: Record<string, { resolved?: string }>
    }
    const resolved = lock.packages?.["node_modules/@we-the-rebel-alliance/plugin-contract"]?.resolved ?? ""
    expect(resolved).toMatch(/^git\+https:\/\/github\.com\/we-the-rebel-alliance\/plugin-contract\.git#[0-9a-f]{40}$/)
    const commit = resolved.split("#")[1] ?? ""
    for (const file of ["README.md", "docs/reference/contract.md", "CONTRIBUTING.md"]) {
      expect(`${file}: ${read(file).includes(tag)}`).toBe(`${file}: true`)
    }
    for (const file of ["docs/reference/contract.md", "CONTRIBUTING.md"]) {
      expect(`${file}: ${read(file).includes(commit)}`).toBe(`${file}: true`)
    }
  })

  test("the build notes name npm run bundle and the committed bundle", () => {
    for (const file of ["README.md", "AGENTS.md", "CONTRIBUTING.md", "docs/development/architecture.md"]) {
      expect(`${file}: ${/npm run build\b/.test(read(file))}`).toBe(`${file}: false`)
    }
    for (const file of ["AGENTS.md", "CONTRIBUTING.md", "docs/development/architecture.md"]) {
      expect(`${file}: ${/npm run bundle/.test(read(file))}`).toBe(`${file}: true`)
    }
    expect(read("docs/development/architecture.md")).toContain("committed")
  })

  test("security, quickstart and skills describe plain OpenCode confirmation without claiming stock refusals", () => {
    for (const file of ["docs/reference/security.md", "docs/getting-started/quickstart.md", "skills/x/SKILL.md", "skills/x-write/SKILL.md"]) {
      const text = read(file)
      expect(`${file}: ${text.includes("Stock commits are unsupported")}`).toBe(`${file}: false`)
      expect(`${file}: ${text.includes("cannot complete a commit")}`).toBe(`${file}: false`)
      expect(`${file}: ${text.includes("before any paid read")}`).toBe(`${file}: false`)
      expect(`${file}: ${text.includes("src/handlers/route.ts")}`).toBe(`${file}: false`)
    }
    expect(read("skills/x-write/SKILL.md")).toContain("fresh confirmation question")
    expect(read("skills/x/SKILL.md")).toContain("fresh confirmation question")
    expect(read("docs/automations.md")).not.toContain("refused with `UNAVAILABLE` before spending")
  })

})

describe("CI workflow", () => {
  test("the plugin job pins the shared font checks with the Inter opt-in and no local docs job", () => {
    const workflow = parseYaml(read(".github/workflows/ci.yml")) as {
      readonly jobs?: Readonly<Record<string, {
        readonly uses?: string
        readonly with?: Readonly<Record<string, unknown>>
        readonly needs?: string | readonly string[]
        readonly steps?: readonly { readonly env?: Readonly<Record<string, string>> }[]
      }>>
    }
    const plugin = workflow.jobs?.plugin
    expect(plugin?.uses).toBe(
      "we-the-rebel-alliance/.github/.github/workflows/reusable-plugin-ci.yml@9d8a2e4d7fd27c8d0ea1fe37dcd48f3c7fc96b4d",
    )
    expect(plugin?.with).toEqual({
      runner: "boxd-public",
      install: true,
      "opencode-version": "2.6.7",
      "check_font_coverage": true,
    })
    expect(workflow.jobs?.docs).toBeUndefined()
    const ci = workflow.jobs?.ci
    expect(ci?.needs).toEqual(["plugin", "brand", "repo-check"])
    expect(ci?.steps?.[0]?.env).toEqual({
      PLUGIN: "${{ needs.plugin.result }}",
      BRAND: "${{ needs.brand.result }}",
      REPO_CHECK: "${{ needs.repo-check.result }}",
    })
  })
})

describe("generated sections", () => {
  test("every shipped doc file carries the markers the kit writes", () => {
    const sections: Record<string, string[]> = {
      "README.md": ["capabilities", "errors"],
      "docs/capabilities.md": ["capabilities"],
      "docs/configuration.md": ["configuration"],
      "docs/accounts.md": ["accounts"],
      "docs/automations.md": ["automations"],
    }
    for (const file of DOC_FILES) {
      const text = read(file)
      for (const section of sections[file]!) {
        expect(`${file}: ${text.includes(`<!-- generated:${section} -->`) && text.includes(`<!-- /generated:${section} -->`)}`).toBe(`${file}: true`)
      }
    }
  })

  test("the changelog carries the current release first and the historical releases newest first below it", () => {
    const changelog = read("CHANGELOG.md")
    const sections = changelog.match(/^## .+$/gm) ?? []
    expect(sections[0]).toBe(`## [${pkg.version}] - 2026-12-30`)
    expect(sections.at(-1)).toBe("## 0.0.0 (2026-12-06)")
    const stable = sections.filter((heading) => !heading.includes("-beta"))
    for (let index = 1; index < stable.length; index += 1) {
      expect(releaseNumber(stable[index - 1]!)).toBeGreaterThan(releaseNumber(stable[index]!))
    }
    expect(changelog).not.toContain("### Removed since")
    expect(changelog).not.toContain("v0.0.9")
  })
})

describe("fixed context", () => {
  test("the namespace line is at most 400 characters and one line", () => {
    expect(manifest.plugin.summary.length).toBeLessThanOrEqual(400)
    expect(manifest.plugin.summary).not.toMatch(/[\r\n]/)
  })

  test("each skill is in the plugin's namespace with a description of at most 300 characters", () => {
    const skills = markdown(join(root, "skills"))
    expect(skills.length).toBeGreaterThan(0)
    for (const file of skills) {
      const text = readFileSync(file, "utf8")
      const front = /^---\n([\s\S]*?)\n---/.exec(text)?.[1] ?? ""
      const name = /^name:\s*(.+)$/m.exec(front)?.[1]?.trim()
      const description = /^description:\s*"?([^"\n]+)"?\s*$/m.exec(front)?.[1]?.trim() ?? ""
      expect(`${file}: ${name === "x" || name?.startsWith("x-")}`).toBe(`${file}: true`)
      expect(`${file}: ${description.length <= 300}`).toBe(`${file}: true`)
    }
  })
})
