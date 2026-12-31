// A synthetic X, faithful to the v2 reads and writes this plugin makes: `get_users_me`, the three feed reads, the
// conversations read and the write tools its actions run, with the same `since_id`, `until_id`, `start_time`,
// `pagination_token` and `max_results` semantics, the same `data`/`includes`/`meta` answer shape (through the real
// parser), the same per-post and per-author bill, and per-instance state so a commit's effect is observable without
// touching another test's fixture. Every handle, post and id is invented; no request leaves the test.
import type { Feed, Provider, ReadCounts } from "../../src/provider/index.js"
import type { ServerState } from "../../src/provider/errors.js"
import { ProviderError } from "../../src/provider/errors.js"
import type { ConversationsPage, ListsPage, PostsPage, TrendsPage, XResult, XUser } from "../../src/provider/parse.js"
import { conversationsPage, listsPage, postsPage, trendsPage } from "../../src/provider/parse.js"

interface FakePost {
  readonly id: string
  readonly text: string
  readonly created: string
  readonly conversation: string
  readonly author: { readonly id: string; readonly username: string; readonly name?: string }
}

interface FakeConversation {
  readonly id: string
  updated: string
  unread?: boolean
  archived?: boolean
  /** The group's own name, as X returns it for a group chat; absent for a 1:1 chat. */
  readonly groupName?: string
  /** The participants' user ids, which `expansions: ["participant_ids"]` resolves to users in `includes`. */
  readonly participants?: readonly string[]
}

interface FakeMessage {
  readonly messageId: string
  readonly text?: string
  readonly encoded_message_create_event?: string
}

interface FakePoll {
  readonly options: readonly string[]
  readonly duration_minutes: number
}

interface FakeWrittenPost {
  readonly id: string
  readonly text?: string
  readonly reply_to?: string
  readonly quote?: string
  readonly media_ids?: readonly string[]
  readonly edit_previous_post_id?: string
  readonly poll?: FakePoll
}

interface FakeDraft {
  readonly title: string
  readonly content_state: Readonly<Record<string, unknown>>
}

interface FakeList {
  readonly id: string
  readonly name: string
  readonly description?: string
  readonly isPrivate?: boolean
}

interface Account {
  readonly user: XUser
  readonly feeds: Record<Feed, FakePost[]>
  readonly conversations: FakeConversation[]
  readonly messages: Record<string, FakeMessage[]>
  readonly posts: FakeWrittenPost[]
  readonly drafts: FakeDraft[]
  readonly lists: FakeList[]
}

interface FakeCall {
  readonly account: string
  readonly tool: string
  readonly input: Readonly<Record<string, unknown>>
}

interface FakeBill {
  readonly account: string
  readonly tool: string
  readonly units: readonly { readonly per: string; readonly count: number }[]
}

/** One state-changing write the fake accepted, counted apart from the call log, ledger and state snapshots. */
interface FakeEffect {
  readonly account: string
  readonly operation: string
  readonly target: string
  readonly reference?: string
}

interface FakeState {
  readonly user: XUser
  readonly mentions: readonly string[]
  readonly bookmarks: readonly string[]
  readonly timeline: readonly string[]
  readonly conversations: readonly { readonly id: string; readonly updated: string; readonly unread?: boolean; readonly archived: boolean; readonly title?: string }[]
  readonly messages: Readonly<Record<string, readonly FakeMessage[]>>
  readonly posts: readonly FakeWrittenPost[]
  readonly drafts: readonly FakeDraft[]
  readonly lists: readonly FakeList[]
}

const author = (id: string, username: string) => ({ id, username })
const fakeConversation = (
  id: string,
  updated: string,
  unread?: boolean,
  extra: { readonly groupName?: string; readonly participants?: readonly string[]; readonly archived?: boolean } = {},
): FakeConversation => ({
  id,
  updated,
  archived: extra.archived ?? false,
  ...(unread === undefined ? {} : { unread }),
  ...(extra.groupName === undefined ? {} : { groupName: extra.groupName }),
  ...(extra.participants === undefined ? {} : { participants: extra.participants }),
})

