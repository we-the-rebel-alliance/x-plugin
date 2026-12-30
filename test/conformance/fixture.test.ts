// The conformance recording: what the plugin's own handlers answer for two synthetic X accounts.
//
// The kit replays `fixtures/conformance.json`; this test is what produces it, so the recording and the code cannot
// drift. Run `RECORD=1 npx vitest run test/conformance` to rewrite it, then `npx plugin-kit record --account work` to
// redact it. Every handle, post and id is invented, and no request leaves the machine.
//
// The grant cases are signed test data, not a credential: a fresh Ed25519 key pair is made for the recording, only its
// public key is written, and the private one is dropped. They prove the verifier, which the kit replays by itself.
import { describe, expect, test } from "vitest"
import { generateKeyPairSync } from "node:crypto"
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { accountsOf, resolveAccount } from "@we-the-rebel-alliance/plugin-contract/accounts"
import { decodeBoundCursor, type CursorBinding } from "@we-the-rebel-alliance/plugin-contract/cursor"
import { signGrant } from "@we-the-rebel-alliance/plugin-contract/grant"
import { manifest, VERSION } from "../../src/manifest.js"
import { FEEDS } from "../../src/provider/index.js"
import { harness } from "../support/handlers.js"

const root = fileURLToPath(new URL("../..", import.meta.url))
const fixtureFile = join(root, "fixtures", "conformance.json")
const SINCE = "2026-11-01T00:00:00.000Z"
/** The package name, which a grant's audience names. */
const PACKAGE = "@we-the-rebel-alliance/x-plugin"
/** The post, conversation and message the action cases use: invented ids with no account behind them. */
const POST = "9101"
const CONVERSATION = "8001"
const MESSAGE = "message_fixture_1"
const ARTICLE = { blocks: [{ key: "block_one", text: "Why evals matter.", type: "unstyled" }], entities: [] }
/** The instant the grants are judged at, and the window they live in. */
const NOW = 1_800_000_000
const MANIFEST_HASH = `sha256:${"a".repeat(64)}`

const recorded = () => JSON.parse(readFileSync(fixtureFile, "utf8")) as Record<string, unknown>

/** The preview fields §8 defines, as the fixture records them. */
function previewOf(answer: unknown): Record<string, unknown> {
  const preview = answer as Readonly<Record<string, unknown>>
  return Object.fromEntries(
    Object.entries({ output: preview["output"], reaches: preview["reaches"], changes: preview["changes"], cost: preview["cost"], trust: preview["trust"] }).filter(([, value]) => value !== undefined),
  )
}

/** One preview and its commit, as the fixture records an action. */
const actionCase = (id: string, preview: unknown, commit: unknown) => ({ id, preview: { answer: previewOf(preview) }, commit: { answer: commit } })

/**
 * The committed grants section, or a fresh one when there is none. A grant is signed by a private key this repository
 * never keeps, so a re-signed token would change on every run: once recorded, the section is kept as it is, exactly as
 * the Slack plugin keeps its own, and a unit test proves each case still verifies or is refused as recorded.
 */
function heldGrants(): Record<string, unknown> | undefined {
  try {
    const held = (JSON.parse(readFileSync(fixtureFile, "utf8")) as { readonly grants?: Record<string, unknown> }).grants
    return held !== undefined && Array.isArray((held as { cases?: unknown }).cases) ? held : undefined
  } catch {
    return undefined
  }
}

/**
 * A host key and the five grant cases #40 names: one that verifies and the four refusals. The private key is made for
 * this recording and never written, so the fixture holds the public key and the signed tokens only.
 */
