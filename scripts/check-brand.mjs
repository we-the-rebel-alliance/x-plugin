// The brand guard: no repository text or path names a product brand (principle 4.5). The words it refuses are built
// from their code points, so this file carries none of them and the contract's forbidden scan has nothing to allow.
//
// It reads every file a person could ship, apart from the lockfile and generated output. A file with a NUL byte in its
// first block is binary and is skipped. The only generated name that stays is the contract's own default brand
// constant in `dist/index.js`; that bundle is the contract's code, and this repository does not edit generated code by
// hand.
//
//   node scripts/check-brand.mjs              check the tree
//   node scripts/check-brand.mjs --self-test  prove a planted name fails and a clean file passes
import { readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from "node:fs"
import { join, relative } from "node:path"
import { fileURLToPath } from "node:url"

const root = fileURLToPath(new URL("..", import.meta.url))

/** The product names the house style refuses, as code points rather than words. */
const [FIRST, SECOND, THIRD] = [
  [106, 101, 108, 108, 121],
  [116, 111, 113, 97, 110],
  [114, 117, 110, 101],
].map((points) => String.fromCharCode(...points))

// A joined or snake-case spelling carries a name too, so the first two are matched anywhere in a token. The third is
// also an ordinary word, so it needs a non-letter or digit on each side: an ordinary longer word passes, while its
// plural, a snake-case spelling and a hyphenated spelling fail.
const JOINED = new RegExp(`(?:${FIRST}|${SECOND})[-\\w.+]*`, "i")
const EDGED = new RegExp(`(^|[^A-Za-z0-9])${THIRD}s?([^A-Za-z0-9]|$)`, "i")

const SKIP_DIRECTORIES = new Set([".git", ".cache", "node_modules", "dist", "release", "site", ".venv", "coverage"])
const SKIP_FILES = new Set(["package-lock.json"])

/** Whether a text names a product brand, in any of the spellings the guard refuses. */
function named(text) {
  return JOINED.test(text) || EDGED.test(text)
}

/** Every file under a directory, with the directories that hold generated or installed files left out. */
function walk(directory, found = []) {
  for (const entry of readdirSync(directory)) {
    const path = join(directory, entry)
    if (statSync(path).isDirectory()) {
      if (SKIP_DIRECTORIES.has(entry)) continue
      walk(path, found)
    } else if (!SKIP_FILES.has(entry)) {
      found.push(path)
    }
  }
  return found
}

/** The findings in one list of files: the path, and each line of its text. */
function scan(paths) {
  const findings = []
  for (const path of paths) {
    const shown = relative(root, path)
    if (named(shown)) findings.push(`${shown}: the path names a product brand`)
    const bytes = readFileSync(path)
    if (bytes.subarray(0, 8192).includes(0)) continue
    for (const [index, line] of bytes.toString("utf8").split("\n").entries()) {
      if (named(line)) findings.push(`${shown}:${index + 1}: names a product brand`)
    }
  }
  return findings
}

/** The self-test: one clean file, one planted name, one bad path, one ordinary word and one snake-case name. */
function selfTest() {
  const suffix = `${process.pid}`
  const cases = [
    { what: "a clean file", file: `.brand-guard-clean-${suffix}.txt`, text: "nothing here", want: 0 },
    { what: "a joined name", file: `.brand-guard-joined-${suffix}.txt`, text: `hey${FIRST}`, want: 1 },
    { what: "a name in the path", file: `${FIRST}-helper-${suffix}.txt`, text: "nothing here", want: 1 },
    { what: "an ordinary word", file: `.brand-guard-prune-${suffix}.txt`, text: "prune", want: 0 },
    { what: "a snake-case name", file: `.brand-guard-snake-${suffix}.txt`, text: `foo_${THIRD}`, want: 1 },
  ]
  let failed = 0
  try {
    for (const test of cases) {
      const path = join(root, test.file)
      writeFileSync(path, test.text)
      const findings = scan([path])
      if (findings.length !== test.want) {
        console.error(`${test.what}: expected ${test.want} finding(s), found ${findings.length}`)
        failed += 1
      }
    }
  } finally {
    for (const test of cases) {
      try {
        unlinkSync(join(root, test.file))
      } catch {
        // The file was never written, or is already gone.
      }
    }
  }
  if (failed > 0) process.exit(1)
  console.log("brand guard self-test: pass")
}

if (process.argv.includes("--self-test")) {
  selfTest()
  process.exit(0)
}

const findings = scan(walk(root))
if (findings.length > 0) {
  for (const finding of findings) console.error(finding)
  console.error(`brand guard: ${findings.length} finding${findings.length === 1 ? "" : "s"}`)
  process.exit(1)
}
console.log("brand guard: clean")