const WORK = author("2001", "anawork")
const KAI = author("2002", "kaim")
const PERSONAL = author("3001", "anapersonal")
const ROWAN = author("3002", "rowanv")

const post = (id: string, created: string, text: string, conversation: string, by: typeof WORK): FakePost => ({
  id,
  text,
  created,
  conversation,
  author: by,
})

/** Invented accounts; `work` has two mentions, one bookmark and two timeline posts, `personal` one of each, and `pair` two bookmarks. */
function seedAccounts(): Record<string, Account> {
  const account = (user: XUser, feeds: Record<Feed, FakePost[]>, conversations: FakeConversation[], lists: FakeList[] = []): Account => ({
    user,
    feeds,
    conversations,
    messages: {},
    posts: [],
    drafts: [],
    lists,
  })
  return {
    work: account(
      { id: "1001", username: "AnaWork" },
      {
        mentions: [
          post("9001", "2026-11-18T10:15:00.000Z", "The queue migration is on for Thursday. The runbook is in the shared space.", "7001", KAI),
          post("9002", "2026-11-18T10:31:00.000Z", "Rehearsal passed. I will watch the lag after the switch.", "7001", WORK),
        ],
        bookmarks: [post("9101", "2026-11-19T08:40:00.000Z", "A bookmarked note on billing units.", "7101", KAI)],
        timeline: [
          post("9201", "2026-11-20T09:05:00.000Z", "A timeline post about a release.", "7201", KAI),
          post("9202", "2026-11-20T09:20:00.000Z", "A second timeline post, with a link.", "7202", WORK),
        ],
      },
      [
        fakeConversation("g1w2x3y4z5", "2026-11-20T09:30:00.000Z", true, { groupName: "Runbook review", participants: ["1001", "2002"] }),
        // A 1:1 chat's canonical id, and no group name: the read names it from its participants.
        fakeConversation("1001-1002", "2026-11-19T16:05:00.000Z", false, { participants: ["1001", "1002"] }),
        // An archived chat starts outside the inbox, so unarchive changes it back into the inbox.
        fakeConversation("garchived123", "2026-11-18T12:00:00.000Z", false, { participants: ["1001"], archived: true }),
      ],
      [
        { id: "900001", name: "Release tracking", description: "Posts about the release train." },
        { id: "900002", name: "Private research", description: "Not shared yet.", isPrivate: true },
      ],
    ),
    personal: account(
      { id: "1002", username: "AnaPersonal" },
      {
        mentions: [post("9301", "2026-11-17T19:05:00.000Z", "Are we still walking on Saturday?", "7301", ROWAN)],
        bookmarks: [post("9401", "2026-11-17T20:10:00.000Z", "A personal bookmark.", "7401", PERSONAL)],
        timeline: [post("9501", "2026-11-17T21:15:00.000Z", "A personal timeline post.", "7501", ROWAN)],
      },
      [fakeConversation("g9a8b7c6d5", "2026-11-17T18:00:00.000Z", true, { participants: ["1002"] })],
      [{ id: "910001", name: "Weekend reading" }],
    ),
    // Two posts share a timestamp, on purpose: a page boundary between them must not lose the second.
    same: account(
      { id: "1003", username: "AnaSame" },
      {
        mentions: [post("9701", "2026-11-21T08:00:00.000Z", "A mention for the same-time account.", "7701", KAI)],
        bookmarks: [post("9702", "2026-11-21T08:10:00.000Z", "A bookmark for the same-time account.", "7702", KAI)],
        timeline: [
          post("9601", "2026-11-21T09:00:00.000Z", "The earlier post of a shared second.", "7601", WORK),
          post("9602", "2026-11-21T09:00:00.000Z", "The later post of the same shared second.", "7602", KAI),
        ],
      },
      [],
    ),
    // X lists bookmarks newest first; this account's two bookmarks prove the plugin lists them oldest first.
    pair: account(
      { id: "1004", username: "AnaPair" },
      {
        mentions: [],
        bookmarks: [
          post("9802", "2026-11-22T08:20:00.000Z", "The newer of two bookmarks.", "7802", KAI),
          post("9801", "2026-11-22T08:10:00.000Z", "The older of two bookmarks.", "7801", KAI),
        ],
        timeline: [],
      },
      [],
    ),
  }
}