function grantCases() {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519")
  const publicPem = publicKey.export({ type: "spki", format: "pem" })
  const action = "x.post-create"
  const input = { text: "A post the fixture grants.", account: "work" }
  const base = {
    key: privateKey,
    kid: "host_2026_12",
    audience: PACKAGE,
    consumer: "consumer:fixture",
    capability: "commit_post_create",
    account: "work",
    act: action,
    manifest: MANIFEST_HASH,
    cfm: true as const,
  }
  const request = {
    act: action,
    actions: { [action]: "required" },
    audience: PACKAGE,
    consumer: "consumer:fixture",
    capability: "commit_post_create",
    account: "work",
    scope: {},
    manifest: MANIFEST_HASH,
    now: NOW,
  }
  const token = signGrant({ ...base, input, iat: NOW - 5, exp: NOW + 55, jti: "x_post_create_valid_1" })
  return {
    publicKey: publicPem,
    cases: [
      { name: "valid", token, input, request, store: { used: [] }, expect: { ok: true } },
      {
        name: "wrong audience",
        token: signGrant({ ...base, audience: "@we-the-rebel-alliance/other-plugin", input, iat: NOW - 5, exp: NOW + 55, jti: "x_post_create_wrong_aud_1" }),
        input,
        request,
        store: { used: [] },
        expect: { ok: false, code: "GRANT_AUDIENCE_MISMATCH" },
      },
      { name: "replayed", token, input, request, store: { used: ["x_post_create_valid_1"] }, expect: { ok: false, code: "GRANT_REPLAYED" } },
      {
        name: "expired",
        token: signGrant({ ...base, input, iat: NOW - 120, exp: NOW - 60, jti: "x_post_create_expired_1" }),
        input,
        request,
        store: { used: [] },
        expect: { ok: false, code: "GRANT_EXPIRED" },
      },
      {
        name: "digest mismatch",
        token: signGrant({ ...base, input: { text: "Another post.", account: "work" }, iat: NOW - 5, exp: NOW + 55, jti: "x_post_create_digest_1" }),
        input,
        request,
        store: { used: [] },
        expect: { ok: false, code: "GRANT_DIGEST_MISMATCH" },
      },
    ],
  }
}

