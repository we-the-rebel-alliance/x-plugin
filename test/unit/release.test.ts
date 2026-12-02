// The release workflow is the organisation's reusable one: a tag on master makes a non-draft Release from the
// committed dist/, with the tarball, conformance.json and bare-filename SHA256SUMS, and nothing goes to npm. The
// reusable workflow owns those steps, so this test holds the caller to the reviewed commit and the one permission it
// must grant.
import { describe, expect, test } from "vitest"
import { readFileSync } from "node:fs"
import { parse } from "yaml"

const root = new URL("../../", import.meta.url)
const PIN = "494b0603415be54b4028b4c33e4f64b1a3d98266"
const file = parse(readFileSync(new URL(".github/workflows/release.yml", root), "utf8"), { logLevel: "error" }) as {
  on?: { push?: { tags?: string[] } }
  permissions?: Record<string, string>
  jobs?: Record<string, { uses?: string; with?: Record<string, unknown>; permissions?: Record<string, string> }>
}

describe("the release workflow", () => {
  test("runs on a v* tag, and holds no write token outside the called job", () => {
    expect(file.on?.push?.tags).toEqual(["v*"])
    expect(file.permissions).toEqual({ contents: "read" })
  })

  test("calls the reusable plugin release, pinned, with contents: write and the public runner", () => {
    const release = file.jobs?.release
    expect(release?.uses).toBe(
      `we-the-rebel-alliance/.github/.github/workflows/reusable-plugin-release.yml@${PIN}`,
    )
    expect(release?.with).toEqual({ runner: "boxd-public" })
    expect(release?.permissions).toEqual({ contents: "write" })
  })
})