/** One synthetic X with its call log, metered ledger, state and MCP server states. */
export interface FakeX extends Provider {
  readonly calls: FakeCall[]
  /** Replace the MCP server states status reads. */
  setServers(states: readonly ServerState[]): void
  /** The state of one account after the calls so far. */
  state(account: string): FakeState
  /** Every billed call so far, optionally for one account. */
  billed(account?: string): readonly FakeBill[]
  /** Every state-changing write the fake accepted, optionally for one account, independent of calls, bills and state. */
  effects(account?: string): readonly FakeEffect[]
  /** Add a post to an account's feed, as X does when a post arrives after a read. */
  savePost(account: string, feed: Feed, entry: { readonly id: string; readonly created: string; readonly text: string; readonly conversation: string }): void
  /** Make the next write apply its effect and then lose its response, as a client timeout after dispatch does. */
  loseNextWriteResponse(): void
}

const POST_ID = /^\d{1,19}$/
const CONVERSATION_ID = /^(?:\d{1,19}|g[A-Za-z0-9_-]{1,63}|\d{1,19}-\d{1,19})$/
const MESSAGE_ID = /^[A-Za-z0-9_-]{8,64}$/
const ARTICLE_ID = /^[A-Za-z0-9_-]{1,64}$/

const text = (value: unknown): string | undefined => (typeof value === "string" && value !== "" ? value : undefined)

/** X's own answer for one feed read, as the vendor's MCP server would return it: a text part holding JSON. */
function answer(accounts: Record<string, Account>, account: string, feed: Feed, input: Readonly<Record<string, unknown>>): { result: XResult; page: PostsPage } {
  const held = accounts[account]
  if (held === undefined) throw new Error(`the fake X has no account ${account}`)
  let posts = [...held.feeds[feed]].sort((left, right) => (BigInt(left.id) < BigInt(right.id) ? 1 : BigInt(left.id) > BigInt(right.id) ? -1 : 0))
  const since = text(input["since_id"])
  const until = text(input["until_id"])
  const start = text(input["start_time"])
  const end = text(input["end_time"])
  if (since !== undefined) posts = posts.filter((entry) => BigInt(entry.id) > BigInt(since))
  if (until !== undefined) posts = posts.filter((entry) => BigInt(entry.id) < BigInt(until))
  if (start !== undefined) posts = posts.filter((entry) => Date.parse(entry.created) >= Date.parse(start))
  if (end !== undefined) posts = posts.filter((entry) => Date.parse(entry.created) < Date.parse(end))
  const token = text(input["pagination_token"])
  const offset = token === undefined ? 0 : Number(token.replace(/^offset:/, "")) || 0
  const size = typeof input["max_results"] === "number" ? input["max_results"] : 10
  const page = posts.slice(offset, offset + size)
  const next = offset + page.length < posts.length ? `offset:${offset + page.length}` : undefined
  const authorIds = input["expansions"] === "author_id" ? [...new Set(page.map((entry) => entry.author.id))] : []
  const users = authorIds.map((id) => {
    const found = page.find((entry) => entry.author.id === id)?.author
    return { id, username: found?.username, name: found?.name }
  })
  const payload = {
    data: page.map((entry) => ({
      id: entry.id,
      text: entry.text,
      created_at: entry.created,
      conversation_id: entry.conversation,
      author_id: entry.author.id,
    })),
    ...(authorIds.length === 0 ? {} : { includes: { users } }),
    meta: {
      result_count: page.length,
      ...(next === undefined ? {} : { next_token: next }),
    },
  }
  const result: XResult = { content: [{ type: "text", text: JSON.stringify(payload) }] }
  return { result, page: postsPage(feed === "bookmarks" ? "get_users_bookmarks" : `get_users_${feed}`, result) }
}

