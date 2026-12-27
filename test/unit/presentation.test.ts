// The production sidecar stays neutral; the screen fixture exercises neutral and alternate synthetic brands, requested
// versus verified scopes, the callback-pending stage and a wrong-account observation without any real account.
import { describe, expect, test } from "vitest"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { connectionPage, connectionView, parsePresentation, type ConnectionInput } from "@we-the-rebel-alliance/plugin-contract/presentation"
import { manifest } from "../../src/manifest.js"
import { X_SCOPES } from "../../src/provider/index.js"

const root = fileURLToPath(new URL("../..", import.meta.url))
const rawPresentation = readFileSync(join(root, "presentation.v1.json"), "utf8")
const presentation = parsePresentation(JSON.parse(rawPresentation), manifest)
const screens = JSON.parse(readFileSync(join(root, "fixtures", "screens.json"), "utf8")) as {
  readonly cases: readonly {
    readonly id: string
    readonly stage: "review" | "received" | "connected"
    readonly account?: string
    readonly requested: "all"
    readonly brand: { readonly name: string; readonly accent: string } | null
    readonly target?: Record<string, string>
    readonly observation?: { readonly target: Record<string, string>; readonly state: "ready"; readonly grantedScopes: readonly string[] }
    readonly expected: {
      readonly stage: string
      readonly provider: string
      readonly title?: string
      readonly brandVisible: boolean
      readonly access: "requested" | "none" | readonly string[]
      readonly accountVisible?: boolean
    }
  }[]
}

const inputOf = (item: (typeof screens.cases)[number]): ConnectionInput => ({
  presentation,
  providerIcon: "data:image/png;base64,AA==",
  stage: item.stage,
  ...(item.account === undefined ? {} : { account: item.account }),
  ...(item.requested === "all" ? { scopes: [...X_SCOPES] } : {}),
  ...(item.brand === null ? {} : { brand: item.brand }),
  ...(item.target === undefined ? {} : { target: item.target as never }),
  ...(item.observation === undefined ? {} : { observation: item.observation as never }),
})

describe("the neutral connection sidecar", () => {
  test("is valid against the manifest and names no synthetic or host brand", () => {
    expect(presentation.provider).toEqual({ id: "x", label: "X" })
    expect(presentation.connection?.accountLabel).toBe("X account")
    expect(presentation.connection?.setup).toEqual({ kind: "provider_registration", audience: "admin" })
    expect(rawPresentation).not.toMatch(/Fixture Brand|Sample Host|<script|fonts\.googleapis\.com/i)
    for (const scope of X_SCOPES) expect(presentation.connection?.scopeDescriptions?.[scope]?.trim().length).toBeGreaterThan(0)
  })

  test("the screen fixture covers neutral, two alternate brands, pending callback, reduced scope and a wrong account", () => {
    expect(screens.cases.map((item) => item.id)).toEqual([
      "neutral-review",
      "alternate-brand-one-review",
      "alternate-brand-two-review",
      "callback-received-is-not-connected",
      "reduced-grant-shows-only-verified-scopes",
      "wrong-account-is-never-connected",
    ])
    for (const item of screens.cases) {
      const input = inputOf(item)
      const view = connectionView(input)
      expect(view.stage, item.id).toBe(item.expected.stage)
      expect(view.provider, item.id).toBe(item.expected.provider)
      if (item.expected.title !== undefined) expect(view.title, item.id).toBe(item.expected.title)
      if (item.expected.access === "requested") {
        expect(view.access.map((entry) => entry.scope), item.id).toEqual([...X_SCOPES])
        expect(view.access.every((entry) => entry.description.trim().length > 0), item.id).toBe(true)
      } else if (item.expected.access === "none") {
        expect(view.access, item.id).toEqual([])
      } else {
        expect(view.access.map((entry) => entry.scope), item.id).toEqual(item.expected.access)
        if (item.expected.access.includes("future.scope")) expect(view.access.find((entry) => entry.scope === "future.scope")?.description).toBe("future.scope")
      }
      if (item.expected.accountVisible === false) expect(view.account, item.id).toBeUndefined()
      const html = connectionPage(input)
      if (item.expected.brandVisible) expect(html, item.id).toContain(item.brand!.name)
      else expect(html, item.id).not.toContain("Fixture Brand")
    }
  })

  test("a callback alone stays verifying, and connected needs a fresh matching observation", () => {
    const base: ConnectionInput = { presentation, providerIcon: "data:image/png;base64,AA==", stage: "received", scopes: [...X_SCOPES] }
    expect(connectionView(base).stage).toBe("received")
    expect(connectionView({ ...base, stage: "connected" }).stage).toBe("verifying")
    const target = { host: "fixture-host", subject: "fixture-person-a", workspace: "fixture-workspace-a", provider: "x", alias: "work", attempt: "attempt-fixture-3" }
    expect(connectionView({ ...base, stage: "connected", target, observation: { target, state: "needs_sign_in", grantedScopes: [] } }).stage).toBe("failed")
  })

  test("host copy is escaped and no brand or scope string becomes markup", () => {
    const target = { host: "fixture-host", subject: "fixture-person-a", workspace: "fixture-workspace-a", provider: "x", alias: "work", attempt: "attempt-fixture-4" }
    const html = connectionPage({
      presentation,
      providerIcon: "data:image/png;base64,AA==",
      stage: "connected",
      target,
      observation: { target, state: "ready", grantedScopes: ["tweet.read", "<script>alert(1)</script>"] },
      title: "<b>Title</b>",
      body: "<script>alert(2)</script>",
      brand: { name: "<i>Fixture Brand One</i>", accent: "#3454bc" },
    })
    expect(html).not.toContain("<script>alert")
    expect(html).not.toContain("<i>Fixture Brand One</i>")
    expect(html).toContain("&lt;script&gt;")
  })
})
