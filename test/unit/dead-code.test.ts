// The greenfield rule (AGENTS.md rule 8): no dead code, and no capability wider than the code behind it.
//
// The first test reads every `src/` file, collects the names it exports and fails when one is named nowhere else: an
// export is a promise that something outside its file may use it, and a promise nothing keeps is dead weight in a
// repository that ships a bundle to every host. The second reads the manifest and the code together, so a method cannot
// declare an X tool it never calls and a source cannot read a tool its method omits.
import { describe, expect, test } from "vitest"
import { readFileSync, readdirSync, statSync } from "node:fs"
import { join, relative } from "node:path"
import { fileURLToPath } from "node:url"
import { manifest } from "../../src/manifest.js"
import { FEEDS } from "../../src/provider/index.js"

const root = fileURLToPath(new URL("../..", import.meta.url))

/** Every `.ts` or `.mjs` file below a directory, by path relative to the repository. */
function sources(directory: string, found: string[] = []): string[] {
  for (const entry of readdirSync(join(root, directory))) {
    const path = join(directory, entry)
    if (statSync(join(root, path)).isDirectory()) sources(path, found)
    else if (entry.endsWith(".ts") || entry.endsWith(".mjs")) found.push(path)
  }
  return found
}

/** The names a file exports, from its `export const`, `function`, `class`, `interface`, `type` and `enum` lines. */
function exported(text: string): string[] {
  return [...text.matchAll(/^export (?:declare )?(?:const|function|async function|class|interface|type|enum) ([A-Za-z_][A-Za-z0-9_]*)/gm)].map(
    (match) => match[1] ?? "",
  )
}

const SRC = sources("src")
const CORPUS = [...SRC, ...sources("test"), ...sources("scripts")].map((path) => ({ path, text: readFileSync(join(root, path), "utf8") }))

describe("no dead code", () => {
  test("every export in src/ is named somewhere else", () => {
    const dead: string[] = []
    for (const path of SRC) {
      const text = readFileSync(join(root, path), "utf8")
      for (const name of exported(text)) {
        // A declaration is exactly one occurrence; anything more is a second file or a second use in this one.
        const uses = CORPUS.reduce((count, file) => count + [...file.text.matchAll(new RegExp(`\\b${name}\\b`, "g"))].length, 0)
        const declared = exported(text).filter((other) => other === name).length
        if (uses <= declared) dead.push(`${relative(root, path)}: ${name}`)
      }
    }
    expect(dead).toEqual([])
  })

  test("every method declares exactly the X tools its handler can call", () => {
    // `status` reads no tool; `probe` reads the identity; `events_list` reads the identity and one read per feed, named
    // once in the provider's `FEED_TOOL`, which the manifest's three sources must carry between them.
    expect(manifest.methods["status"]?.operations).toBeUndefined()
    expect(manifest.methods["probe"]?.operations).toEqual(["get_users_me"])
    const feeds = manifest.sources.flatMap((source) => source.operations ?? [])
    const own = [...new Set(["get_users_me", ...feeds])].sort()
    expect([...(manifest.methods["events_list"]?.operations ?? [])].sort()).toEqual(own)
    // Every feed has a source, and every source reads one feed's own tool.
    for (const feed of FEEDS) {
      const source = manifest.sources.find((entry) => entry.input?.["source"] === feed)
      expect(`${feed}: ${source === undefined ? "missing" : "declared"}`).toBe(`${feed}: declared`)
      expect(source?.operations?.length).toBe(2)
    }
  })
})