/** X's answer for one conversations read: the account's active conversations, newest change first, in the asked order. */
function conversationsAnswer(accounts: Record<string, Account>, account: string, input: Readonly<Record<string, unknown>>): XResult {
  const held = accounts[account]
  if (held === undefined) throw new Error(`the fake X has no account ${account}`)
  const sorted = [...held.conversations].filter((conversation) => conversation.archived !== true).sort((left, right) => Date.parse(right.updated) - Date.parse(left.updated))
  const size = typeof input["max_results"] === "number" ? input["max_results"] : 20
  const page = sorted.slice(0, size)
  // `expansions: ["participant_ids"]` resolves the participants to users in `includes`, as X's own answer does.
  const expanded = Array.isArray(input["expansions"]) && (input["expansions"] as unknown[]).includes("participant_ids")
  const participantIds = expanded ? [...new Set(page.flatMap((conversation) => conversation.participants ?? []))] : []
  const users = participantIds.map((id) => {
    const found = Object.values(accounts)
      .map((entry) => entry.user)
      .find((user) => user.id === id)
    return { id, username: found?.username, name: found?.name }
  })
  return {
    content: [
      {
        type: "text",
        text: JSON.stringify({
          data: page.map((conversation) => ({
            id: conversation.id,
            type: conversation.id.startsWith("g") ? "group" : "direct",
            created_at: conversation.updated,
            updated_at: conversation.updated,
            ...(conversation.groupName === undefined ? {} : { group_name: conversation.groupName }),
            ...(conversation.unread === undefined ? {} : { unread: conversation.unread }),
            ...(conversation.participants === undefined ? {} : { participant_ids: conversation.participants }),
          })),
          ...(participantIds.length === 0 ? {} : { includes: { users } }),
          meta: { result_count: page.length },
        }),
      },
    ],
  }
}

interface WriteAnswer {
  readonly result: XResult
  readonly bill?: FakeBill
  readonly effect: FakeEffect
}

