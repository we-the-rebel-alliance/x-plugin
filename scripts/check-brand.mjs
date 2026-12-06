// The brand guard: no repository text names a product brand (principle 4.5). The words it refuses are built from
// their code points, so this file carries none of them and the contract's forbidden scan has nothing to allow.
//
// It reads every text file a person could ship, apart from the lockfile and the generated bundle, `dist/`. The
// bundle is the contract's own code; its default sign-in page carries a brand the contract names, and this repository
// does not edit generated third-party code by hand.
import { readdirSync, readFileSync, statSync } from "node:fs"
import { join, relative } from "node:path"
import { fileURLToPath } from "node:url"

const root = fileURLToPath(new URL("..", import.meta.url))

/** The product names the house style refuses, as code points rather than words. */
const BRANDS = [
  [106, 101, 108, 108, 121],
  [116, 111, 113, 97, 110],
  [114, 117, 110, 101],
].map((points) => String.fromCharCode(...points))

const PATTERN = new RegExp(`\\b(?:${BRANDS.join("|")})[-\\w.+]*`, "i")

const SKIP_DIRECTORIES = new Set([".git", ".cache", "node_modules", "dist", "release", "site", ".venv", "coverage"])
const SKIP_FILES = new Set(["package-lock.json"])
const TEXT = /\.(?:md|ts|tsx|js|jsx|mjs|cjs|json|ya?ml|css|html|txt|sh|toml)$/

/** Every text file under a directory, with the directories that hold generated or installed files left out. */
function walk(directory, found = []) {
  for (const entry of readdirSync(directory)) {
    const path = join(directory, entry)
    if (entry.startsWith(".git") && entry !== ".github") continue
    if (statSync(path).isDirectory()) {
      if (SKIP_DIRECTORIES.has(entry)) continue
      walk(path, found)
    } else if (TEXT.test(entry) && !SKIP_FILES.has(entry)) {
      found.push(path)
    }
  }
  return found
}

const findings = []
for (const path of walk(root)) {
  const text = readFileSync(path, "utf8")
  for (const [index, line] of text.split("\n").entries()) {
    if (PATTERN.test(line)) findings.push(`${relative(root, path)}:${index + 1}: names a product brand`)
  }
}

if (findings.length > 0) {
  for (const finding of findings) console.error(finding)
  console.error(`brand guard: ${findings.length} finding${findings.length === 1 ? "" : "s"}`)
  process.exit(1)
}
console.log("brand guard: clean")