describe("the conformance recording", () => {
  const run = harness({ costAuthority: null })
  const first = (name: string, account = "work") => run.handlers[name]!.run({ source: "mentions", since: SINCE }, run.call(account))
  /** A commit's call: the plan the preview answered, with the planId the register mints in place of this fixture's. */
  const commitCall = (minted: string, plan: unknown, account = "work") => run.call(account, { plan: { ...(plan as Record<string, unknown>), planId: minted } })

  test("the two-account cases are the contract's", () => {
    const plan = accountsOf(manifest, { accounts: { work: {}, personal: {} } })
    expect(plan.ok).toBe(true)
    if (!plan.ok) return
    expect(plan.value.accounts.map((account) => account.alias)).toEqual(["work", "personal"])
    expect(resolveAccount(plan.value.accounts, {})).toMatchObject({ ok: false, code: "ACCOUNT_REQUIRED" })
    expect(resolveAccount(plan.value.accounts, { account: "nobodyhere" })).toMatchObject({ ok: false, code: "ACCOUNT_UNKNOWN" })
  })

  test("builds the fixture from the handlers", async () => {
    const sources: Record<string, unknown> = {}
    const cases: Record<string, unknown[]> = { "x.mentions": [], "x.bookmarks": [], "x.timeline": [] }
    for (const feed of FEEDS) {
      cases[`x.${feed}`]!.push({
        input: { source: feed, account: "work", since: SINCE },
        expect: "page",
        answer: await run.handlers.events_list!.run({ source: feed, since: SINCE }, run.call("work")),
      })
    }
    cases["x.mentions"]!.push({
      input: { source: "mentions", account: "personal", since: SINCE },
      expect: "page",
      answer: await first("events_list", "personal"),
    })
    for (const feed of FEEDS) {
      sources[`x.${feed}`] = {
        cases: cases[`x.${feed}`],
        probe: {
          input: { source: feed, account: "work" },
          answer: await run.handlers.probe!.run({ source: feed }, run.call("work")),
        },
      }
    }
    sources["x.dms"] = {
      snapshot: {
        input: { source: "dms", account: "work" },
        answer: await run.handlers.dms_inbox!.run({ source: "dms" }, run.call("work")),
      },
      probe: {
        input: { source: "dms", account: "work" },
        answer: await run.handlers.probe!.run({ source: "dms" }, run.call("work")),
      },
    }
    sources["x.trends"] = {
      snapshot: {
        input: { source: "trends", account: "work" },
        answer: await run.handlers.trends_list!.run({ source: "trends" }, run.call("work")),
      },
      probe: {
        input: { source: "trends", account: "work" },
        answer: await run.handlers.probe!.run({ source: "trends" }, run.call("work")),
      },
    }
    sources["x.lists"] = {
      snapshot: {
        input: { source: "lists", account: "work" },
        answer: await run.handlers.lists_list!.run({ source: "lists" }, run.call("work")),
      },
      probe: {
        input: { source: "lists", account: "work" },
        answer: await run.handlers.probe!.run({ source: "lists" }, run.call("work")),
      },
    }
    const status = await run.handlers.status!.run({}, run.call("work"))
    const revokePreview = await run.handlers.plan_revoke!.run({}, run.call("work"))
    const revokeCommit = await run.handlers.revoke!.run({}, commitCall("plan_fixture_revoke_1", revokePreview))

    // Every action, previewed and committed, so the fixture shows what each answers. The commit reads the plan the
    // preview answered, exactly as the register hands it to the handler.
    const postPreview = await run.handlers.plan_post_create!.run({ text: "A release note from the fixture, with a link to the runbook." }, run.call("work"))
    const postCommit = await run.handlers.commit_post_create!.run({ planId: "plan_fixture_post_1" }, commitCall("plan_fixture_post_1", postPreview))
    const chatPreview = await run.handlers.plan_chat_send!.run({ conversation_id: CONVERSATION, message_id: MESSAGE, text: "The rollout is on for Thursday." }, run.call("work"))
    const chatCommit = await run.handlers.commit_chat_send!.run({ planId: "plan_fixture_chat_1" }, commitCall("plan_fixture_chat_1", chatPreview))
    const addPreview = await run.handlers.plan_bookmark_add!.run({ post_id: POST }, run.call("work"))
    const addCommit = await run.handlers.commit_bookmark_add!.run({ planId: "plan_fixture_add_1" }, commitCall("plan_fixture_add_1", addPreview))
    const removePreview = await run.handlers.plan_bookmark_remove!.run({ post_id: POST }, run.call("work"))
    const removeCommit = await run.handlers.commit_bookmark_remove!.run({ planId: "plan_fixture_remove_1" }, commitCall("plan_fixture_remove_1", removePreview))
    const readPreview = await run.handlers.plan_chat_read!.run({ conversation_id: CONVERSATION }, run.call("work"))
    const readCommit = await run.handlers.commit_chat_read!.run({ planId: "plan_fixture_read_1" }, commitCall("plan_fixture_read_1", readPreview))
    const archivePreview = await run.handlers.plan_chat_archive!.run({ conversation_id: CONVERSATION }, run.call("work"))
    const archiveCommit = await run.handlers.commit_chat_archive!.run({ planId: "plan_fixture_archive_1" }, commitCall("plan_fixture_archive_1", archivePreview))
    const articlePreview = await run.handlers.plan_article_draft!.run({ title: "Why evals matter", content_state: ARTICLE }, run.call("work"))
    const articleCommit = await run.handlers.commit_article_draft!.run({ planId: "plan_fixture_article_1" }, commitCall("plan_fixture_article_1", articlePreview))
    const replyPreview = await run.handlers.plan_post_reply!.run({ text: "A reply from the fixture.", reply_to: POST }, run.call("work"))
    const replyCommit = await run.handlers.commit_post_reply!.run({ planId: "plan_fixture_reply_1" }, commitCall("plan_fixture_reply_1", replyPreview))
    const quotePreview = await run.handlers.plan_post_quote!.run({ text: "A quote from the fixture.", quote: POST }, run.call("work"))
    const quoteCommit = await run.handlers.commit_post_quote!.run({ planId: "plan_fixture_quote_1" }, commitCall("plan_fixture_quote_1", quotePreview))
    const editPreview = await run.handlers.plan_post_edit!.run({ text: "An edited line from the fixture.", edit_previous_post_id: POST }, run.call("work"))
    const editCommit = await run.handlers.commit_post_edit!.run({ planId: "plan_fixture_edit_1" }, commitCall("plan_fixture_edit_1", editPreview))
    const unreadPreview = await run.handlers.plan_chat_unread!.run({ conversation_id: CONVERSATION }, run.call("work"))
    const unreadCommit = await run.handlers.commit_chat_unread!.run({ planId: "plan_fixture_unread_1" }, commitCall("plan_fixture_unread_1", unreadPreview))
    const unarchivePreview = await run.handlers.plan_chat_unarchive!.run({ conversation_id: CONVERSATION }, run.call("work"))
    const unarchiveCommit = await run.handlers.commit_chat_unarchive!.run({ planId: "plan_fixture_unarchive_1" }, commitCall("plan_fixture_unarchive_1", unarchivePreview))

    const workCursor = (cases["x.mentions"]![0] as { answer: { events: unknown[]; cursor: string } }).answer.cursor
    const binding: CursorBinding = { plugin: "x", source: "mentions", account: "work" }
    expect(decodeBoundCursor(binding, workCursor).ok).toBe(true)

    const fixture = {
      $comment:
        "Recorded from the synthetic X in test/support/fake-x.ts through the plugin's own handlers: two MCP account aliases, the three feeds and the three snapshot sources, a probe per source, status, the thirteen actions' previews and commits, the bus event a commit emits, and a cursor that another account may not use. Every handle, post, conversation and id is invented.",
      plugin: PACKAGE,
      accounts: {
        real: false,
        aliases: ["work", "personal"],
        required: { method: "events_list", code: "ACCOUNT_REQUIRED" },
        unknown: { method: "events_list", account: "nobodyhere", code: "ACCOUNT_UNKNOWN" },
        cursors: [{ method: "events_list", account: "work", other: "personal", code: "CURSOR_INVALID" }],
      },
      sources,
      events: { status, emitted: ["changed"] },
      actions: [
        actionCase("x.revoke", revokePreview, revokeCommit),
        actionCase("x.post-create", postPreview, postCommit),
        actionCase("x.chat-send", chatPreview, chatCommit),
        actionCase("x.bookmark-add", addPreview, addCommit),
        actionCase("x.bookmark-remove", removePreview, removeCommit),
        actionCase("x.chat-read", readPreview, readCommit),
        actionCase("x.chat-archive", archivePreview, archiveCommit),
        actionCase("x.article-draft", articlePreview, articleCommit),
        actionCase("x.post-reply", replyPreview, replyCommit),
        actionCase("x.post-quote", quotePreview, quoteCommit),
        actionCase("x.post-edit", editPreview, editCommit),
        actionCase("x.chat-unread", unreadPreview, unreadCommit),
        actionCase("x.chat-unarchive", unarchivePreview, unarchiveCommit),
      ],
      grants: heldGrants() ?? grantCases(),
      rpc: {
        inputs: {
          events_list: { source: "mentions" },
          dms_inbox: { source: "dms" },
          trends_list: { source: "trends" },
          lists_list: { source: "lists" },
          plan_revoke: {},
          plan_post_create: { text: "A release note from the fixture, with a link to the runbook." },
          plan_chat_send: { conversation_id: CONVERSATION, message_id: MESSAGE, text: "The rollout is on for Thursday." },
          plan_bookmark_add: { post_id: POST },
          plan_bookmark_remove: { post_id: POST },
          plan_chat_read: { conversation_id: CONVERSATION },
          plan_chat_archive: { conversation_id: CONVERSATION },
          plan_article_draft: { title: "Why evals matter", content_state: ARTICLE },
          plan_post_reply: { text: "A reply from the fixture.", reply_to: POST },
          plan_post_quote: { text: "A quote from the fixture.", quote: POST },
          plan_post_edit: { text: "An edited line from the fixture.", edit_previous_post_id: POST },
          plan_chat_unread: { conversation_id: CONVERSATION },
          plan_chat_unarchive: { conversation_id: CONVERSATION },
        },
      },
      namespace: manifest.plugin.summary,
    }
    if (process.env["RECORD"] === "1") {
      mkdirSync(join(root, "fixtures"), { recursive: true })
      writeFileSync(fixtureFile, `${JSON.stringify(fixture, null, 2)}\n`)
    }
    expect(existsSync(fixtureFile)).toBe(true)
    expect(recorded()).toEqual(fixture as unknown as Record<string, unknown>)
  }, 30_000)

  test("a cursor issued to one account is refused by the other", async () => {
    const page = (await first("events_list", "work")) as { cursor: string }
    const crossed = await run.handlers.events_list!.run({ source: "mentions", cursor: page.cursor, since: SINCE }, run.call("personal")).catch((error: unknown) => error)
    expect(crossed).toMatchObject({ refusal: { code: "CURSOR_INVALID" } })
  })

  test("the fixture names the installed version and both aliases", () => {
    const fixture = recorded() as { events: { status: { version: string; accounts: { alias: string }[] } } }
    expect(fixture.events.status.version).toBe(VERSION)
    expect(fixture.events.status.accounts.map((account) => account.alias)).toEqual(["work", "personal"])
  })

  test("a commit emits changed for every source its action applies to", async () => {
    const bus = harness({ costAuthority: null })
    const call = bus.call("work")
    const plan = await bus.handlers.plan_bookmark_remove!.run({ post_id: POST }, call)
    await bus.handlers.commit_bookmark_remove!.run({}, { ...call, plan: { ...(plan as Record<string, unknown>), planId: "plan_bus_1" } })
    expect(bus.sent.map((item) => [item.event, (item.data as { capability: string }).capability])).toEqual([["changed", "x.bookmarks"]])
  })
})