/** The fields X requires for each write, and the state change its success makes. */
function writeResult(accounts: Record<string, Account>, account: string, tool: string, input: Readonly<Record<string, unknown>>, idOf: (tool: string) => string): WriteAnswer {
  const held = accounts[account]
  if (held === undefined) throw new Error(`the fake X has no account ${account}`)
  const answerOf = (id: string, extra: Record<string, unknown> = {}): XResult => ({
    content: [
      {
        type: "text",
        text: JSON.stringify({
          data: {
            id,
            ...extra,
          },
        }),
      },
    ],
  })
  switch (tool) {
    case "create_posts": {
      const body = text(input["text"])
      const media = input["media"] as { readonly media_ids?: unknown } | undefined
      const mediaIds = Array.isArray(media?.media_ids) ? (media.media_ids as unknown[]) : undefined
      if (mediaIds !== undefined && (mediaIds.length === 0 || mediaIds.length > 4 || mediaIds.some((id) => typeof id !== "string" || !POST_ID.test(id)))) {
        throw new Error("the fake X refuses malformed media_ids")
      }
      if (body === undefined && mediaIds === undefined) throw new Error("the fake X requires post text or media")
      const editOptions = input["edit_options"] as { readonly previous_post_id?: unknown } | undefined
      const editPreviousId = typeof editOptions?.previous_post_id === "string" ? editOptions.previous_post_id : undefined
      if (editPreviousId !== undefined && !POST_ID.test(editPreviousId)) throw new Error(`the fake X refuses a malformed edit previous post id ${editPreviousId}`)
      const rawPoll = input["poll"] as { readonly options?: unknown; readonly duration_minutes?: unknown } | undefined
      let poll: FakePoll | undefined
      if (rawPoll !== undefined) {
        if (!Array.isArray(rawPoll.options) || rawPoll.options.length < 2 || rawPoll.options.length > 4 || rawPoll.options.some((option) => typeof option !== "string" || option.trim() === "" || option.length > 25)) {
          throw new Error("the fake X refuses malformed poll options")
        }
        if (typeof rawPoll.duration_minutes !== "number" || !Number.isInteger(rawPoll.duration_minutes) || rawPoll.duration_minutes < 5 || rawPoll.duration_minutes > 10_080) {
          throw new Error("the fake X refuses malformed poll duration")
        }
        if (mediaIds !== undefined) throw new Error("the fake X refuses media with a poll")
        poll = { options: rawPoll.options as string[], duration_minutes: rawPoll.duration_minutes }
      }
      const reply = input["reply"] as { readonly in_reply_to_tweet_id?: unknown } | undefined
      const replyTo = typeof reply?.in_reply_to_tweet_id === "string" ? reply.in_reply_to_tweet_id : undefined
      const quote = typeof input["quote_tweet_id"] === "string" ? input["quote_tweet_id"] : undefined
      for (const id of [replyTo, quote]) if (id !== undefined && !POST_ID.test(id)) throw new Error(`the fake X refuses a malformed post id ${id}`)
      const id = idOf(tool)
      if (!POST_ID.test(id)) throw new Error(`the fake X minted a malformed post id ${id}`)
      held.posts.push({
        id,
        ...(body === undefined ? {} : { text: body }),
        ...(replyTo === undefined ? {} : { reply_to: replyTo }),
        ...(quote === undefined ? {} : { quote }),
        ...(mediaIds === undefined ? {} : { media_ids: mediaIds as string[] }),
        ...(editPreviousId === undefined ? {} : { edit_previous_post_id: editPreviousId }),
        ...(poll === undefined ? {} : { poll }),
      })
      held.feeds.timeline.push(post(id, "2026-11-25T12:00:00.000Z", body ?? "", "7900", { id: held.user.id, username: held.user.username, ...(held.user.name === undefined ? {} : { name: held.user.name }) }))
      const units = [{ per: "post", count: 1 }]
      return {
        result: answerOf(id),
        bill: { account, tool, units },
        effect: { account, operation: tool, target: id, ...(replyTo === undefined && quote === undefined && editPreviousId === undefined ? {} : { reference: replyTo ?? quote ?? editPreviousId }) },
      }
    }
    case "create_users_bookmark": {
      if (input["id"] !== held.user.id) throw new Error("the fake X refuses a bookmark for another user")
      const tweet = input["tweet_id"]
      if (typeof tweet !== "string" || !POST_ID.test(tweet)) throw new Error("the fake X refuses a malformed bookmark post id")
      if (!held.feeds.bookmarks.some((entry) => entry.id === tweet)) {
        const known = Object.values(held.feeds).flat().find((entry) => entry.id === tweet)
        held.feeds.bookmarks.push(known ?? post(tweet, "2026-11-25T12:00:00.000Z", `Post ${tweet}`, "7901", KAI))
      }
      const units = [{ per: "bookmark", count: 1 }]
      return { result: answerOf(idOf(tool), { bookmarked: true }), bill: { account, tool, units }, effect: { account, operation: tool, target: tweet } }
    }
    case "delete_users_bookmark": {
      if (input["id"] !== held.user.id) throw new Error("the fake X refuses a bookmark change for another user")
      const tweet = input["tweet_id"]
      if (typeof tweet !== "string" || !POST_ID.test(tweet)) throw new Error("the fake X refuses a malformed bookmark post id")
      const index = held.feeds.bookmarks.findIndex((entry) => entry.id === tweet)
      if (index !== -1) held.feeds.bookmarks.splice(index, 1)
      const units = [{ per: "bookmark", count: 1 }]
      return { result: answerOf(idOf(tool), { bookmarked: false }), bill: { account, tool, units }, effect: { account, operation: tool, target: tweet } }
    }
    case "send_chat_message": {
      const conversationId = input["id"]
      const messageId = input["message_id"]
      const content = input["content"] as { readonly message?: { readonly text?: unknown } } | undefined
      const body = typeof content?.message?.text === "string" ? content.message.text : undefined
      const encoded = typeof input["encoded_message_create_event"] === "string" ? input["encoded_message_create_event"] : undefined
      if (typeof conversationId !== "string" || !CONVERSATION_ID.test(conversationId)) throw new Error("the fake X refuses a malformed conversation id")
      if (typeof messageId !== "string" || !MESSAGE_ID.test(messageId)) throw new Error("the fake X refuses a malformed message id")
      if ((body !== undefined) === (encoded !== undefined)) throw new Error("the fake X requires exactly one of plaintext content or encoded_message_create_event")
      if (body !== undefined && (body === "" || body.length > 1000)) throw new Error("the fake X refuses malformed chat text")
      if (encoded !== undefined && encoded.trim() === "") throw new Error("the fake X refuses empty encoded_message_create_event")
      const conversation = held.conversations.find((entry) => entry.id === conversationId)
      if (conversation === undefined) held.conversations.push(fakeConversation(conversationId, "2026-11-25T12:00:00.000Z", true, { participants: [held.user.id] }))
      else conversation.updated = "2026-11-25T12:00:00.000Z"
      let messages = held.messages[conversationId]
      if (messages === undefined) {
        messages = []
        held.messages[conversationId] = messages
      }
      if (messages.some((entry) => entry.messageId === messageId)) throw new Error("the fake X refuses a repeated message id")
      messages.push({
        messageId,
        ...(body === undefined ? {} : { text: body }),
        ...(encoded === undefined ? {} : { encoded_message_create_event: encoded }),
      })
      const units = [{ per: "message", count: 1 }]
      return { result: answerOf("8501", { message_id: messageId }), bill: { account, tool, units }, effect: { account, operation: tool, target: conversationId, reference: messageId } }
    }
    case "mark_chat_conversation_read": {
      const conversationId = input["id"]
      if (typeof conversationId !== "string" || !CONVERSATION_ID.test(conversationId)) throw new Error("the fake X refuses a malformed conversation id")
      let conversation = held.conversations.find((entry) => entry.id === conversationId)
      if (conversation === undefined) {
        conversation = fakeConversation(conversationId, "2026-11-25T12:00:00.000Z", true)
        held.conversations.push(conversation)
      }
      conversation.unread = false
      const units = [{ per: "conversation", count: 1 }]
      return { result: answerOf(conversationId), bill: { account, tool, units }, effect: { account, operation: tool, target: conversationId } }
    }
    case "archive_chat_conversation": {
      const conversationId = input["id"]
      if (typeof conversationId !== "string" || !CONVERSATION_ID.test(conversationId)) throw new Error("the fake X refuses a malformed conversation id")
      let conversation = held.conversations.find((entry) => entry.id === conversationId)
      if (conversation === undefined) {
        conversation = fakeConversation(conversationId, "2026-11-25T12:00:00.000Z", false, { archived: false })
        held.conversations.push(conversation)
      }
      conversation.archived = true
      const units = [{ per: "conversation", count: 1 }]
      return { result: answerOf(conversationId), bill: { account, tool, units }, effect: { account, operation: tool, target: conversationId } }
    }
    case "mark_chat_conversation_unread": {
      const conversationId = input["id"]
      if (typeof conversationId !== "string" || !CONVERSATION_ID.test(conversationId)) throw new Error("the fake X refuses a malformed conversation id")
      let conversation = held.conversations.find((entry) => entry.id === conversationId)
      if (conversation === undefined) {
        conversation = fakeConversation(conversationId, "2026-11-25T12:00:00.000Z", false)
        held.conversations.push(conversation)
      }
      conversation.unread = true
      const units = [{ per: "conversation", count: 1 }]
      return { result: answerOf(conversationId), bill: { account, tool, units }, effect: { account, operation: tool, target: conversationId } }
    }
    case "unarchive_chat_conversation": {
      const conversationId = input["id"]
      if (typeof conversationId !== "string" || !CONVERSATION_ID.test(conversationId)) throw new Error("the fake X refuses a malformed conversation id")
      let conversation = held.conversations.find((entry) => entry.id === conversationId)
      if (conversation === undefined) {
        conversation = fakeConversation(conversationId, "2026-11-25T12:00:00.000Z", false, { archived: true })
        held.conversations.push(conversation)
      }
      conversation.archived = false
      const units = [{ per: "conversation", count: 1 }]
      return { result: answerOf(conversationId), bill: { account, tool, units }, effect: { account, operation: tool, target: conversationId } }
    }
    case "article_create_draft": {
      const title = text(input["title"])
      const content = input["content_state"]
      if (title === undefined || typeof content !== "object" || content === null || Array.isArray(content)) throw new Error("the fake X refuses a malformed Article draft")
      const body = content as Record<string, unknown>
      if (!Array.isArray(body["blocks"]) || body["blocks"].length === 0 || !Array.isArray(body["entities"])) throw new Error("the fake X refuses a malformed Article body")
      const id = idOf(tool)
      if (!ARTICLE_ID.test(id)) throw new Error(`the fake X minted a malformed Article id ${id}`)
      held.drafts.push({ title, content_state: body })
      const units = [{ per: "article", count: 1 }]
      return { result: answerOf(id), bill: { account, tool, units }, effect: { account, operation: tool, target: id } }
    }
    default: {
      const id = idOf(tool)
      if (!ARTICLE_ID.test(id)) throw new Error(`the fake X minted a malformed id ${id}`)
      const units = [{ per: "operation", count: 1 }]
      return { result: answerOf(id), bill: { account, tool, units }, effect: { account, operation: tool, target: id } }
    }
  }
}

