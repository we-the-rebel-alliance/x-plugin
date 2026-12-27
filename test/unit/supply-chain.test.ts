// GHSA-ghv9-86vm-4v8m: a cross-spawn before 7.1.0 lets a batch file on Windows inject a command. @opencode/util pins
// cross-spawn 7.0.6 exactly, so no dependency bump reaches it; package.json's `overrides` entry moves every copy. This
// reads the lockfile npm installs from, so a resolution that falls back below the floor fails here.
import { describe, expect, test } from "vitest"
import { existsSync, readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"

const root = fileURLToPath(new URL("../..", import.meta.url))
const read = (path: string): unknown => JSON.parse(readFileSync(join(root, path), "utf8"))

/** The first cross-spawn release past the advisory. */
const FLOOR = "7.1.0"

interface LockFile {
  readonly packages?: Readonly<Record<string, { readonly version?: string }>>
}

interface PackageFile {
  readonly overrides?: Readonly<Record<string, string>>
  readonly devDependencies?: Readonly<Record<string, string>>
}

/** A version's major, minor and patch, so that 7.10.0 sorts above 7.9.0. */
function numbered(version: string): readonly [number, number, number] {
  const [major = 0, minor = 0, patch = 0] = version.split("-")[0]?.split(".").map(Number) ?? []
  return [major, minor, patch]
}

/** Whether `candidate` sorts below `floor`. */
function below(candidate: string, floor: string): boolean {
  const left = numbered(candidate)
  const right = numbered(floor)
  for (const at of [0, 1, 2] as const) {
    if (left[at] !== right[at]) return left[at] < right[at]
  }
  return false
}

describe("the supply chain", () => {
  test("resolves no cross-spawn below 7.1.0, the first release past GHSA-ghv9-86vm-4v8m", () => {
    const lock = read("package-lock.json") as LockFile
    const found = Object.entries(lock.packages ?? {})
      .filter(([path]) => /(^|\/)node_modules\/cross-spawn$/.test(path))
      .map(([path, entry]) => ({ path, version: entry.version ?? "" }))
    expect(found.length).toBeGreaterThan(0)
    expect(found.filter((entry) => below(entry.version, FLOOR)).map((entry) => `${entry.path} resolves ${entry.version}`)).toEqual([])
  })

  test("holds cross-spawn at 7.1.2 with an override, because @opencode/util pins 7.0.6 exactly", () => {
    const pkg = read("package.json") as PackageFile
    expect(pkg.overrides?.["cross-spawn"]).toBe("7.1.2")
  })
})

describe("the contract dependency", () => {
  test("resolves over https, so a runner with no SSH key installs it", () => {
    const pkg = read("package.json") as PackageFile
    expect(pkg.devDependencies?.["@we-the-rebel-alliance/plugin-contract"]).toBe(
      "git+https://github.com/we-the-rebel-alliance/plugin-contract.git#v0.0.0-beta.3",
    )
    const lock = read("package-lock.json") as LockFile & { packages?: Readonly<Record<string, { resolved?: string }>> }
    const resolved = lock.packages?.["node_modules/@we-the-rebel-alliance/plugin-contract"]?.resolved ?? ""
    expect(resolved).toMatch(/^git\+https:\/\/github\.com\/we-the-rebel-alliance\/plugin-contract\.git#[0-9a-f]{40}$/)
  })

  test("no workflow or .npmrc rewrites the Git URL", () => {
    const workflows = readdirSync(join(root, ".github/workflows"))
      .filter((name) => name.endsWith(".yml") || name.endsWith(".yaml"))
      .map((name) => `.github/workflows/${name}`)
    expect(workflows.length).toBeGreaterThan(0)
    for (const path of workflows) expect(`${path}: ${readFileSync(join(root, path), "utf8").includes("insteadOf")}`).toBe(`${path}: false`)
    expect(existsSync(join(root, ".npmrc"))).toBe(false)
  })
})
