// The shipped skills parse as YAML frontmatter and register their real text.
import { afterAll, describe, expect, test } from "vitest"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { manifest } from "../../src/manifest.js"
import { readSkills } from "../../src/skills.js"

const made: string[] = []
const fresh = () => {
  const directory = mkdtempSync(join("/tmp", "x-skills-"))
  made.push(directory)
  return directory
}
afterAll(() => {
  for (const directory of made) rmSync(directory, { recursive: true, force: true })
})

describe("the shipped skills", () => {
  test("every skills directory parses, with a YAML description and content", () => {
    const skills = readSkills()
    expect(skills.map((entry) => entry.id).sort()).toEqual(["x", "x-write"])
    for (const entry of skills) {
      expect(entry.name).toBe(entry.id)
      expect(entry.description.trim().length).toBeGreaterThan(0)
      expect([" >", ">", "|", ">-", "|-"].includes(entry.description.trim())).toBe(false)
      expect(entry.content.trim().length).toBeGreaterThan(0)
    }
  })

  test("a broken skill file throws with the contract code", () => {
    const directory = fresh()
    mkdirSync(join(directory, "broken"))
    writeFileSync(join(directory, "broken", "SKILL.md"), ["---", "name: other", "description: An invented skill for this test.", "---", "Body."].join("\n"))
    expect(() => readSkills(directory)).toThrow(/^SCHEMA_VIOLATION: /)
  })

  test("a block-scalar description registers its text, not the marker", () => {
    const directory = fresh()
    mkdirSync(join(directory, "block"))
    writeFileSync(join(directory, "block", "SKILL.md"), ["---", "name: block", "description: >", "  A folded description", "  on two lines.", "---", "Body."].join("\n"))
    const [skill] = readSkills(directory)
    expect(skill?.description.trim()).toBe("A folded description on two lines.")
  })

  test("every skill tool reference names a declared own method or pass-through MCP tool", () => {
    const known = (name: string) => manifest.methods[name] !== undefined || manifest.methods[`mcp:${name}`] !== undefined
    const referenced: string[] = []
    for (const skill of readSkills()) {
      const text = readFileSync(skill.path, "utf8")
      for (const match of text.matchAll(/tools\.x\.([a-z][a-z0-9_]*)/g)) referenced.push(match[1]!)
      for (const match of text.matchAll(/tools\["x-work"\]\.([a-z][a-z0-9_]*)/g)) referenced.push(match[1]!)
      for (const match of text.matchAll(/\bx(?:-[a-z0-9]+)?_([a-z][a-z0-9_]*)/g)) referenced.push(match[1]!)
      // No stale tool syntax from earlier releases: the vendor or own method always carries the prefix.
      expect(text).not.toMatch(/tools\.x\.\.\.|opencode mcp call/i)
    }
    expect(referenced.length).toBeGreaterThan(10)
    expect([...new Set(referenced)].filter((name) => !known(name))).toEqual([])
    const x = readFileSync(join(import.meta.dirname, "..", "..", "skills", "x", "SKILL.md"), "utf8")
    const write = readFileSync(join(import.meta.dirname, "..", "..", "skills", "x-write", "SKILL.md"), "utf8")
    expect(x).not.toContain("lists the same events again")
    expect(x).toContain("never repeats the earlier listing")
    expect(x).toContain("all `private: true`")
    expect(x).toContain("ask every time through the per-call classifier")
    expect(x).toContain("Every metered call asks the person with a fresh confirmation question on OpenCode")
    expect(x).not.toContain("Stock commits are unsupported")
    expect(x).not.toContain("before any paid read")
    expect(x).not.toContain("before any X call")
    expect(write).toContain("Raw pass-through MCP write")
    expect(write).toContain("media_ids")
    expect(write).toContain("edit_previous_post_id")
    expect(write).toContain("encoded_message_create_event")
    expect(write).toContain("read receipt")
    expect(write).toContain("Do not retry automatically")
    expect(write).not.toContain("Stock commits are unsupported")
    expect(write).not.toContain("before any X call")
    expect(write).not.toContain("before the metered identity read")
    expect(write).not.toContain("each is reversible")
    expect(write).not.toContain("X's own inverse tool")
  })
})