/** A fresh fake with every account connected and its own state. */
export function createFakeX(): FakeX {
  const calls: FakeCall[] = []
  const bills: FakeBill[] = []
  const effects: FakeEffect[] = []
  const accounts = seedAccounts()
  const counters = new Map<string, number>()
  const idOf = (tool: string): string => {
    const first = tool === "create_posts" ? 9901 : tool === "article_create_draft" ? "article_9601" : tool === "send_chat_message" ? 8501 : 8001
    const count = counters.get(tool) ?? 0
    counters.set(tool, count + 1)
    return typeof first === "number" ? String(first + count) : count === 0 ? first : `${first}_${count + 1}`
  }
  let loseNext = false
  let servers: readonly ServerState[] = [
    { name: "x", status: "connected" },
    { name: "x-work", status: "connected" },
    { name: "x-personal", status: "connected" },
  ]
  const hold = (account: string): Account => {
    const held = accounts[account]
    if (held === undefined) throw new Error(`the fake X has no account ${account}`)
    return held
  }
  const bill = (entry: FakeBill | undefined) => {
    if (entry !== undefined) bills.push(entry)
  }
  return {
    calls,
    setServers(states) {
      servers = states
    },
    state(account: string): FakeState {
      const held = hold(account)
      return structuredClone({
        user: held.user,
        mentions: held.feeds.mentions.map((entry) => entry.id),
        bookmarks: held.feeds.bookmarks.map((entry) => entry.id),
        timeline: held.feeds.timeline.map((entry) => entry.id),
        conversations: held.conversations.map((entry) => ({
          id: entry.id,
          updated: entry.updated,
          ...(entry.unread === undefined ? {} : { unread: entry.unread }),
          archived: entry.archived === true,
          ...(entry.groupName === undefined ? {} : { title: entry.groupName }),
        })),
        messages: held.messages,
        posts: held.posts,
        drafts: held.drafts,
        lists: held.lists,
      })
    },
    billed(account?: string) {
      return bills.filter((entry) => account === undefined || entry.account === account).map((entry) => ({ ...entry, units: [...entry.units] }))
    },
    effects(account?: string) {
      return effects.filter((entry) => account === undefined || entry.account === account).map((entry) => ({ ...entry }))
    },
    savePost(account, feed, entry) {
      if (!POST_ID.test(entry.id)) throw new Error(`the fake X refuses a malformed post id ${entry.id}`)
      hold(account).feeds[feed].push({ ...entry, author: KAI })
    },
    loseNextWriteResponse() {
      loseNext = true
    },
    async me(account: string): Promise<{ user: XUser; cost: ReadCounts }> {
      const held = hold(account)
      calls.push({ account, tool: "get_users_me", input: {} })
      bill({ account, tool: "get_users_me", units: [{ per: "user", count: 1 }] })
      return { user: held.user, cost: { posts: 0, authors: 0, users: 1 } }
    },
    async page(account: string, feed: Feed, input: Readonly<Record<string, unknown>>): Promise<PostsPage> {
      calls.push({ account, tool: `get_users_${feed}`, input })
      const page = answer(accounts, account, feed, input).page
      bill({
        account,
        tool: `get_users_${feed}`,
        units: [
          ...(page.posts_read > 0 ? [{ per: "post", count: page.posts_read }] : []),
          ...(page.authors_read > 0 ? [{ per: "author", count: page.authors_read }] : []),
        ],
      })
      return page
    },
    async conversations(account: string, input: Readonly<Record<string, unknown>>): Promise<ConversationsPage> {
      calls.push({ account, tool: "get_chat_conversations", input })
      const page = conversationsPage("get_chat_conversations", conversationsAnswer(accounts, account, input))
      bill({ account, tool: "get_chat_conversations", units: [{ per: "conversation", count: page.conversations_read }] })
      return page
    },
    async trends(account: string, input: Readonly<Record<string, unknown>>): Promise<TrendsPage> {
      calls.push({ account, tool: "get_trends_by_woeid", input })
      const woeid = typeof input["woeid"] === "number" ? input["woeid"] : 1
      const names = woeid === 1 ? ["ReleaseDay", "OpenSource", "FixtureTrend"] : [`TrendFor${woeid}`]
      const answer: XResult = {
        content: [{ type: "text", text: JSON.stringify({ data: names.map((name) => ({ trend_name: name, query: name, url: `https://x.com/search?q=${encodeURIComponent(name)}` })) }) }],
      }
      const page = trendsPage("get_trends_by_woeid", answer)
      bill({ account, tool: "get_trends_by_woeid", units: [{ per: "trend", count: page.trends_read }] })
      return page
    },
    async lists(account: string, input: Readonly<Record<string, unknown>>): Promise<ListsPage> {
      calls.push({ account, tool: "get_users_owned_lists", input })
      const held = hold(account)
      const answer: XResult = {
        content: [
          {
            type: "text",
            text: JSON.stringify({
              data: held.lists.map((list) => ({
                id: list.id,
                name: list.name,
                ...(list.description === undefined ? {} : { description: list.description }),
                ...(list.isPrivate === undefined ? {} : { private: list.isPrivate }),
              })),
              meta: { result_count: held.lists.length },
            }),
          },
        ],
      }
      const page = listsPage("get_users_owned_lists", answer)
      bill({ account, tool: "get_users_owned_lists", units: [{ per: "list", count: page.lists_read }] })
      return page
    },
    async write(account: string, tool: string, input: Readonly<Record<string, unknown>>): Promise<XResult> {
      calls.push({ account, tool, input })
      const written = writeResult(accounts, account, tool, input, idOf)
      effects.push(written.effect)
      bill(written.bill)
      if (loseNext) {
        loseNext = false
        throw new ProviderError("UNAVAILABLE", "the connection closed after X accepted the write", "Read the status, then check whether the write happened before planning again.")
      }
      return written.result
    },
    async servers(): Promise<readonly ServerState[]> {
      return servers
    },
  }
}
