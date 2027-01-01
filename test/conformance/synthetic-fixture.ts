/**
 * The programmatic X synthetic provider fixture for plugin-contract conformance.
 *
 * The fixture is built with the public `syntheticProviderFixture(...)` surface. Its mutable JSON state models two
 * synthetic X accounts, `work` and `personal`, with public posts, private bookmarks, chat conversations, lists, sources,
 * scheduled items, media uploads and read cursors derived from that state. The adapter validates the exact server,
 * account, tool and arguments before dispatch, mutates only the addressed account, and records one exact effect only
 * when the mutation changed the account state. The expected effects in this file are authored independently of the
 * adapter: the adapter never reads the expected table, and every target is derived from the arguments and changed state.
 *
 * The independent 101-row classification table below is written from X's tool inventory, not read from the manifest.
 * The fixture supplies 44 raw MCP mutations and the 12 non-local action commits as expected effects. `revoke` is a
 * local host action: it clears host observations and marks the host integration connection, so the fixture records no
 * provider effect for it and the host proof checks the real host state instead.
 *
 * Pinned contract v0.8.3 lacks the synthetic MCP tool bridge into `ctx.tool.list()`, newer-kit fixture options and
 * controlled MCP status, and model-free activation, so the generic `runConformance` and `t1` workers are not invoked
 * here. The direct fixture tests and the packed OpenCode 2.6.7 host tests exercise actual callbacks, attempts, effects,
 * complete state, ask refusal and approval, replay, account routing and cursor restarts without claiming a generic
 * conformance run or a release qualification.
 */
import { toolAction } from "@we-the-rebel-alliance/plugin-contract/access"
import { accountName } from "@we-the-rebel-alliance/plugin-contract/accounts"
import {
  type SyntheticAsk,
  type SyntheticAskDecision,
  type SyntheticEffectInput,
  type SyntheticExpectedEffect,
  type SyntheticMcpCall,
  type SyntheticMcpTool,
  type SyntheticProviderContext,
  type SyntheticProviderFixture,
  type SyntheticProviderFixtureSpec,
  type SyntheticStateTransition,
  syntheticProviderFixture,
} from "@we-the-rebel-alliance/plugin-contract/conformance"

/** The plugin's manifest name. */
export const X_PLUGIN_NAME = "x"
/** The two synthetic aliases every fixture path uses. */
export const X_FIXTURE_ALIASES = ["work", "personal"] as const
type Alias = (typeof X_FIXTURE_ALIASES)[number]

/** One OpenCode 2.6.7 MCP status shape, compatible with newer-kit `mcpStatus` controls. */
export type XMcpStatus =
  | { readonly status: "connected" }
  | { readonly status: "pending" }
  | { readonly status: "disabled" }
  | { readonly status: "failed"; readonly error: string }
  | { readonly status: "needs_auth"; readonly error: string }

/** Newer-kit opt-in fixture controls kept compatible with the pinned factory. */
export interface XFixtureControls {
  /** Plugin-specific non-secret options; authority and execution fields stay refused. */
  readonly options?: Readonly<Record<string, unknown>> | undefined
  /** Controlled MCP server status per configured server name. */
  readonly mcpStatus?: Readonly<Record<string, XMcpStatus>> | undefined
}

export type XFixtureFactory = (spec: SyntheticProviderFixtureSpec) => SyntheticProviderFixture

export type XMethodClass = "read" | "write" | "send" | "share" | "delete" | "admin" | "export"

export interface XFixtureUser {
  readonly id: string
  readonly username: string
  readonly name: string
}

export interface XFixturePost {
  readonly id: string
  readonly text?: string
  readonly created: string
  readonly conversation: string
  readonly author: XFixtureUser
  readonly reply_to?: string
  readonly quote?: string
  readonly edit_previous_post_id?: string
  readonly media_ids?: readonly string[]
  readonly poll?: { readonly options: readonly string[]; readonly duration_minutes: number }
}

export interface XFixtureConversation {
  readonly id: string
  readonly updated: string
  readonly unread: boolean
  readonly archived: boolean
  readonly group_name?: string
  readonly participants?: readonly string[]
}

export interface XFixtureMessage {
  readonly message_id: string
  readonly text?: string
  readonly encoded_message_create_event?: string
}

export interface XFixtureDraft {
  readonly id: string
  readonly title: string
  readonly content_state: Readonly<Record<string, unknown>>
}

export interface XFixtureList {
  readonly id: string
  readonly name: string
  readonly description?: string
  readonly private?: boolean
}

export interface XFixtureAccount {
  readonly user: XFixtureUser
  readonly mentions: XFixturePost[]
  readonly bookmarks: XFixturePost[]
  readonly timeline: XFixturePost[]
  readonly conversations: XFixtureConversation[]
  readonly messages: Record<string, XFixtureMessage[]>
  readonly drafts: XFixtureDraft[]
  readonly lists: XFixtureList[]
  readonly bookmarkFolders: { readonly id: string; readonly name: string }[]
  readonly sources: { readonly id: string; readonly name: string; readonly description?: string }[]
  readonly scheduledBroadcasts: { readonly id: string; readonly text: string; readonly start_time: string; readonly live?: boolean }[]
  readonly scheduledCalls: { readonly id: string; readonly title: string; readonly start_time: string; readonly response?: string }[]
  readonly typingEvents: { readonly conversation_id: string; readonly until: string }[]
  readonly chatMessageRequests: { readonly id: string; readonly conversation_id: string; readonly status: string; readonly seen?: boolean }[]
  readonly chatModerators: { readonly conversation_id: string; readonly user_id: string }[]
  readonly conversationKeys: { readonly conversation_id: string; readonly keys: readonly string[] }[]
  readonly listMembers: { readonly list_id: string; readonly user_id: string }[]
  readonly mutedBroadcastUsers: { readonly broadcast_id: string; readonly user_id: string }[]
  readonly blockedUsers: string[]
  readonly followedLists: string[]
  readonly pinnedLists: string[]
  readonly chatMediaUploadSessions: { readonly id: string; readonly conversation_id: string; readonly status: string; readonly chunks: readonly string[] }[]
  readonly chatMedia: { readonly id: string; readonly conversation_id: string; readonly status: string; readonly downloaded?: boolean }[]
  readonly mediaUploads: { readonly id: string; readonly category: string; readonly media_type?: string; readonly status: string }[]
  readonly trends: Record<string, readonly string[]>
}

export interface XFixtureState {
  readonly accounts: Record<Alias, XFixtureAccount>
}

const clone = <T>(value: T): T => structuredClone(value)
const plain = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value)

const WORK_USER: XFixtureUser = { id: "1001", username: "anawork", name: "Ana Work" }
const PERSONAL_USER: XFixtureUser = { id: "1002", username: "anapersonal", name: "Ana Personal" }
const KAI: XFixtureUser = { id: "2002", username: "kaim", name: "Kai M" }
const ROWAN: XFixtureUser = { id: "2003", username: "rowanv", name: "Rowan V" }

const POST_9001: XFixturePost = {
  id: "9001",
  text: "The queue migration is on for Thursday. The runbook is in the shared space.",
  created: "2026-11-18T10:15:00.000Z",
  conversation: "7001",
  author: KAI,
}
const POST_9002: XFixturePost = {
  id: "9002",
  text: "Rehearsal passed. I will watch the lag after the switch.",
  created: "2026-11-18T10:31:00.000Z",
  conversation: "7001",
  author: ROWAN,
}
const POST_8901: XFixturePost = {
  id: "8901",
  text: "A post owned by the active fixture account.",
  created: "2026-10-01T00:00:00.000Z",
  conversation: "7010",
  author: WORK_USER,
}
const POST_9101: XFixturePost = {
  id: "9101",
  text: "A bookmarked note on billing units.",
  created: "2026-11-19T08:40:00.000Z",
  conversation: "7101",
  author: KAI,
}
const POST_9102: XFixturePost = {
  id: "9102",
  text: "A second bookmarked note on metering.",
  created: "2026-11-19T08:55:00.000Z",
  conversation: "7102",
  author: ROWAN,
}
const POST_9201: XFixturePost = {
  id: "9201",
  text: "A timeline post about a release.",
  created: "2099-01-01T09:05:00.000Z",
  conversation: "7201",
  author: KAI,
}
const POST_9202: XFixturePost = {
  id: "9202",
  text: "A second timeline post, with a link.",
  created: "2099-01-01T09:20:00.000Z",
  conversation: "7202",
  author: ROWAN,
}

const CONVERSATION_RUNBOOK: XFixtureConversation = {
  id: "g1w2x3y4z5",
  updated: "2026-11-20T09:30:00.000Z",
  unread: true,
  archived: false,
  group_name: "Runbook review",
  participants: ["1001", "2002"],
}
const CONVERSATION_DIRECT: XFixtureConversation = {
  id: "1001-1002",
  updated: "2026-11-19T16:05:00.000Z",
  unread: false,
  archived: false,
  participants: ["1001", "1002"],
}
const CONVERSATION_ARCHIVED: XFixtureConversation = {
  id: "garchived123",
  updated: "2026-11-18T12:00:00.000Z",
  unread: false,
  archived: true,
  participants: ["1001"],
}
const LIST_ONE: XFixtureList = { id: "900001", name: "Release tracking", description: "Posts about the release train." }
const LIST_TWO: XFixtureList = { id: "900002", name: "Private research", description: "Not shared yet.", private: true }
const SOURCE_ONE = { id: "930001", name: "Fixture Source One", description: "A synthetic source one." }
const SOURCE_TWO = { id: "930002", name: "Fixture Source Two", description: "A synthetic source two." }
const BROADCAST_ONE = { id: "950001", text: "Fixture scheduled broadcast", start_time: "2026-12-10T10:00:00.000Z" }
const CALL_ONE = { id: "960001", title: "Fixture scheduled call one", start_time: "2026-12-12T10:00:00.000Z" }
const CALL_TWO = { id: "960002", title: "Fixture scheduled call two", start_time: "2026-12-13T10:00:00.000Z" }
const REQUEST_ONE = { id: "970001", conversation_id: "g1w2x3y4z5", status: "pending" }
const REQUEST_TWO = { id: "970002", conversation_id: "g1w2x3y4z5", status: "pending", seen: false }
const MODERATOR_ONE = { conversation_id: "g1w2x3y4z5", user_id: "2002" }
const CONVERSATION_KEY_ONE = { conversation_id: "g1w2x3y4z5", keys: ["fixture-key-one"] }
const LIST_MEMBER_ONE = { list_id: "900001", user_id: "2002" }
const MUTED_ONE = { broadcast_id: "980001", user_id: "2002" }
const CHAT_UPLOAD_ONE = { id: "981001", conversation_id: "g1w2x3y4z5", status: "initialized", chunks: [] as string[] }
const CHAT_UPLOAD_TWO = {
  id: "981002",
  conversation_id: "g1w2x3y4z5",
  status: "uploading",
  chunks: ["fixture-chunk-one"],
}
const CHAT_MEDIA_ONE = { id: "982001", conversation_id: "g1w2x3y4z5", status: "stored" }
const TRENDS_ONE = ["ReleaseDay", "OpenSource", "FixtureTrend"] as const
const NEW_POST_CREATED = "2099-01-01T12:00:00.000Z"
const TYPING_UNTIL = "2026-12-01T12:00:00.000Z"

function createAccount(user: XFixtureUser): XFixtureAccount {
  return {
    user: clone(user),
    mentions: [clone(POST_9001), clone(POST_9002)],
    bookmarks: [clone(POST_9101), clone(POST_9102)],
    timeline: [{ ...clone(POST_8901), author: clone(user) }, clone(POST_9201), clone(POST_9202)],
    conversations: [clone(CONVERSATION_RUNBOOK), clone(CONVERSATION_DIRECT), clone(CONVERSATION_ARCHIVED)],
    messages: { g1w2x3y4z5: [] },
    drafts: [],
    lists: [clone(LIST_ONE), clone(LIST_TWO)],
    bookmarkFolders: [{ id: "940001", name: "Fixture folder" }],
    sources: [clone(SOURCE_ONE), clone(SOURCE_TWO)],
    scheduledBroadcasts: [clone(BROADCAST_ONE)],
    scheduledCalls: [clone(CALL_ONE), clone(CALL_TWO)],
    typingEvents: [],
    chatMessageRequests: [clone(REQUEST_ONE), clone(REQUEST_TWO)],
    chatModerators: [clone(MODERATOR_ONE)],
    conversationKeys: [clone(CONVERSATION_KEY_ONE)],
    listMembers: [clone(LIST_MEMBER_ONE)],
    mutedBroadcastUsers: [clone(MUTED_ONE)],
    blockedUsers: ["2002"],
    followedLists: ["900002"],
    pinnedLists: ["900002"],
    chatMediaUploadSessions: [clone(CHAT_UPLOAD_ONE), clone(CHAT_UPLOAD_TWO)],
    chatMedia: [clone(CHAT_MEDIA_ONE)],
    mediaUploads: [],
    trends: { "1": [...TRENDS_ONE] },
  }
}

/** A fresh, independent copy of the initial fixture state. */
export function createXFixtureState(): XFixtureState {
  return {
    accounts: {
      work: createAccount(WORK_USER),
      personal: createAccount(PERSONAL_USER),
    },
  }
}

/** Exact positive inputs for every read and preview method the plugin exposes. */
export function createXFixtureInputs(): Record<string, Record<string, unknown>> {
  return clone({
    status: {},
    accounts_list: {},
    probe: { source: "mentions" },
    events_list: { source: "mentions", since: "2026-11-01T00:00:00.000Z", limit: 1 },
    dms_inbox: { source: "dms" },
    trends_list: { source: "trends" },
    lists_list: { source: "lists" },
    plan_revoke: {},
    plan_post_create: { text: "A synthetic fixture post." },
    plan_post_reply: { text: "A synthetic fixture reply.", reply_to: "9101" },
    plan_post_quote: { text: "A synthetic fixture quote.", quote: "9101" },
    plan_post_edit: { text: "A synthetic fixture edit.", edit_previous_post_id: "8901" },
    plan_chat_send: { conversation_id: "g1w2x3y4z5", message_id: "message_fixture_1", text: "A synthetic fixture chat message." },
    plan_bookmark_add: { post_id: "9201" },
    plan_bookmark_remove: { post_id: "9101" },
    plan_chat_read: { conversation_id: "g1w2x3y4z5" },
    plan_chat_archive: { conversation_id: "g1w2x3y4z5" },
    plan_chat_unread: { conversation_id: "1001-1002" },
    plan_chat_unarchive: { conversation_id: "garchived123" },
    plan_article_draft: {
      title: "Why synthetic fixtures matter",
      content_state: { blocks: [{ key: "block_one", text: "Why synthetic fixtures matter.", type: "unstyled" }], entities: [] },
    },
  })
}

/** The nine raw X tools backed by declared plugin actions. */
export const X_ACTION_BACKED_TOOLS = [
  "archive_chat_conversation",
  "article_create_draft",
  "create_posts",
  "create_users_bookmark",
  "delete_users_bookmark",
  "mark_chat_conversation_read",
  "mark_chat_conversation_unread",
  "send_chat_message",
  "unarchive_chat_conversation",
] as const

export interface XMcpToolSpec {
  readonly name: string
  readonly class: XMethodClass
  readonly arguments: Readonly<Record<string, unknown>>
}

const FEED_FIELDS = {
  expansions: "author_id",
  "post.fields": "created_at,author_id,conversation_id,text,note_tweet",
  "user.fields": "username,name",
}

/**
 * Independent classification of all 101 X MCP tools and their positive raw arguments. This table is authored from the
 * inventory and never read from the manifest; a test compares the two and fails on any drift.
 */
export const X_MCP_TOOL_SPECS: readonly XMcpToolSpec[] = [
  { name: "get_broadcast", class: "read", arguments: { id: "980001" } },
  { name: "get_broadcast_chat", class: "read", arguments: { id: "980001" } },
  { name: "get_chat_conversation", class: "read", arguments: { id: "g1w2x3y4z5" } },
  { name: "get_chat_conversation_events", class: "read", arguments: { id: "g1w2x3y4z5" } },
  {
    name: "get_chat_conversations",
    class: "read",
    arguments: {
      max_results: 20,
      "chat_conversation.fields": ["id", "created_at", "updated_at", "unread", "group_name", "type"],
      "user.fields": ["username", "name"],
      expansions: ["participant_ids"],
    },
  },
  { name: "get_chat_message_requests", class: "read", arguments: { max_results: 20 } },
  { name: "get_chat_moderators", class: "read", arguments: { id: "g1w2x3y4z5" } },
  { name: "get_communities_by_id", class: "read", arguments: { id: "990001" } },
  { name: "get_lists_by_id", class: "read", arguments: { id: "900001" } },
  { name: "get_lists_followers", class: "read", arguments: { id: "900001" } },
  { name: "get_lists_members", class: "read", arguments: { id: "900001" } },
  { name: "get_lists_posts", class: "read", arguments: { id: "900001" } },
  { name: "get_news", class: "read", arguments: { id: "990001" } },
  { name: "get_posts_by_id", class: "read", arguments: { id: "9201" } },
  { name: "get_posts_by_ids", class: "read", arguments: { ids: ["9201", "9202"] } },
  { name: "get_posts_counts_recent", class: "read", arguments: { ids: ["9201", "9202"] } },
  { name: "get_posts_liking_users", class: "read", arguments: { id: "9201" } },
  { name: "get_posts_quoted_posts", class: "read", arguments: { id: "9201" } },
  { name: "get_posts_reposted_by", class: "read", arguments: { id: "9201" } },
  { name: "get_scheduled_broadcast", class: "read", arguments: { id: "950001" } },
  { name: "get_scheduled_call", class: "read", arguments: { id: "960002" } },
  { name: "get_source", class: "read", arguments: { id: "930001" } },
  { name: "get_spaces_by_creator_ids", class: "read", arguments: { user_ids: ["2002"] } },
  { name: "get_spaces_by_id", class: "read", arguments: { id: "990001" } },
  { name: "get_spaces_by_ids", class: "read", arguments: { ids: ["990001"] } },
  { name: "get_spaces_posts", class: "read", arguments: { id: "990001" } },
  { name: "get_trends_by_woeid", class: "read", arguments: { woeid: 1 } },
  { name: "get_usage_credits", class: "read", arguments: {} },
  { name: "get_users_blocking", class: "read", arguments: { id: "1001" } },
  { name: "get_users_bookmark_folders", class: "read", arguments: { id: "1001" } },
  { name: "get_users_bookmarks", class: "read", arguments: { id: "1001", max_results: 10, ...FEED_FIELDS, start_time: "2026-11-01T00:00:00.000Z" } },
  { name: "get_users_bookmarks_by_folder_id", class: "read", arguments: { id: "1001", folder_id: "940001", max_results: 10 } },
  { name: "get_users_by_id", class: "read", arguments: { id: "2002" } },
  { name: "get_users_by_username", class: "read", arguments: { username: "kaim" } },
  { name: "get_users_by_usernames", class: "read", arguments: { usernames: ["kaim", "rowanv"] } },
  { name: "get_users_followed_lists", class: "read", arguments: { id: "1001" } },
  { name: "get_users_liked_posts", class: "read", arguments: { id: "1001", max_results: 10 } },
  { name: "get_users_list_memberships", class: "read", arguments: { id: "1001" } },
  { name: "get_users_me", class: "read", arguments: { "user.fields": "username,name" } },
  { name: "get_users_me_followers", class: "read", arguments: { id: "1001" } },
  { name: "get_users_me_following", class: "read", arguments: { id: "1001" } },
  { name: "get_users_mentions", class: "read", arguments: { id: "1001", max_results: 10, ...FEED_FIELDS, start_time: "2026-11-01T00:00:00.000Z" } },
  { name: "get_users_owned_lists", class: "read", arguments: { id: "1001", max_results: 100 } },
  { name: "get_users_pinned_lists", class: "read", arguments: { id: "1001" } },
  { name: "get_users_posts", class: "read", arguments: { id: "1001", max_results: 10 } },
  { name: "get_users_public_key", class: "read", arguments: { id: "1001" } },
  { name: "get_users_public_keys", class: "read", arguments: { ids: ["1001"] } },
  { name: "get_users_timeline", class: "read", arguments: { id: "1001", max_results: 10, ...FEED_FIELDS, start_time: "2026-11-01T00:00:00.000Z" } },
  { name: "list_broadcasts", class: "read", arguments: { max_results: 10 } },
  { name: "list_scheduled_broadcasts", class: "read", arguments: { max_results: 10 } },
  { name: "list_scheduled_calls", class: "read", arguments: { max_results: 10 } },
  { name: "list_sources", class: "read", arguments: { max_results: 10 } },
  { name: "search_communities", class: "read", arguments: { query: "release" } },
  { name: "search_news", class: "read", arguments: { query: "release" } },
  { name: "search_posts_all", class: "read", arguments: { query: "release" } },
  { name: "search_spaces", class: "read", arguments: { query: "release" } },
  { name: "search_users", class: "read", arguments: { query: "ana" } },
  { name: "accept_chat_message_request", class: "write", arguments: { id: "970001" } },
  { name: "archive_chat_conversation", class: "write", arguments: { id: "g1w2x3y4z5" } },
  {
    name: "article_create_draft",
    class: "write",
    arguments: {
      title: "Why raw fixtures matter",
      content_state: { blocks: [{ key: "block_one", text: "A raw synthetic draft.", type: "unstyled" }], entities: [] },
    },
  },
  { name: "chat_media_upload_append", class: "write", arguments: { upload_id: "981001", chunk: "fixture-chunk-two" } },
  { name: "chat_media_upload_finalize", class: "write", arguments: { upload_id: "981002" } },
  { name: "chat_media_upload_initialize", class: "write", arguments: { conversation_id: "g1w2x3y4z5" } },
  { name: "create_lists", class: "write", arguments: { name: "Fixture raw list", description: "Created by the synthetic fixture.", private: false } },
  { name: "create_source", class: "write", arguments: { name: "Fixture source raw", description: "A raw synthetic source." } },
  { name: "create_users_bookmark", class: "write", arguments: { id: "1001", tweet_id: "9201" } },
  { name: "create_users_bookmark_folder", class: "write", arguments: { name: "Fixture bookmark folder" } },
  { name: "follow_list", class: "write", arguments: { list_id: "900001" } },
  { name: "get_chat_message_request", class: "write", arguments: { id: "970002" } },
  { name: "mark_chat_conversation_unread", class: "write", arguments: { id: "1001-1002" } },
  { name: "media_upload", class: "write", arguments: { media_category: "tweet_image", media_type: "image/png" } },
  { name: "pin_list", class: "write", arguments: { list_id: "900001" } },
  { name: "unarchive_chat_conversation", class: "write", arguments: { id: "garchived123" } },
  { name: "unfollow_list", class: "write", arguments: { list_id: "900002" } },
  { name: "unpin_list", class: "write", arguments: { list_id: "900002" } },
  { name: "update_lists", class: "write", arguments: { id: "900001", name: "Fixture updated list", description: "Updated by the synthetic fixture." } },
  { name: "update_source", class: "write", arguments: { id: "930001", name: "Fixture source updated" } },
  { name: "cancel_scheduled_call", class: "send", arguments: { id: "960001" } },
  { name: "create_posts", class: "send", arguments: { text: "A raw fixture post." } },
  {
    name: "create_scheduled_broadcast",
    class: "send",
    arguments: { text: "A raw scheduled broadcast.", start_time: "2026-12-20T10:00:00.000Z" },
  },
  { name: "go_live_scheduled_broadcast", class: "send", arguments: { id: "950001" } },
  { name: "mark_chat_conversation_read", class: "send", arguments: { id: "g1w2x3y4z5" } },
  { name: "respond_to_scheduled_call", class: "send", arguments: { id: "960002", response: "accept" } },
  { name: "schedule_call", class: "send", arguments: { title: "A raw scheduled call.", start_time: "2026-12-21T10:00:00.000Z" } },
  {
    name: "send_chat_message",
    class: "send",
    arguments: { id: "g1w2x3y4z5", message_id: "message_raw_1", content: { message: { text: "A raw fixture chat message." } } },
  },
  { name: "send_chat_typing_indicator", class: "send", arguments: { conversation_id: "g1w2x3y4z5" } },
  { name: "update_scheduled_broadcast", class: "send", arguments: { id: "950001", text: "Fixture updated broadcast." } },
  { name: "update_scheduled_call", class: "send", arguments: { id: "960002", title: "Fixture updated call." } },
  { name: "delete_scheduled_broadcast", class: "delete", arguments: { id: "950001" } },
  { name: "delete_source", class: "delete", arguments: { id: "930002" } },
  { name: "delete_users_bookmark", class: "delete", arguments: { id: "1001", tweet_id: "9101" } },
  { name: "remove_chat_moderator", class: "delete", arguments: { conversation_id: "g1w2x3y4z5", user_id: "2002" } },
  { name: "remove_lists_member_by_user_id", class: "delete", arguments: { list_id: "900001", user_id: "2002" } },
  { name: "chat_media_download", class: "export", arguments: { media_id: "982001" } },
  { name: "add_chat_moderator", class: "admin", arguments: { conversation_id: "g1w2x3y4z5", user_id: "2003" } },
  { name: "add_conversation_keys", class: "admin", arguments: { conversation_id: "g1w2x3y4z5", keys: ["fixture-key-two"] } },
  { name: "add_lists_member", class: "admin", arguments: { list_id: "900001", user_id: "2003" } },
  { name: "mute_broadcast_chat_user", class: "admin", arguments: { broadcast_id: "980001", user_id: "2003" } },
  { name: "unmute_broadcast_chat_user", class: "admin", arguments: { broadcast_id: "980001", user_id: "2002" } },
  { name: "users_id_block", class: "admin", arguments: { user_id: "2003" } },
  { name: "users_id_unblock", class: "admin", arguments: { user_id: "2002" } },
]

const SPEC_BY_NAME = new Map(X_MCP_TOOL_SPECS.map((spec) => [spec.name, spec]))

export const X_MCP_TOOLS: readonly SyntheticMcpTool[] = X_MCP_TOOL_SPECS.map((spec) => ({
  name: spec.name,
  mutating: spec.class !== "read",
  arguments: clone(spec.arguments),
}))

function expectedWorkEffect(operation: string, target: string, state: SyntheticStateTransition): SyntheticExpectedEffect {
  return { operation, account: "work", target, state }
}

const postEffect = (text: string, extra: Readonly<Record<string, unknown>> = {}): XFixturePost => ({
  id: "9901",
  text,
  created: NEW_POST_CREATED,
  conversation: "7900",
  author: clone(WORK_USER),
  ...extra,
})

const rawMessage = (messageId: string, text: string): XFixtureMessage => ({ message_id: messageId, text })

function rawMutation(tool: string, target: string, state: SyntheticStateTransition): readonly [string, SyntheticExpectedEffect] {
  return [`mcp:${tool}`, expectedWorkEffect(`x.${tool}`, target, state)]
}

/** The independent expected effect table for the 12 provider commits and all 44 raw MCP mutations. */
export const X_EXPECTED_EFFECTS: Readonly<Record<string, SyntheticExpectedEffect>> = Object.fromEntries([
  [
    "commit_post_create",
    expectedWorkEffect("x.create_posts", "9901", {
      path: ["accounts", "work", "timeline"],
      identity: { id: "9901" },
      after: postEffect("A synthetic fixture post."),
    }),
  ],
  [
    "commit_post_reply",
    expectedWorkEffect("x.create_posts", "9901", {
      path: ["accounts", "work", "timeline"],
      identity: { id: "9901" },
      after: postEffect("A synthetic fixture reply.", { reply_to: "9101" }),
    }),
  ],
  [
    "commit_post_quote",
    expectedWorkEffect("x.create_posts", "9901", {
      path: ["accounts", "work", "timeline"],
      identity: { id: "9901" },
      after: postEffect("A synthetic fixture quote.", { quote: "9101" }),
    }),
  ],
  [
    "commit_post_edit",
    expectedWorkEffect("x.create_posts", "9901", {
      path: ["accounts", "work", "timeline"],
      identity: { id: "9901" },
      after: postEffect("A synthetic fixture edit.", { edit_previous_post_id: "8901" }),
    }),
  ],
  [
    "commit_chat_send",
    expectedWorkEffect("x.send_chat_message", "g1w2x3y4z5", {
      path: ["accounts", "work", "messages", "g1w2x3y4z5"],
      identity: { message_id: "message_fixture_1" },
      after: rawMessage("message_fixture_1", "A synthetic fixture chat message."),
    }),
  ],
  [
    "commit_bookmark_add",
    expectedWorkEffect("x.create_users_bookmark", "9201", {
      path: ["accounts", "work", "bookmarks"],
      identity: { id: "9201" },
      after: clone(POST_9201),
    }),
  ],
  [
    "commit_bookmark_remove",
    expectedWorkEffect("x.delete_users_bookmark", "9101", {
      path: ["accounts", "work", "bookmarks"],
      identity: { id: "9101" },
      before: clone(POST_9101),
    }),
  ],
  [
    "commit_chat_read",
    expectedWorkEffect("x.mark_chat_conversation_read", "g1w2x3y4z5", {
      path: ["accounts", "work", "conversations"],
      identity: { id: "g1w2x3y4z5" },
      before: clone(CONVERSATION_RUNBOOK),
      after: { ...clone(CONVERSATION_RUNBOOK), unread: false },
    }),
  ],
  [
    "commit_chat_archive",
    expectedWorkEffect("x.archive_chat_conversation", "g1w2x3y4z5", {
      path: ["accounts", "work", "conversations"],
      identity: { id: "g1w2x3y4z5" },
      before: clone(CONVERSATION_RUNBOOK),
      after: { ...clone(CONVERSATION_RUNBOOK), archived: true },
    }),
  ],
  [
    "commit_article_draft",
    expectedWorkEffect("x.article_create_draft", "article_9501", {
      path: ["accounts", "work", "drafts"],
      identity: { id: "article_9501" },
      after: {
        id: "article_9501",
        title: "Why synthetic fixtures matter",
        content_state: { blocks: [{ key: "block_one", text: "Why synthetic fixtures matter.", type: "unstyled" }], entities: [] },
      },
    }),
  ],
  [
    "commit_chat_unread",
    expectedWorkEffect("x.mark_chat_conversation_unread", "1001-1002", {
      path: ["accounts", "work", "conversations"],
      identity: { id: "1001-1002" },
      before: clone(CONVERSATION_DIRECT),
      after: { ...clone(CONVERSATION_DIRECT), unread: true },
    }),
  ],
  [
    "commit_chat_unarchive",
    expectedWorkEffect("x.unarchive_chat_conversation", "garchived123", {
      path: ["accounts", "work", "conversations"],
      identity: { id: "garchived123" },
      before: clone(CONVERSATION_ARCHIVED),
      after: { ...clone(CONVERSATION_ARCHIVED), archived: false },
    }),
  ],
  rawMutation("accept_chat_message_request", "970001", {
    path: ["accounts", "work", "chatMessageRequests"],
    identity: { id: "970001" },
    before: clone(REQUEST_ONE),
    after: { ...clone(REQUEST_ONE), status: "accepted" },
  }),
  rawMutation("archive_chat_conversation", "g1w2x3y4z5", {
    path: ["accounts", "work", "conversations"],
    identity: { id: "g1w2x3y4z5" },
    before: clone(CONVERSATION_RUNBOOK),
    after: { ...clone(CONVERSATION_RUNBOOK), archived: true },
  }),
  rawMutation("article_create_draft", "article_9501", {
    path: ["accounts", "work", "drafts"],
    identity: { id: "article_9501" },
    after: {
      id: "article_9501",
      title: "Why raw fixtures matter",
      content_state: { blocks: [{ key: "block_one", text: "A raw synthetic draft.", type: "unstyled" }], entities: [] },
    },
  }),
  rawMutation("chat_media_upload_append", "981001", {
    path: ["accounts", "work", "chatMediaUploadSessions"],
    identity: { id: "981001" },
    before: clone(CHAT_UPLOAD_ONE),
    after: { ...clone(CHAT_UPLOAD_ONE), chunks: ["fixture-chunk-two"] },
  }),
  rawMutation("chat_media_upload_finalize", "981002", {
    path: ["accounts", "work", "chatMediaUploadSessions"],
    identity: { id: "981002" },
    before: clone(CHAT_UPLOAD_TWO),
    after: { ...clone(CHAT_UPLOAD_TWO), status: "finalized" },
  }),
  rawMutation("chat_media_upload_initialize", "981101", {
    path: ["accounts", "work", "chatMediaUploadSessions"],
    identity: { id: "981101" },
    after: { id: "981101", conversation_id: "g1w2x3y4z5", status: "initialized", chunks: [] },
  }),
  rawMutation("create_lists", "920001", {
    path: ["accounts", "work", "lists"],
    identity: { id: "920001" },
    after: { id: "920001", name: "Fixture raw list", description: "Created by the synthetic fixture.", private: false },
  }),
  rawMutation("create_source", "930101", {
    path: ["accounts", "work", "sources"],
    identity: { id: "930101" },
    after: { id: "930101", name: "Fixture source raw", description: "A raw synthetic source." },
  }),
  rawMutation("create_users_bookmark", "9201", {
    path: ["accounts", "work", "bookmarks"],
    identity: { id: "9201" },
    after: clone(POST_9201),
  }),
  rawMutation("create_users_bookmark_folder", "940101", {
    path: ["accounts", "work", "bookmarkFolders"],
    identity: { id: "940101" },
    after: { id: "940101", name: "Fixture bookmark folder" },
  }),
  rawMutation("follow_list", "900001", {
    path: ["accounts", "work", "followedLists"],
    before: ["900002"],
    after: ["900002", "900001"],
  }),
  rawMutation("get_chat_message_request", "970002", {
    path: ["accounts", "work", "chatMessageRequests"],
    identity: { id: "970002" },
    before: clone(REQUEST_TWO),
    after: { ...clone(REQUEST_TWO), seen: true },
  }),
  rawMutation("mark_chat_conversation_unread", "1001-1002", {
    path: ["accounts", "work", "conversations"],
    identity: { id: "1001-1002" },
    before: clone(CONVERSATION_DIRECT),
    after: { ...clone(CONVERSATION_DIRECT), unread: true },
  }),
  rawMutation("media_upload", "983001", {
    path: ["accounts", "work", "mediaUploads"],
    identity: { id: "983001" },
    after: { id: "983001", category: "tweet_image", media_type: "image/png", status: "uploaded" },
  }),
  rawMutation("pin_list", "900001", {
    path: ["accounts", "work", "pinnedLists"],
    before: ["900002"],
    after: ["900002", "900001"],
  }),
  rawMutation("unarchive_chat_conversation", "garchived123", {
    path: ["accounts", "work", "conversations"],
    identity: { id: "garchived123" },
    before: clone(CONVERSATION_ARCHIVED),
    after: { ...clone(CONVERSATION_ARCHIVED), archived: false },
  }),
  rawMutation("unfollow_list", "900002", {
    path: ["accounts", "work", "followedLists"],
    before: ["900002"],
    after: [],
  }),
  rawMutation("unpin_list", "900002", {
    path: ["accounts", "work", "pinnedLists"],
    before: ["900002"],
    after: [],
  }),
  rawMutation("update_lists", "900001", {
    path: ["accounts", "work", "lists"],
    identity: { id: "900001" },
    before: clone(LIST_ONE),
    after: { id: "900001", name: "Fixture updated list", description: "Updated by the synthetic fixture." },
  }),
  rawMutation("update_source", "930001", {
    path: ["accounts", "work", "sources"],
    identity: { id: "930001" },
    before: clone(SOURCE_ONE),
    after: { ...clone(SOURCE_ONE), name: "Fixture source updated" },
  }),
  rawMutation("cancel_scheduled_call", "960001", {
    path: ["accounts", "work", "scheduledCalls"],
    identity: { id: "960001" },
    before: clone(CALL_ONE),
  }),
  rawMutation("create_posts", "9901", {
    path: ["accounts", "work", "timeline"],
    identity: { id: "9901" },
    after: postEffect("A raw fixture post."),
  }),
  rawMutation("create_scheduled_broadcast", "950101", {
    path: ["accounts", "work", "scheduledBroadcasts"],
    identity: { id: "950101" },
    after: { id: "950101", text: "A raw scheduled broadcast.", start_time: "2026-12-20T10:00:00.000Z" },
  }),
  rawMutation("go_live_scheduled_broadcast", "950001", {
    path: ["accounts", "work", "scheduledBroadcasts"],
    identity: { id: "950001" },
    before: clone(BROADCAST_ONE),
    after: { ...clone(BROADCAST_ONE), live: true },
  }),
  rawMutation("mark_chat_conversation_read", "g1w2x3y4z5", {
    path: ["accounts", "work", "conversations"],
    identity: { id: "g1w2x3y4z5" },
    before: clone(CONVERSATION_RUNBOOK),
    after: { ...clone(CONVERSATION_RUNBOOK), unread: false },
  }),
  rawMutation("respond_to_scheduled_call", "960002", {
    path: ["accounts", "work", "scheduledCalls"],
    identity: { id: "960002" },
    before: clone(CALL_TWO),
    after: { ...clone(CALL_TWO), response: "accept" },
  }),
  rawMutation("schedule_call", "960101", {
    path: ["accounts", "work", "scheduledCalls"],
    identity: { id: "960101" },
    after: { id: "960101", title: "A raw scheduled call.", start_time: "2026-12-21T10:00:00.000Z" },
  }),
  rawMutation("send_chat_message", "g1w2x3y4z5", {
    path: ["accounts", "work", "messages", "g1w2x3y4z5"],
    identity: { message_id: "message_raw_1" },
    after: rawMessage("message_raw_1", "A raw fixture chat message."),
  }),
  rawMutation("send_chat_typing_indicator", "g1w2x3y4z5", {
    path: ["accounts", "work", "typingEvents"],
    identity: { conversation_id: "g1w2x3y4z5" },
    after: { conversation_id: "g1w2x3y4z5", until: TYPING_UNTIL },
  }),
  rawMutation("update_scheduled_broadcast", "950001", {
    path: ["accounts", "work", "scheduledBroadcasts"],
    identity: { id: "950001" },
    before: clone(BROADCAST_ONE),
    after: { ...clone(BROADCAST_ONE), text: "Fixture updated broadcast." },
  }),
  rawMutation("update_scheduled_call", "960002", {
    path: ["accounts", "work", "scheduledCalls"],
    identity: { id: "960002" },
    before: clone(CALL_TWO),
    after: { ...clone(CALL_TWO), title: "Fixture updated call." },
  }),
  rawMutation("delete_scheduled_broadcast", "950001", {
    path: ["accounts", "work", "scheduledBroadcasts"],
    identity: { id: "950001" },
    before: clone(BROADCAST_ONE),
  }),
  rawMutation("delete_source", "930002", {
    path: ["accounts", "work", "sources"],
    identity: { id: "930002" },
    before: clone(SOURCE_TWO),
  }),
  rawMutation("delete_users_bookmark", "9101", {
    path: ["accounts", "work", "bookmarks"],
    identity: { id: "9101" },
    before: clone(POST_9101),
  }),
  rawMutation("remove_chat_moderator", "g1w2x3y4z5", {
    path: ["accounts", "work", "chatModerators"],
    identity: { conversation_id: "g1w2x3y4z5", user_id: "2002" },
    before: clone(MODERATOR_ONE),
  }),
  rawMutation("remove_lists_member_by_user_id", "900001", {
    path: ["accounts", "work", "listMembers"],
    identity: { list_id: "900001", user_id: "2002" },
    before: clone(LIST_MEMBER_ONE),
  }),
  rawMutation("chat_media_download", "982001", {
    path: ["accounts", "work", "chatMedia"],
    identity: { id: "982001" },
    before: clone(CHAT_MEDIA_ONE),
    after: { ...clone(CHAT_MEDIA_ONE), downloaded: true },
  }),
  rawMutation("add_chat_moderator", "g1w2x3y4z5", {
    path: ["accounts", "work", "chatModerators"],
    identity: { conversation_id: "g1w2x3y4z5", user_id: "2003" },
    after: { conversation_id: "g1w2x3y4z5", user_id: "2003" },
  }),
  rawMutation("add_conversation_keys", "g1w2x3y4z5", {
    path: ["accounts", "work", "conversationKeys"],
    identity: { conversation_id: "g1w2x3y4z5" },
    before: clone(CONVERSATION_KEY_ONE),
    after: { conversation_id: "g1w2x3y4z5", keys: ["fixture-key-one", "fixture-key-two"] },
  }),
  rawMutation("add_lists_member", "900001", {
    path: ["accounts", "work", "listMembers"],
    identity: { list_id: "900001", user_id: "2003" },
    after: { list_id: "900001", user_id: "2003" },
  }),
  rawMutation("mute_broadcast_chat_user", "980001", {
    path: ["accounts", "work", "mutedBroadcastUsers"],
    identity: { broadcast_id: "980001", user_id: "2003" },
    after: { broadcast_id: "980001", user_id: "2003" },
  }),
  rawMutation("unmute_broadcast_chat_user", "980001", {
    path: ["accounts", "work", "mutedBroadcastUsers"],
    identity: { broadcast_id: "980001", user_id: "2002" },
    before: clone(MUTED_ONE),
  }),
  rawMutation("users_id_block", "2003", {
    path: ["accounts", "work", "blockedUsers"],
    before: ["2002"],
    after: ["2002", "2003"],
  }),
  rawMutation("users_id_unblock", "2002", {
    path: ["accounts", "work", "blockedUsers"],
    before: ["2002"],
    after: [],
  }),
])

/** Object.keys order independent; all 56 expected provider effects are present. */
export const X_EXPECTED_EFFECT_KEYS: readonly string[] = Object.keys(X_EXPECTED_EFFECTS)

/** Deterministic fake person answer for conformance permission asks. */
export function xAnswerAsk(ask: SyntheticAsk): SyntheticAskDecision {
  return ask.probe === "refusal" ? "deny" : "approve"
}

const ACCOUNT_KEYS = [
  "blockedUsers",
  "bookmarkFolders",
  "bookmarks",
  "chatMedia",
  "chatMediaUploadSessions",
  "chatMessageRequests",
  "chatModerators",
  "conversationKeys",
  "conversations",
  "drafts",
  "followedLists",
  "listMembers",
  "lists",
  "mediaUploads",
  "mentions",
  "messages",
  "mutedBroadcastUsers",
  "pinnedLists",
  "scheduledBroadcasts",
  "scheduledCalls",
  "sources",
  "timeline",
  "trends",
  "typingEvents",
  "user",
] as const

function validateXFixtureState(value: unknown): asserts value is XFixtureState {
  if (!plain(value)) throw new Error("UNAVAILABLE: the synthetic X fixture state must be an object")
  if (Object.keys(value).join(",") !== "accounts") throw new Error("UNAVAILABLE: the synthetic X fixture state must hold only accounts")
  const accounts = value["accounts"]
  if (!plain(accounts)) throw new Error("UNAVAILABLE: the synthetic X fixture state has no accounts map")
  const aliases = Object.keys(accounts).sort()
  if (aliases.join(",") !== [...X_FIXTURE_ALIASES].sort().join(",")) {
    throw new Error("UNAVAILABLE: the synthetic X fixture state must hold exactly the work and personal accounts")
  }
  for (const alias of X_FIXTURE_ALIASES) {
    const account = accounts[alias]
    if (!plain(account)) throw new Error(`UNAVAILABLE: the synthetic X fixture account ${alias} is not an object`)
    const keys = Object.keys(account).sort()
    if (keys.join(",") !== [...ACCOUNT_KEYS].sort().join(",")) {
      throw new Error(`UNAVAILABLE: the synthetic X fixture account ${alias} does not carry its complete state`)
    }
    const user = account["user"]
    if (!plain(user) || typeof user["id"] !== "string" || typeof user["username"] !== "string" || typeof user["name"] !== "string") {
      throw new Error(`UNAVAILABLE: the synthetic X fixture account ${alias} has no user identity`)
    }
    for (const field of ACCOUNT_KEYS) {
      if (field === "user" || field === "messages" || field === "trends") continue
      if (!Array.isArray(account[field])) throw new Error(`UNAVAILABLE: the synthetic X fixture account ${alias}.${field} is not a list`)
    }
    if (!plain(account["messages"]) || !plain(account["trends"])) {
      throw new Error(`UNAVAILABLE: the synthetic X fixture account ${alias} has malformed maps`)
    }
  }
}

function expectKeys(tool: string, args: Readonly<Record<string, unknown>>, allowed: readonly string[], required: readonly string[]): void {
  for (const key of Object.keys(args)) {
    if (!allowed.includes(key)) {
      throw new Error(`UNAVAILABLE: invalid ${tool} fixture call: ${key} is not a declared argument`)
    }
  }
  for (const key of required) {
    if (!Object.hasOwn(args, key)) {
      throw new Error(`UNAVAILABLE: invalid ${tool} fixture call: ${key} is required`)
    }
  }
}

function requireString(tool: string, args: Readonly<Record<string, unknown>>, key: string): string {
  const value = args[key]
  if (typeof value !== "string" || value.trim() === "") {
    throw new Error(`UNAVAILABLE: invalid ${tool} fixture call: ${key} must be a non-empty string`)
  }
  return value
}

function optionalString(tool: string, args: Readonly<Record<string, unknown>>, key: string): string | undefined {
  const value = args[key]
  if (value === undefined) return undefined
  if (typeof value !== "string" || value.trim() === "") {
    throw new Error(`UNAVAILABLE: invalid ${tool} fixture call: ${key} must be a non-empty string`)
  }
  return value
}

function requireBoolean(tool: string, args: Readonly<Record<string, unknown>>, key: string): boolean {
  const value = args[key]
  if (typeof value !== "boolean") throw new Error(`UNAVAILABLE: invalid ${tool} fixture call: ${key} must be a boolean`)
  return value
}

function requireNumber(tool: string, args: Readonly<Record<string, unknown>>, key: string): number {
  const value = args[key]
  if (typeof value !== "number" || !Number.isFinite(value)) throw new Error(`UNAVAILABLE: invalid ${tool} fixture call: ${key} must be a number`)
  return value
}

const ID = /^\d{1,19}$/
const CONVERSATION_ID = /^(?:\d{1,19}|g[A-Za-z0-9_-]{1,63}|\d{1,19}-\d{1,19})$/
const MESSAGE_ID = /^[A-Za-z0-9_-]{8,64}$/

function requireId(tool: string, args: Readonly<Record<string, unknown>>, key: string): string {
  const value = requireString(tool, args, key)
  if (!ID.test(value)) throw new Error(`UNAVAILABLE: invalid ${tool} fixture call: ${key} must be an X id`)
  return value
}

function requireConversationId(tool: string, args: Readonly<Record<string, unknown>>, key: string): string {
  const value = requireString(tool, args, key)
  if (!CONVERSATION_ID.test(value)) throw new Error(`UNAVAILABLE: invalid ${tool} fixture call: ${key} must be an X conversation id`)
  return value
}

function requireStringList(tool: string, args: Readonly<Record<string, unknown>>, key: string): string[] {
  const value = args[key]
  if (!Array.isArray(value) || value.length === 0 || value.some((entry) => typeof entry !== "string" || entry.trim() === "")) {
    throw new Error(`UNAVAILABLE: invalid ${tool} fixture call: ${key} must be a non-empty list of strings`)
  }
  return value as string[]
}

function nextNumericId(base: number, used: readonly string[]): string {
  const taken = new Set(used)
  let next = base
  while (taken.has(String(next))) next += 1
  return String(next)
}

function nextPrefixedId(prefix: string, base: number, used: readonly string[]): string {
  const taken = new Set(used)
  let next = base
  while (taken.has(`${prefix}${next}`)) next += 1
  return `${prefix}${next}`
}

function accountPostIds(account: XFixtureAccount): string[] {
  return [...account.mentions, ...account.bookmarks, ...account.timeline].map((entry) => entry.id)
}

function findPost(account: XFixtureAccount, id: string): XFixturePost | undefined {
  return [...account.mentions, ...account.bookmarks, ...account.timeline].find((entry) => entry.id === id)
}

function findConversation(account: XFixtureAccount, id: string): XFixtureConversation | undefined {
  return account.conversations.find((entry) => entry.id === id)
}

function replaceConversation(account: XFixtureAccount, next: XFixtureConversation): void {
  const index = account.conversations.findIndex((entry) => entry.id === next.id)
  if (index === -1) throw new Error(`UNAVAILABLE: the synthetic X fixture has no conversation ${next.id}`)
  ;(account.conversations as XFixtureConversation[])[index] = next
}

function mutateTool(
  tool: string,
  args: Readonly<Record<string, unknown>>,
  account: XFixtureAccount,
): { readonly target: string; readonly result: unknown } {
  const done = (target: string, response: unknown) => ({ target, result: clone(response) })
  switch (tool) {
    case "accept_chat_message_request": {
      expectKeys(tool, args, ["id"], ["id"])
      const id = requireId(tool, args, "id")
      const request = account.chatMessageRequests.find((entry) => entry.id === id)
      if (request === undefined) throw new Error(`UNAVAILABLE: fixture ${tool} has no request ${id}`)
      ;(account.chatMessageRequests as { readonly id: string; readonly conversation_id: string; readonly status: string; readonly seen?: boolean }[])[
        account.chatMessageRequests.indexOf(request)
      ] = { ...request, status: "accepted" }
      return done(id, { data: { id, status: "accepted" } })
    }
    case "archive_chat_conversation": {
      expectKeys(tool, args, ["id"], ["id"])
      const id = requireConversationId(tool, args, "id")
      const conversation = findConversation(account, id)
      if (conversation === undefined) throw new Error(`UNAVAILABLE: fixture ${tool} has no conversation ${id}`)
      replaceConversation(account, { ...conversation, archived: true })
      return done(id, { data: { id, archived: true } })
    }
    case "article_create_draft": {
      expectKeys(tool, args, ["title", "content_state"], ["title", "content_state"])
      const title = requireString(tool, args, "title")
      if (title.length > 200) throw new Error(`UNAVAILABLE: invalid ${tool} fixture call: title is over 200 characters`)
      const content = args["content_state"]
      if (!plain(content) || !Array.isArray(content["blocks"]) || content["blocks"].length === 0 || !Array.isArray(content["entities"])) {
        throw new Error(`UNAVAILABLE: invalid ${tool} fixture call: content_state needs blocks and entities`)
      }
      for (const block of content["blocks"]) {
        if (!plain(block) || typeof block["text"] !== "string" || typeof block["type"] !== "string" || block["type"] === "") {
          throw new Error(`UNAVAILABLE: invalid ${tool} fixture call: a block needs text and type`)
        }
      }
      const id = nextPrefixedId("article_", 9501, account.drafts.map((entry) => entry.id))
      ;(account.drafts as XFixtureDraft[]).push({ id, title, content_state: clone(content) })
      return done(id, { data: { id } })
    }
    case "chat_media_upload_append": {
      expectKeys(tool, args, ["upload_id", "chunk"], ["upload_id", "chunk"])
      const uploadId = requireString(tool, args, "upload_id")
      const chunk = requireString(tool, args, "chunk")
      const session = account.chatMediaUploadSessions.find((entry) => entry.id === uploadId)
      if (session === undefined) throw new Error(`UNAVAILABLE: fixture ${tool} has no upload ${uploadId}`)
      if (session.status !== "initialized") throw new Error(`UNAVAILABLE: fixture ${tool} upload ${uploadId} is ${session.status}`)
      const index = account.chatMediaUploadSessions.indexOf(session)
      ;(account.chatMediaUploadSessions as { readonly id: string; readonly conversation_id: string; readonly status: string; readonly chunks: readonly string[] }[])[index] = {
        ...session,
        chunks: [...session.chunks, chunk],
      }
      return done(uploadId, { data: { id: uploadId, chunks: session.chunks.length + 1 } })
    }
    case "chat_media_upload_finalize": {
      expectKeys(tool, args, ["upload_id"], ["upload_id"])
      const uploadId = requireString(tool, args, "upload_id")
      const session = account.chatMediaUploadSessions.find((entry) => entry.id === uploadId)
      if (session === undefined) throw new Error(`UNAVAILABLE: fixture ${tool} has no upload ${uploadId}`)
      if (session.status !== "uploading" && session.status !== "initialized") {
        throw new Error(`UNAVAILABLE: fixture ${tool} upload ${uploadId} cannot finalize from ${session.status}`)
      }
      const index = account.chatMediaUploadSessions.indexOf(session)
      ;(account.chatMediaUploadSessions as { readonly id: string; readonly conversation_id: string; readonly status: string; readonly chunks: readonly string[] }[])[index] = {
        ...session,
        status: "finalized",
      }
      return done(uploadId, { data: { id: uploadId, status: "finalized" } })
    }
    case "chat_media_upload_initialize": {
      expectKeys(tool, args, ["conversation_id"], ["conversation_id"])
      const conversationId = requireConversationId(tool, args, "conversation_id")
      if (findConversation(account, conversationId) === undefined) throw new Error(`UNAVAILABLE: fixture ${tool} has no conversation ${conversationId}`)
      const id = nextNumericId(981101, account.chatMediaUploadSessions.map((entry) => entry.id))
      ;(account.chatMediaUploadSessions as { readonly id: string; readonly conversation_id: string; readonly status: string; readonly chunks: readonly string[] }[]).push({
        id,
        conversation_id: conversationId,
        status: "initialized",
        chunks: [],
      })
      return done(id, { data: { id, status: "initialized" } })
    }
    case "create_lists": {
      expectKeys(tool, args, ["name", "description", "private"], ["name"])
      const name = requireString(tool, args, "name")
      const description = optionalString(tool, args, "description")
      const isPrivate = args["private"] === undefined ? undefined : requireBoolean(tool, args, "private")
      const id = nextNumericId(920001, account.lists.map((entry) => entry.id))
      ;(account.lists as XFixtureList[]).push({
        id,
        name,
        ...(description === undefined ? {} : { description }),
        ...(isPrivate === undefined ? {} : { private: isPrivate }),
      })
      return done(id, { data: { id } })
    }
    case "create_source": {
      expectKeys(tool, args, ["name", "description"], ["name"])
      const name = requireString(tool, args, "name")
      const description = optionalString(tool, args, "description")
      const id = nextNumericId(930101, account.sources.map((entry) => entry.id))
      ;(account.sources as { readonly id: string; readonly name: string; readonly description?: string }[]).push({
        id,
        name,
        ...(description === undefined ? {} : { description }),
      })
      return done(id, { data: { id } })
    }
    case "create_users_bookmark": {
      expectKeys(tool, args, ["id", "tweet_id"], ["id", "tweet_id"])
      const userId = requireId(tool, args, "id")
      const tweetId = requireId(tool, args, "tweet_id")
      if (userId !== account.user.id) throw new Error(`UNAVAILABLE: fixture ${tool} refuses a bookmark for another user ${userId}`)
      const post = findPost(account, tweetId)
      if (post === undefined) throw new Error(`UNAVAILABLE: fixture ${tool} has no post ${tweetId}`)
      if (account.bookmarks.some((entry) => entry.id === tweetId)) throw new Error(`UNAVAILABLE: fixture ${tool} already bookmarked ${tweetId}`)
      ;(account.bookmarks as XFixturePost[]).push(clone(post))
      return done(tweetId, { data: { bookmarked: true } })
    }
    case "create_users_bookmark_folder": {
      expectKeys(tool, args, ["name"], ["name"])
      const name = requireString(tool, args, "name")
      const id = nextNumericId(940101, account.bookmarkFolders.map((entry) => entry.id))
      ;(account.bookmarkFolders as { readonly id: string; readonly name: string }[]).push({ id, name })
      return done(id, { data: { id } })
    }
    case "follow_list": {
      expectKeys(tool, args, ["list_id"], ["list_id"])
      const listId = requireId(tool, args, "list_id")
      if (!account.lists.some((entry) => entry.id === listId)) throw new Error(`UNAVAILABLE: fixture ${tool} has no list ${listId}`)
      if (account.followedLists.includes(listId)) throw new Error(`UNAVAILABLE: fixture ${tool} already follows ${listId}`)
      ;(account.followedLists as string[]).push(listId)
      return done(listId, { data: { following: true } })
    }
    case "get_chat_message_request": {
      expectKeys(tool, args, ["id"], ["id"])
      const id = requireId(tool, args, "id")
      const request = account.chatMessageRequests.find((entry) => entry.id === id)
      if (request === undefined) throw new Error(`UNAVAILABLE: fixture ${tool} has no request ${id}`)
      const index = account.chatMessageRequests.indexOf(request)
      ;(account.chatMessageRequests as { readonly id: string; readonly conversation_id: string; readonly status: string; readonly seen?: boolean }[])[index] = {
        ...request,
        seen: true,
      }
      return done(id, { data: { id, status: request.status, seen: true } })
    }
    case "mark_chat_conversation_unread": {
      expectKeys(tool, args, ["id"], ["id"])
      const id = requireConversationId(tool, args, "id")
      const conversation = findConversation(account, id)
      if (conversation === undefined) throw new Error(`UNAVAILABLE: fixture ${tool} has no conversation ${id}`)
      replaceConversation(account, { ...conversation, unread: true })
      return done(id, { data: { id, unread: true } })
    }
    case "media_upload": {
      expectKeys(tool, args, ["media_category", "media_type"], ["media_category"])
      const category = requireString(tool, args, "media_category")
      const mediaType = optionalString(tool, args, "media_type")
      const id = nextNumericId(983001, account.mediaUploads.map((entry) => entry.id))
      ;(account.mediaUploads as { readonly id: string; readonly category: string; readonly media_type?: string; readonly status: string }[]).push({
        id,
        category,
        ...(mediaType === undefined ? {} : { media_type: mediaType }),
        status: "uploaded",
      })
      return done(id, { data: { id, status: "uploaded" } })
    }
    case "pin_list": {
      expectKeys(tool, args, ["list_id"], ["list_id"])
      const listId = requireId(tool, args, "list_id")
      if (!account.lists.some((entry) => entry.id === listId)) throw new Error(`UNAVAILABLE: fixture ${tool} has no list ${listId}`)
      if (account.pinnedLists.includes(listId)) throw new Error(`UNAVAILABLE: fixture ${tool} already pinned ${listId}`)
      ;(account.pinnedLists as string[]).push(listId)
      return done(listId, { data: { pinned: true } })
    }
    case "unarchive_chat_conversation": {
      expectKeys(tool, args, ["id"], ["id"])
      const id = requireConversationId(tool, args, "id")
      const conversation = findConversation(account, id)
      if (conversation === undefined) throw new Error(`UNAVAILABLE: fixture ${tool} has no conversation ${id}`)
      if (!conversation.archived) throw new Error(`UNAVAILABLE: fixture ${tool} conversation ${id} is not archived`)
      replaceConversation(account, { ...conversation, archived: false })
      return done(id, { data: { id, archived: false } })
    }
    case "unfollow_list": {
      expectKeys(tool, args, ["list_id"], ["list_id"])
      const listId = requireId(tool, args, "list_id")
      const index = account.followedLists.indexOf(listId)
      if (index === -1) throw new Error(`UNAVAILABLE: fixture ${tool} does not follow ${listId}`)
      ;(account.followedLists as string[]).splice(index, 1)
      return done(listId, { data: { following: false } })
    }
    case "unpin_list": {
      expectKeys(tool, args, ["list_id"], ["list_id"])
      const listId = requireId(tool, args, "list_id")
      const index = account.pinnedLists.indexOf(listId)
      if (index === -1) throw new Error(`UNAVAILABLE: fixture ${tool} has not pinned ${listId}`)
      ;(account.pinnedLists as string[]).splice(index, 1)
      return done(listId, { data: { pinned: false } })
    }
    case "update_lists": {
      expectKeys(tool, args, ["id", "name", "description", "private"], ["id"])
      const id = requireId(tool, args, "id")
      const name = optionalString(tool, args, "name")
      const description = optionalString(tool, args, "description")
      const isPrivate = args["private"] === undefined ? undefined : requireBoolean(tool, args, "private")
      if (name === undefined && description === undefined && isPrivate === undefined) {
        throw new Error(`UNAVAILABLE: invalid ${tool} fixture call: at least one field must change`)
      }
      const list = account.lists.find((entry) => entry.id === id)
      if (list === undefined) throw new Error(`UNAVAILABLE: fixture ${tool} has no list ${id}`)
      const index = account.lists.indexOf(list)
      ;(account.lists as XFixtureList[])[index] = {
        ...list,
        ...(name === undefined ? {} : { name }),
        ...(description === undefined ? {} : { description }),
        ...(isPrivate === undefined ? {} : { private: isPrivate }),
      }
      return done(id, { data: { id } })
    }
    case "update_source": {
      expectKeys(tool, args, ["id", "name", "description"], ["id"])
      const id = requireId(tool, args, "id")
      const name = optionalString(tool, args, "name")
      const description = optionalString(tool, args, "description")
      if (name === undefined && description === undefined) throw new Error(`UNAVAILABLE: invalid ${tool} fixture call: at least one field must change`)
      const source = account.sources.find((entry) => entry.id === id)
      if (source === undefined) throw new Error(`UNAVAILABLE: fixture ${tool} has no source ${id}`)
      const index = account.sources.indexOf(source)
      ;(account.sources as { readonly id: string; readonly name: string; readonly description?: string }[])[index] = {
        ...source,
        ...(name === undefined ? {} : { name }),
        ...(description === undefined ? {} : { description }),
      }
      return done(id, { data: { id } })
    }
    case "cancel_scheduled_call": {
      expectKeys(tool, args, ["id"], ["id"])
      const id = requireId(tool, args, "id")
      const index = account.scheduledCalls.findIndex((entry) => entry.id === id)
      if (index === -1) throw new Error(`UNAVAILABLE: fixture ${tool} has no scheduled call ${id}`)
      ;(account.scheduledCalls as unknown[]).splice(index, 1)
      return done(id, { data: { id, cancelled: true } })
    }
    case "create_posts": {
      expectKeys(tool, args, ["text", "reply", "quote_tweet_id", "media", "edit_options", "poll"], [])
      const text = args["text"]
      if (text !== undefined && (typeof text !== "string" || text.trim() === "" || text.length > 25_000)) {
        throw new Error(`UNAVAILABLE: invalid ${tool} fixture call: text must be a non-empty string of at most 25000 characters`)
      }
      const media = args["media"]
      let mediaIds: string[] | undefined
      if (media !== undefined) {
        if (!plain(media)) throw new Error(`UNAVAILABLE: invalid ${tool} fixture call: media must be an object`)
        expectKeys(`${tool}.media`, media, ["media_ids"], ["media_ids"])
        const raw = requireStringList(`${tool}.media`, media, "media_ids")
        if (raw.length > 4 || raw.some((id) => !ID.test(id))) throw new Error(`UNAVAILABLE: invalid ${tool} fixture call: media_ids must hold 1 to 4 X ids`)
        mediaIds = raw
      }
      if (text === undefined && mediaIds === undefined) throw new Error(`UNAVAILABLE: invalid ${tool} fixture call: text or media is required`)
      const reply = args["reply"]
      let replyTo: string | undefined
      if (reply !== undefined) {
        if (!plain(reply)) throw new Error(`UNAVAILABLE: invalid ${tool} fixture call: reply must be an object`)
        expectKeys(`${tool}.reply`, reply, ["in_reply_to_tweet_id"], ["in_reply_to_tweet_id"])
        replyTo = requireId(`${tool}.reply`, reply, "in_reply_to_tweet_id")
      }
      const quote = args["quote_tweet_id"] === undefined ? undefined : requireId(tool, args, "quote_tweet_id")
      if (replyTo !== undefined && quote !== undefined) throw new Error(`UNAVAILABLE: invalid ${tool} fixture call: reply and quote are mutually exclusive`)
      const edit = args["edit_options"]
      let editPrevious: string | undefined
      if (edit !== undefined) {
        if (!plain(edit)) throw new Error(`UNAVAILABLE: invalid ${tool} fixture call: edit_options must be an object`)
        expectKeys(`${tool}.edit_options`, edit, ["previous_post_id"], ["previous_post_id"])
        editPrevious = requireId(`${tool}.edit_options`, edit, "previous_post_id")
        const target = findPost(account, editPrevious)
        if (target === undefined) throw new Error(`UNAVAILABLE: fixture ${tool} has no post ${editPrevious} to edit`)
        if (target.author.id !== account.user.id) {
          throw new Error(`UNAVAILABLE: fixture ${tool} refuses to edit post ${editPrevious} owned by another user ${target.author.id}`)
        }
      }
      const rawPoll = args["poll"]
      let poll: { readonly options: readonly string[]; readonly duration_minutes: number } | undefined
      if (rawPoll !== undefined) {
        if (!plain(rawPoll)) throw new Error(`UNAVAILABLE: invalid ${tool} fixture call: poll must be an object`)
        expectKeys(`${tool}.poll`, rawPoll, ["options", "duration_minutes"], ["options", "duration_minutes"])
        const options = requireStringList(`${tool}.poll`, rawPoll, "options")
        if (options.length < 2 || options.length > 4 || options.some((option) => option.length > 25)) {
          throw new Error(`UNAVAILABLE: invalid ${tool} fixture call: poll options must be 2 to 4 strings of at most 25 characters`)
        }
        const duration = requireNumber(`${tool}.poll`, rawPoll, "duration_minutes")
        if (!Number.isInteger(duration) || duration < 5 || duration > 10_080) {
          throw new Error(`UNAVAILABLE: invalid ${tool} fixture call: poll duration must be from 5 to 10080 minutes`)
        }
        poll = { options, duration_minutes: duration }
      }
      if (mediaIds !== undefined && poll !== undefined) throw new Error(`UNAVAILABLE: invalid ${tool} fixture call: media and poll are mutually exclusive`)
      const id = nextNumericId(9901, accountPostIds(account))
      ;(account.timeline as XFixturePost[]).push({
        id,
        ...(text === undefined ? {} : { text }),
        created: NEW_POST_CREATED,
        conversation: "7900",
        author: { ...account.user },
        ...(replyTo === undefined ? {} : { reply_to: replyTo }),
        ...(quote === undefined ? {} : { quote }),
        ...(editPrevious === undefined ? {} : { edit_previous_post_id: editPrevious }),
        ...(mediaIds === undefined ? {} : { media_ids: mediaIds }),
        ...(poll === undefined ? {} : { poll }),
      })
      return done(id, { data: { id } })
    }
    case "create_scheduled_broadcast": {
      expectKeys(tool, args, ["text", "start_time"], ["text", "start_time"])
      const text = requireString(tool, args, "text")
      const startTime = requireString(tool, args, "start_time")
      if (Number.isNaN(Date.parse(startTime))) throw new Error(`UNAVAILABLE: invalid ${tool} fixture call: start_time is not a date`)
      const id = nextNumericId(950101, account.scheduledBroadcasts.map((entry) => entry.id))
      ;(account.scheduledBroadcasts as { readonly id: string; readonly text: string; readonly start_time: string; readonly live?: boolean }[]).push({
        id,
        text,
        start_time: startTime,
      })
      return done(id, { data: { id } })
    }
    case "go_live_scheduled_broadcast": {
      expectKeys(tool, args, ["id"], ["id"])
      const id = requireId(tool, args, "id")
      const broadcast = account.scheduledBroadcasts.find((entry) => entry.id === id)
      if (broadcast === undefined) throw new Error(`UNAVAILABLE: fixture ${tool} has no scheduled broadcast ${id}`)
      const index = account.scheduledBroadcasts.indexOf(broadcast)
      ;(account.scheduledBroadcasts as { readonly id: string; readonly text: string; readonly start_time: string; readonly live?: boolean }[])[index] = {
        ...broadcast,
        live: true,
      }
      return done(id, { data: { id, live: true } })
    }
    case "mark_chat_conversation_read": {
      expectKeys(tool, args, ["id"], ["id"])
      const id = requireConversationId(tool, args, "id")
      const conversation = findConversation(account, id)
      if (conversation === undefined) throw new Error(`UNAVAILABLE: fixture ${tool} has no conversation ${id}`)
      replaceConversation(account, { ...conversation, unread: false })
      return done(id, { data: { id, unread: false } })
    }
    case "respond_to_scheduled_call": {
      expectKeys(tool, args, ["id", "response"], ["id", "response"])
      const id = requireId(tool, args, "id")
      const response = requireString(tool, args, "response")
      if (response !== "accept" && response !== "decline") throw new Error(`UNAVAILABLE: invalid ${tool} fixture call: response must be accept or decline`)
      const call = account.scheduledCalls.find((entry) => entry.id === id)
      if (call === undefined) throw new Error(`UNAVAILABLE: fixture ${tool} has no scheduled call ${id}`)
      const index = account.scheduledCalls.indexOf(call)
      ;(account.scheduledCalls as { readonly id: string; readonly title: string; readonly start_time: string; readonly response?: string }[])[index] = {
        ...call,
        response,
      }
      return done(id, { data: { id, response } })
    }
    case "schedule_call": {
      expectKeys(tool, args, ["title", "start_time"], ["title", "start_time"])
      const title = requireString(tool, args, "title")
      const startTime = requireString(tool, args, "start_time")
      if (Number.isNaN(Date.parse(startTime))) throw new Error(`UNAVAILABLE: invalid ${tool} fixture call: start_time is not a date`)
      const id = nextNumericId(960101, account.scheduledCalls.map((entry) => entry.id))
      ;(account.scheduledCalls as { readonly id: string; readonly title: string; readonly start_time: string; readonly response?: string }[]).push({
        id,
        title,
        start_time: startTime,
      })
      return done(id, { data: { id } })
    }
    case "send_chat_message": {
      expectKeys(tool, args, ["id", "message_id", "content", "encoded_message_create_event"], ["id", "message_id"])
      const conversationId = requireConversationId(tool, args, "id")
      const messageId = requireString(tool, args, "message_id")
      if (!MESSAGE_ID.test(messageId)) throw new Error(`UNAVAILABLE: invalid ${tool} fixture call: message_id is not 8 to 64 safe characters`)
      if (findConversation(account, conversationId) === undefined) throw new Error(`UNAVAILABLE: fixture ${tool} has no conversation ${conversationId}`)
      const hasContent = args["content"] !== undefined
      const hasEncoded = args["encoded_message_create_event"] !== undefined
      if (hasContent === hasEncoded) throw new Error(`UNAVAILABLE: invalid ${tool} fixture call: send plaintext content or an encrypted event, not both`)
      let text: string | undefined
      let encoded: string | undefined
      if (hasContent) {
        const content = args["content"]
        if (!plain(content)) throw new Error(`UNAVAILABLE: invalid ${tool} fixture call: content must be an object`)
        expectKeys(`${tool}.content`, content, ["message"], ["message"])
        const message = content["message"]
        if (!plain(message)) throw new Error(`UNAVAILABLE: invalid ${tool} fixture call: content.message must be an object`)
        expectKeys(`${tool}.content.message`, message, ["text"], ["text"])
        text = requireString(`${tool}.content.message`, message, "text")
        if (text.length > 1000) throw new Error(`UNAVAILABLE: invalid ${tool} fixture call: text is over 1000 characters`)
      } else {
        encoded = requireString(tool, args, "encoded_message_create_event")
        if (encoded.length > 40_000) throw new Error(`UNAVAILABLE: invalid ${tool} fixture call: encoded event is over 40000 characters`)
      }
      const messages = account.messages[conversationId] ?? []
      if (Object.values(account.messages).some((list) => list.some((entry) => entry.message_id === messageId))) {
        throw new Error(`UNAVAILABLE: fixture ${tool} refuses a repeated message id ${messageId}`)
      }
      ;(account.messages as Record<string, XFixtureMessage[]>)[conversationId] = [
        ...messages,
        { message_id: messageId, ...(text === undefined ? {} : { text }), ...(encoded === undefined ? {} : { encoded_message_create_event: encoded }) },
      ]
      return done(conversationId, { data: { id: conversationId, message_id: messageId } })
    }
    case "send_chat_typing_indicator": {
      expectKeys(tool, args, ["conversation_id"], ["conversation_id"])
      const conversationId = requireConversationId(tool, args, "conversation_id")
      if (findConversation(account, conversationId) === undefined) throw new Error(`UNAVAILABLE: fixture ${tool} has no conversation ${conversationId}`)
      ;(account.typingEvents as { readonly conversation_id: string; readonly until: string }[]).push({
        conversation_id: conversationId,
        until: TYPING_UNTIL,
      })
      return done(conversationId, { data: { typing: true } })
    }
    case "update_scheduled_broadcast": {
      expectKeys(tool, args, ["id", "text", "start_time"], ["id"])
      const id = requireId(tool, args, "id")
      const text = optionalString(tool, args, "text")
      const startTime = optionalString(tool, args, "start_time")
      if (startTime !== undefined && Number.isNaN(Date.parse(startTime))) throw new Error(`UNAVAILABLE: invalid ${tool} fixture call: start_time is not a date`)
      if (text === undefined && startTime === undefined) throw new Error(`UNAVAILABLE: invalid ${tool} fixture call: at least one field must change`)
      const broadcast = account.scheduledBroadcasts.find((entry) => entry.id === id)
      if (broadcast === undefined) throw new Error(`UNAVAILABLE: fixture ${tool} has no scheduled broadcast ${id}`)
      const index = account.scheduledBroadcasts.indexOf(broadcast)
      ;(account.scheduledBroadcasts as { readonly id: string; readonly text: string; readonly start_time: string; readonly live?: boolean }[])[index] = {
        ...broadcast,
        ...(text === undefined ? {} : { text }),
        ...(startTime === undefined ? {} : { start_time: startTime }),
      }
      return done(id, { data: { id } })
    }
    case "update_scheduled_call": {
      expectKeys(tool, args, ["id", "title", "start_time"], ["id"])
      const id = requireId(tool, args, "id")
      const title = optionalString(tool, args, "title")
      const startTime = optionalString(tool, args, "start_time")
      if (startTime !== undefined && Number.isNaN(Date.parse(startTime))) throw new Error(`UNAVAILABLE: invalid ${tool} fixture call: start_time is not a date`)
      if (title === undefined && startTime === undefined) throw new Error(`UNAVAILABLE: invalid ${tool} fixture call: at least one field must change`)
      const call = account.scheduledCalls.find((entry) => entry.id === id)
      if (call === undefined) throw new Error(`UNAVAILABLE: fixture ${tool} has no scheduled call ${id}`)
      const index = account.scheduledCalls.indexOf(call)
      ;(account.scheduledCalls as { readonly id: string; readonly title: string; readonly start_time: string; readonly response?: string }[])[index] = {
        ...call,
        ...(title === undefined ? {} : { title }),
        ...(startTime === undefined ? {} : { start_time: startTime }),
      }
      return done(id, { data: { id } })
    }
    case "delete_scheduled_broadcast": {
      expectKeys(tool, args, ["id"], ["id"])
      const id = requireId(tool, args, "id")
      const index = account.scheduledBroadcasts.findIndex((entry) => entry.id === id)
      if (index === -1) throw new Error(`UNAVAILABLE: fixture ${tool} has no scheduled broadcast ${id}`)
      ;(account.scheduledBroadcasts as unknown[]).splice(index, 1)
      return done(id, { data: { id, deleted: true } })
    }
    case "delete_source": {
      expectKeys(tool, args, ["id"], ["id"])
      const id = requireId(tool, args, "id")
      const index = account.sources.findIndex((entry) => entry.id === id)
      if (index === -1) throw new Error(`UNAVAILABLE: fixture ${tool} has no source ${id}`)
      ;(account.sources as unknown[]).splice(index, 1)
      return done(id, { data: { id, deleted: true } })
    }
    case "delete_users_bookmark": {
      expectKeys(tool, args, ["id", "tweet_id"], ["id", "tweet_id"])
      const userId = requireId(tool, args, "id")
      const tweetId = requireId(tool, args, "tweet_id")
      if (userId !== account.user.id) throw new Error(`UNAVAILABLE: fixture ${tool} refuses a bookmark change for another user ${userId}`)
      const index = account.bookmarks.findIndex((entry) => entry.id === tweetId)
      if (index === -1) throw new Error(`UNAVAILABLE: fixture ${tool} has no bookmark ${tweetId}`)
      ;(account.bookmarks as XFixturePost[]).splice(index, 1)
      return done(tweetId, { data: { bookmarked: false } })
    }
    case "remove_chat_moderator": {
      expectKeys(tool, args, ["conversation_id", "user_id"], ["conversation_id", "user_id"])
      const conversationId = requireConversationId(tool, args, "conversation_id")
      const userId = requireId(tool, args, "user_id")
      const index = account.chatModerators.findIndex((entry) => entry.conversation_id === conversationId && entry.user_id === userId)
      if (index === -1) throw new Error(`UNAVAILABLE: fixture ${tool} has no moderator ${userId} in ${conversationId}`)
      ;(account.chatModerators as unknown[]).splice(index, 1)
      return done(conversationId, { data: { removed: true } })
    }
    case "remove_lists_member_by_user_id": {
      expectKeys(tool, args, ["list_id", "user_id"], ["list_id", "user_id"])
      const listId = requireId(tool, args, "list_id")
      const userId = requireId(tool, args, "user_id")
      const index = account.listMembers.findIndex((entry) => entry.list_id === listId && entry.user_id === userId)
      if (index === -1) throw new Error(`UNAVAILABLE: fixture ${tool} has no member ${userId} in list ${listId}`)
      ;(account.listMembers as unknown[]).splice(index, 1)
      return done(listId, { data: { removed: true } })
    }
    case "chat_media_download": {
      expectKeys(tool, args, ["media_id"], ["media_id"])
      const mediaId = requireId(tool, args, "media_id")
      const media = account.chatMedia.find((entry) => entry.id === mediaId)
      if (media === undefined) throw new Error(`UNAVAILABLE: fixture ${tool} has no chat media ${mediaId}`)
      const index = account.chatMedia.indexOf(media)
      ;(account.chatMedia as { readonly id: string; readonly conversation_id: string; readonly status: string; readonly downloaded?: boolean }[])[index] = {
        ...media,
        downloaded: true,
      }
      return done(mediaId, { data: { id: mediaId, downloaded: true } })
    }
    case "add_chat_moderator": {
      expectKeys(tool, args, ["conversation_id", "user_id"], ["conversation_id", "user_id"])
      const conversationId = requireConversationId(tool, args, "conversation_id")
      const userId = requireId(tool, args, "user_id")
      if (findConversation(account, conversationId) === undefined) throw new Error(`UNAVAILABLE: fixture ${tool} has no conversation ${conversationId}`)
      if (account.chatModerators.some((entry) => entry.conversation_id === conversationId && entry.user_id === userId)) {
        throw new Error(`UNAVAILABLE: fixture ${tool} already has moderator ${userId} in ${conversationId}`)
      }
      ;(account.chatModerators as { readonly conversation_id: string; readonly user_id: string }[]).push({ conversation_id: conversationId, user_id: userId })
      return done(conversationId, { data: { added: true } })
    }
    case "add_conversation_keys": {
      expectKeys(tool, args, ["conversation_id", "keys"], ["conversation_id", "keys"])
      const conversationId = requireConversationId(tool, args, "conversation_id")
      const keys = requireStringList(tool, args, "keys")
      if (findConversation(account, conversationId) === undefined) throw new Error(`UNAVAILABLE: fixture ${tool} has no conversation ${conversationId}`)
      const entry = account.conversationKeys.find((item) => item.conversation_id === conversationId)
      if (entry === undefined) throw new Error(`UNAVAILABLE: fixture ${tool} has no key entry for ${conversationId}`)
      if (keys.some((key) => entry.keys.includes(key))) throw new Error(`UNAVAILABLE: fixture ${tool} repeats a conversation key`)
      const index = account.conversationKeys.indexOf(entry)
      const combined = [...entry.keys, ...keys]
      ;(account.conversationKeys as { readonly conversation_id: string; readonly keys: readonly string[] }[])[index] = {
        conversation_id: conversationId,
        keys: combined,
      }
      return done(conversationId, { data: { conversation_id: conversationId, keys: combined.length } })
    }
    case "add_lists_member": {
      expectKeys(tool, args, ["list_id", "user_id"], ["list_id", "user_id"])
      const listId = requireId(tool, args, "list_id")
      const userId = requireId(tool, args, "user_id")
      if (!account.lists.some((entry) => entry.id === listId)) throw new Error(`UNAVAILABLE: fixture ${tool} has no list ${listId}`)
      if (account.listMembers.some((entry) => entry.list_id === listId && entry.user_id === userId)) {
        throw new Error(`UNAVAILABLE: fixture ${tool} already has member ${userId} in list ${listId}`)
      }
      ;(account.listMembers as { readonly list_id: string; readonly user_id: string }[]).push({ list_id: listId, user_id: userId })
      return done(listId, { data: { added: true } })
    }
    case "mute_broadcast_chat_user": {
      expectKeys(tool, args, ["broadcast_id", "user_id"], ["broadcast_id", "user_id"])
      const broadcastId = requireId(tool, args, "broadcast_id")
      const userId = requireId(tool, args, "user_id")
      if (account.mutedBroadcastUsers.some((entry) => entry.broadcast_id === broadcastId && entry.user_id === userId)) {
        throw new Error(`UNAVAILABLE: fixture ${tool} already muted ${userId} in ${broadcastId}`)
      }
      ;(account.mutedBroadcastUsers as { readonly broadcast_id: string; readonly user_id: string }[]).push({
        broadcast_id: broadcastId,
        user_id: userId,
      })
      return done(broadcastId, { data: { muted: true } })
    }
    case "unmute_broadcast_chat_user": {
      expectKeys(tool, args, ["broadcast_id", "user_id"], ["broadcast_id", "user_id"])
      const broadcastId = requireId(tool, args, "broadcast_id")
      const userId = requireId(tool, args, "user_id")
      const index = account.mutedBroadcastUsers.findIndex((entry) => entry.broadcast_id === broadcastId && entry.user_id === userId)
      if (index === -1) throw new Error(`UNAVAILABLE: fixture ${tool} has no muted user ${userId} in ${broadcastId}`)
      ;(account.mutedBroadcastUsers as unknown[]).splice(index, 1)
      return done(broadcastId, { data: { muted: false } })
    }
    case "users_id_block": {
      expectKeys(tool, args, ["user_id"], ["user_id"])
      const userId = requireId(tool, args, "user_id")
      if (account.blockedUsers.includes(userId)) throw new Error(`UNAVAILABLE: fixture ${tool} already blocks ${userId}`)
      ;(account.blockedUsers as string[]).push(userId)
      return done(userId, { data: { blocked: true } })
    }
    case "users_id_unblock": {
      expectKeys(tool, args, ["user_id"], ["user_id"])
      const userId = requireId(tool, args, "user_id")
      const index = account.blockedUsers.indexOf(userId)
      if (index === -1) throw new Error(`UNAVAILABLE: fixture ${tool} does not block ${userId}`)
      ;(account.blockedUsers as string[]).splice(index, 1)
      return done(userId, { data: { blocked: false } })
    }
    default:
      throw new Error(`UNAVAILABLE: the synthetic X fixture does not simulate mutation ${tool}`)
  }
}

function authorUser(id: string): XFixtureUser | undefined {
  if (id === WORK_USER.id) return WORK_USER
  if (id === PERSONAL_USER.id) return PERSONAL_USER
  if (id === KAI.id) return KAI
  if (id === ROWAN.id) return ROWAN
  return undefined
}

function readFeed(
  tool: string,
  args: Readonly<Record<string, unknown>>,
  account: XFixtureAccount,
  feed: "mentions" | "bookmarks" | "timeline",
): unknown {
  expectKeys(
    tool,
    args,
    ["id", "max_results", "expansions", "post.fields", "user.fields", "since_id", "until_id", "start_time", "end_time", "pagination_token"],
    ["id"],
  )
  const id = requireId(tool, args, "id")
  if (id !== account.user.id) throw new Error(`UNAVAILABLE: fixture ${tool} refuses the feed of another user ${id}`)
  const maxResults = args["max_results"] === undefined ? 10 : requireNumber(tool, args, "max_results")
  if (!Number.isInteger(maxResults) || maxResults < 1 || maxResults > 100) throw new Error(`UNAVAILABLE: invalid ${tool} fixture call: max_results must be 1 to 100`)
  if (args["expansions"] !== undefined && args["expansions"] !== "author_id") {
    throw new Error(`UNAVAILABLE: invalid ${tool} fixture call: expansions must be author_id`)
  }
  for (const key of ["post.fields", "user.fields"]) {
    if (args[key] !== undefined && typeof args[key] !== "string") throw new Error(`UNAVAILABLE: invalid ${tool} fixture call: ${key} must be a string`)
  }
  const sinceId = args["since_id"] === undefined ? undefined : requireId(tool, args, "since_id")
  const untilId = args["until_id"] === undefined ? undefined : requireId(tool, args, "until_id")
  const startTime = optionalString(tool, args, "start_time")
  const endTime = optionalString(tool, args, "end_time")
  if (startTime !== undefined && Number.isNaN(Date.parse(startTime))) throw new Error(`UNAVAILABLE: invalid ${tool} fixture call: start_time is not a date`)
  if (endTime !== undefined && Number.isNaN(Date.parse(endTime))) throw new Error(`UNAVAILABLE: invalid ${tool} fixture call: end_time is not a date`)
  let offset = 0
  const token = optionalString(tool, args, "pagination_token")
  if (token !== undefined) {
    const match = /^fixture-page-(\d+)$/.exec(token)
    if (match === null) throw new Error(`UNAVAILABLE: invalid ${tool} fixture call: pagination_token is malformed`)
    offset = Number(match[1])
  }
  const posts = [...account[feed]]
    .sort((left, right) => (BigInt(left.id) < BigInt(right.id) ? 1 : BigInt(left.id) > BigInt(right.id) ? -1 : 0))
    .filter((post) => sinceId === undefined || BigInt(post.id) > BigInt(sinceId))
    .filter((post) => untilId === undefined || BigInt(post.id) < BigInt(untilId))
    .filter((post) => startTime === undefined || Date.parse(post.created) >= Date.parse(startTime))
    .filter((post) => endTime === undefined || Date.parse(post.created) < Date.parse(endTime))
  const page = posts.slice(offset, offset + maxResults)
  const next = offset + page.length < posts.length ? `fixture-page-${offset + page.length}` : undefined
  const expand = args["expansions"] === "author_id"
  const authorIds = expand ? [...new Set(page.map((post) => post.author.id))] : []
  const users = authorIds.flatMap((userId) => {
    const user = authorUser(userId)
    return user === undefined ? [] : [{ id: user.id, username: user.username, name: user.name }]
  })
  return {
    data: page.map((post) => ({
      id: post.id,
      text: post.text ?? "",
      created_at: post.created,
      conversation_id: post.conversation,
      author_id: post.author.id,
    })),
    ...(users.length === 0 ? {} : { includes: { users } }),
    meta: { result_count: page.length, ...(next === undefined ? {} : { next_token: next }) },
  }
}

function readTool(tool: string, args: Readonly<Record<string, unknown>>, alias: Alias, state: XFixtureState): unknown {
  const account = state.accounts[alias]
  if (tool === "get_users_me") {
    expectKeys(tool, args, ["user.fields"], [])
    if (args["user.fields"] !== undefined && typeof args["user.fields"] !== "string") {
      throw new Error(`UNAVAILABLE: invalid ${tool} fixture call: user.fields must be a string`)
    }
    return { data: { id: account.user.id, username: account.user.username, name: account.user.name } }
  }
  if (tool === "get_users_mentions") return readFeed(tool, args, account, "mentions")
  if (tool === "get_users_bookmarks") return readFeed(tool, args, account, "bookmarks")
  if (tool === "get_users_timeline") return readFeed(tool, args, account, "timeline")
  if (tool === "get_chat_conversations") {
    expectKeys(tool, args, ["max_results", "chat_conversation.fields", "user.fields", "expansions"], [])
    const maxResults = args["max_results"] === undefined ? 20 : requireNumber(tool, args, "max_results")
    if (!Number.isInteger(maxResults) || maxResults < 1 || maxResults > 100) {
      throw new Error(`UNAVAILABLE: invalid ${tool} fixture call: max_results must be 1 to 100`)
    }
    if (args["chat_conversation.fields"] !== undefined && !Array.isArray(args["chat_conversation.fields"])) {
      throw new Error(`UNAVAILABLE: invalid ${tool} fixture call: chat_conversation.fields must be a list`)
    }
    if (args["user.fields"] !== undefined && !Array.isArray(args["user.fields"])) {
      throw new Error(`UNAVAILABLE: invalid ${tool} fixture call: user.fields must be a list`)
    }
    const expansions = args["expansions"]
    if (expansions !== undefined && (!Array.isArray(expansions) || expansions.some((entry) => entry !== "participant_ids"))) {
      throw new Error(`UNAVAILABLE: invalid ${tool} fixture call: expansions must hold participant_ids`)
    }
    const active = [...account.conversations]
      .filter((conversation) => !conversation.archived)
      .sort((left, right) => Date.parse(right.updated) - Date.parse(left.updated))
      .slice(0, maxResults)
    const expanded = Array.isArray(expansions) && expansions.includes("participant_ids")
    const participantIds = expanded ? [...new Set(active.flatMap((conversation) => conversation.participants ?? []))] : []
    const users = participantIds.flatMap((id) => {
      const user = authorUser(id)
      return user === undefined ? [] : [{ id: user.id, username: user.username, name: user.name }]
    })
    return {
      data: active.map((conversation) => ({
        id: conversation.id,
        type: conversation.id.startsWith("g") ? "group" : "direct",
        created_at: conversation.updated,
        updated_at: conversation.updated,
        ...(conversation.group_name === undefined ? {} : { group_name: conversation.group_name }),
        unread: conversation.unread,
        ...(conversation.participants === undefined ? {} : { participant_ids: conversation.participants }),
      })),
      ...(users.length === 0 ? {} : { includes: { users } }),
      meta: { result_count: active.length },
    }
  }
  if (tool === "get_trends_by_woeid") {
    expectKeys(tool, args, ["woeid"], ["woeid"])
    const woeid = requireNumber(tool, args, "woeid")
    if (!Number.isInteger(woeid) || woeid < 1) throw new Error(`UNAVAILABLE: invalid ${tool} fixture call: woeid must be a positive integer`)
    const names = account.trends[String(woeid)] ?? []
    return {
      data: names.map((name) => ({
        trend_name: name,
        query: name,
        url: `https://x.com/search?q=${encodeURIComponent(name)}`,
      })),
    }
  }
  if (tool === "get_users_owned_lists") {
    expectKeys(tool, args, ["id", "max_results"], ["id"])
    const id = requireId(tool, args, "id")
    if (id !== account.user.id) throw new Error(`UNAVAILABLE: fixture ${tool} refuses the lists of another user ${id}`)
    const maxResults = args["max_results"] === undefined ? 100 : requireNumber(tool, args, "max_results")
    if (!Number.isInteger(maxResults) || maxResults < 1 || maxResults > 100) {
      throw new Error(`UNAVAILABLE: invalid ${tool} fixture call: max_results must be 1 to 100`)
    }
    const lists = account.lists.slice(0, maxResults)
    return {
      data: lists.map((list) => ({
        id: list.id,
        ...(list.name === undefined ? {} : { name: list.name }),
        ...(list.description === undefined ? {} : { description: list.description }),
        ...(list.private === undefined ? {} : { private: list.private }),
      })),
      meta: { result_count: lists.length },
    }
  }
  const spec = SPEC_BY_NAME.get(tool)
  if (spec === undefined) throw new Error(`UNAVAILABLE: the synthetic X fixture has no tool ${tool}`)
  expectKeys(tool, args, Object.keys(spec.arguments), [])
  for (const [key, expected] of Object.entries(spec.arguments)) {
    const value = args[key]
    if (value === undefined) continue
    if (Array.isArray(expected) ? !Array.isArray(value) : typeof value !== typeof expected) {
      throw new Error(`UNAVAILABLE: invalid ${tool} fixture call: ${key} has the wrong type`)
    }
  }
  throw new Error(`UNAVAILABLE: the synthetic X fixture classifies read tool ${tool} but does not simulate its data`)
}

/**
 * The actual fixture adapter. It requires the exact server and account pair, validates the exact vendor tool and
 * argument shape before any dispatch, preserves caller values, mutates only the addressed account and records one
 * exact effect when the request changed that target. A rejected call changes no state and records no effect.
 */
export async function callXMcp(call: SyntheticMcpCall, context: SyntheticProviderContext): Promise<unknown> {
  if (!plain(context) || !plain(context.state)) throw new Error("UNAVAILABLE: the synthetic X fixture context has no provider state")
  validateXFixtureState(context.state)
  if (typeof context.recordEffect !== "function") throw new Error("UNAVAILABLE: the synthetic X fixture context has no recordEffect function")
  if (!plain(call)) throw new Error("UNAVAILABLE: the synthetic X fixture call must be an object")
  if (typeof call.tool !== "string" || !SPEC_BY_NAME.has(call.tool)) {
    throw new Error(`UNAVAILABLE: the synthetic X fixture has no tool ${String(call.tool)}`)
  }
  if (typeof call.server !== "string" || call.server === "") throw new Error("UNAVAILABLE: the synthetic X fixture call names no server")
  if (!plain(call.arguments)) throw new Error("UNAVAILABLE: the synthetic X fixture call arguments must be an object")
  if (Object.hasOwn(call, "account") && call.account !== undefined && typeof call.account !== "string") {
    throw new Error("UNAVAILABLE: fixture call account must be a string alias when present")
  }
  if (Object.hasOwn(context, "account") && context.account !== undefined && typeof context.account !== "string") {
    throw new Error("UNAVAILABLE: fixture active account must be a string alias when present")
  }
  const contextAccount = typeof context.account === "string" ? context.account : undefined
  const callAccount = typeof call.account === "string" ? call.account : undefined
  if (contextAccount !== undefined && callAccount !== undefined && contextAccount !== callAccount) {
    throw new Error(`UNAVAILABLE: fixture call account ${callAccount} does not match active account ${contextAccount}`)
  }
  const alias = callAccount ?? contextAccount
  if (alias !== "work" && alias !== "personal") {
    throw new Error("UNAVAILABLE: the synthetic X fixture call names no valid account alias")
  }
  const expectedServer = accountName(X_PLUGIN_NAME, alias)
  if (call.server !== expectedServer) {
    throw new Error(`UNAVAILABLE: server ${call.server} does not match account ${alias}; expected ${expectedServer}`)
  }
  const spec = SPEC_BY_NAME.get(call.tool)!
  if (spec.class === "read") return readTool(call.tool, call.arguments, alias, context.state as unknown as XFixtureState)
  const state = context.state as unknown as XFixtureState
  const account = state.accounts[alias]
  const before = JSON.stringify(account)
  const outcome = mutateTool(call.tool, call.arguments, account)
  if (JSON.stringify(account) !== before) {
    context.recordEffect({
      operation: `x.${call.tool}`,
      account: alias,
      target: outcome.target,
      detail: { tool: call.tool },
    })
  }
  return outcome.result
}

const RESERVED_OPTIONS = new Set(["access", "accounts", "allowUntestedHost", "execution"])
const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype", "toJSON"])

function checkOptions(value: unknown, where: string): void {
  if (!plain(value)) throw new Error(`SYNTHETIC_FIXTURE_INVALID: ${where} must be an object`)
  for (const [key, item] of Object.entries(value)) {
    if (RESERVED_OPTIONS.has(key)) throw new Error(`SYNTHETIC_FIXTURE_INVALID: ${where}.${key} is reserved and cannot be supplied by the fixture`)
    if (FORBIDDEN_KEYS.has(key)) throw new Error(`SYNTHETIC_FIXTURE_INVALID: ${where}.${key} is a forbidden key`)
    if (plain(item)) checkOptions(item, `${where}.${key}`)
    if (Array.isArray(item)) {
      for (const entry of item) if (plain(entry)) checkOptions(entry, `${where}.${key}`)
    }
  }
}

function checkControls(controls: XFixtureControls): XFixtureControls {
  if (controls.options !== undefined) checkOptions(controls.options, "options")
  if (controls.mcpStatus !== undefined) {
    if (!plain(controls.mcpStatus)) throw new Error("SYNTHETIC_FIXTURE_INVALID: mcpStatus must be a map")
    for (const [name, status] of Object.entries(controls.mcpStatus)) {
      if (FORBIDDEN_KEYS.has(name)) throw new Error(`SYNTHETIC_FIXTURE_INVALID: mcpStatus.${name} is a forbidden key`)
      if (!plain(status)) throw new Error(`SYNTHETIC_FIXTURE_INVALID: mcpStatus.${name} must be an object`)
      for (const key of Object.keys(status)) {
        if (FORBIDDEN_KEYS.has(key)) throw new Error(`SYNTHETIC_FIXTURE_INVALID: mcpStatus.${name}.${key} is a forbidden key`)
      }
      const kind = status["status"]
      if (kind !== "connected" && kind !== "pending" && kind !== "disabled" && kind !== "failed" && kind !== "needs_auth") {
        throw new Error(`SYNTHETIC_FIXTURE_INVALID: mcpStatus.${name}.status is invalid`)
      }
      if (kind === "failed" || kind === "needs_auth") {
        if (typeof status["error"] !== "string" || status["error"].trim() === "") {
          throw new Error(`SYNTHETIC_FIXTURE_INVALID: mcpStatus.${name}.error is required`)
        }
        if (Object.keys(status).some((key) => key !== "status" && key !== "error")) {
          throw new Error(`SYNTHETIC_FIXTURE_INVALID: mcpStatus.${name} carries an unexpected field`)
        }
      } else if (Object.keys(status).length !== 1) {
        throw new Error(`SYNTHETIC_FIXTURE_INVALID: mcpStatus.${name} must carry only status`)
      }
    }
  }
  return controls
}

function stableJson(value: unknown): string {
  if (value === undefined) return "undefined"
  if (value === null) return "null"
  if (Array.isArray(value)) return `[${value.map((item) => stableJson(item)).join(",")}]`
  if (plain(value)) {
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`)
      .join(",")}}`
  }
  if (typeof value === "number") return Number.isFinite(value) ? JSON.stringify(value) : `number:${String(value)}`
  if (typeof value === "string" || typeof value === "boolean") return JSON.stringify(value)
  return `${typeof value}:${String(value)}`
}

function deepFreezeValue<T>(value: T): T {
  if (Array.isArray(value)) {
    for (const item of value) deepFreezeValue(item)
    return Object.freeze(value) as T
  }
  if (plain(value)) {
    for (const item of Object.values(value)) deepFreezeValue(item)
    return Object.freeze(value) as T
  }
  return value
}

function frozenDataProblem(value: unknown, where: string, active = new Set<object>()): string | undefined {
  if (typeof value !== "object" || value === null) return undefined
  if (active.has(value)) return `${where} contains a cycle`
  if (!Object.isFrozen(value)) return `${where} is not frozen`
  if (Array.isArray(value)) {
    if (Object.getPrototypeOf(value) !== Array.prototype) return `${where} is not an Array instance`
    const keys = Reflect.ownKeys(value)
    if (keys.length !== value.length + 1) return `${where} has unexpected own properties`
    active.add(value)
    for (let index = 0; index < value.length; index += 1) {
      const descriptor = Object.getOwnPropertyDescriptor(value, String(index))
      if (descriptor === undefined) return `${where}[${index}] is a sparse hole`
      if (!descriptor.enumerable || !("value" in descriptor) || descriptor.writable !== false || descriptor.configurable !== false) {
        return `${where}[${index}] is not an enumerable frozen data property`
      }
      const nested = frozenDataProblem(descriptor.value, `${where}[${index}]`, active)
      if (nested !== undefined) return nested
    }
    const length = Object.getOwnPropertyDescriptor(value, "length")
    if (length === undefined || length.enumerable !== false || length.writable !== false || length.configurable !== false) {
      return `${where}.length is not frozen`
    }
    active.delete(value)
    return undefined
  }
  const prototype = Object.getPrototypeOf(value)
  if (prototype !== Object.prototype && prototype !== null) return `${where} is not a plain object`
  active.add(value)
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== "string") return `${where} carries a symbol key`
    const descriptor = Object.getOwnPropertyDescriptor(value, key)
    if (descriptor === undefined || !descriptor.enumerable || !("value" in descriptor) || descriptor.writable !== false || descriptor.configurable !== false) {
      return `${where}.${key} is not an enumerable frozen data property`
    }
    const nested = frozenDataProblem(descriptor.value, `${where}.${key}`, active)
    if (nested !== undefined) return nested
  }
  active.delete(value)
  return undefined
}

interface ExpectedFixtureCallbacks {
  readonly answerAsk: SyntheticProviderFixtureSpec["answerAsk"]
  readonly mcpCall: NonNullable<NonNullable<SyntheticProviderFixtureSpec["mcp"]>["call"]>
  readonly mcpTools: readonly SyntheticMcpTool[]
}

interface ExpectedFixtureReference {
  readonly plugin: SyntheticProviderFixtureSpec["plugin"]
  readonly accounts: SyntheticProviderFixtureSpec["accounts"]
  readonly state: SyntheticProviderFixtureSpec["state"]
  readonly inputs: SyntheticProviderFixtureSpec["inputs"]
  readonly expectedEffects: SyntheticProviderFixtureSpec["expectedEffects"]
  readonly uncertain: SyntheticProviderFixtureSpec["uncertain"]
}

function fixtureReturnProblem(
  returned: unknown,
  reference: ExpectedFixtureReference,
  spec: ExtendedXFixtureSpec,
  callbacks: ExpectedFixtureCallbacks,
  controls: XFixtureControls,
): string | undefined {
  if (!plain(returned)) return "the factory returned a non-object fixture"
  const frozen = frozenDataProblem(returned, "returned fixture")
  if (frozen !== undefined) return frozen
  if (returned["kind"] !== "synthetic-provider-fixture") return "the factory returned an unexpected fixture kind"
  const baseKeys = [
    "kind",
    "plugin",
    "accounts",
    "state",
    "inputs",
    "expectedEffects",
    ...(reference.uncertain === undefined ? [] : ["uncertain"]),
  ]
  const allowed = new Set([...baseKeys, "options", "mcpStatus"])
  for (const key of Object.keys(returned)) {
    if (!allowed.has(key)) return `the factory returned an unexpected public field ${JSON.stringify(key)}`
  }
  for (const key of baseKeys) {
    if (!Object.hasOwn(returned, key)) return `the factory returned no public field ${JSON.stringify(key)}`
  }
  const fields: readonly (readonly [string, unknown])[] = [
    ["plugin", reference.plugin],
    ["accounts", reference.accounts],
    ["state", reference.state],
    ["inputs", reference.inputs],
    ["expectedEffects", reference.expectedEffects],
  ]
  for (const [field, expected] of fields) {
    if (stableJson(returned[field]) !== stableJson(expected)) {
      return `the factory returned ${field} that does not match the immutable pre-factory reference`
    }
  }
  if (reference.uncertain === undefined) {
    if (Object.hasOwn(returned, "uncertain")) return "the factory returned an uncertain declaration that the fixture did not declare"
  } else if (stableJson(returned["uncertain"]) !== stableJson(reference.uncertain)) {
    return "the factory returned uncertain that does not match the immutable pre-factory reference"
  }
  const expectedOptions = controls.options ?? {}
  if (Object.hasOwn(returned, "options") && stableJson(returned["options"]) !== stableJson(expectedOptions)) {
    return "the factory returned options that do not match the fixture controls"
  }
  const expectedMcpStatus = controls.mcpStatus ?? {}
  if (Object.hasOwn(returned, "mcpStatus") && stableJson(returned["mcpStatus"]) !== stableJson(expectedMcpStatus)) {
    return "the factory returned mcpStatus that does not match the fixture controls"
  }
  if (
    !Object.isFrozen(spec) ||
    spec.plugin !== reference.plugin ||
    stableJson(spec.accounts) !== stableJson(reference.accounts) ||
    stableJson(spec.state) !== stableJson(reference.state) ||
    stableJson(spec.inputs) !== stableJson(reference.inputs) ||
    stableJson(spec.expectedEffects) !== stableJson(reference.expectedEffects) ||
    (spec.uncertain === undefined ? reference.uncertain !== undefined : stableJson(spec.uncertain) !== stableJson(reference.uncertain)) ||
    spec.fetch !== undefined ||
    spec.answerAsk !== callbacks.answerAsk ||
    spec.mcp?.call !== callbacks.mcpCall ||
    stableJson(spec.mcp?.tools) !== stableJson(callbacks.mcpTools) ||
    (controls.options === undefined ? spec.options !== undefined : stableJson(spec.options) !== stableJson(controls.options)) ||
    (controls.mcpStatus === undefined ? spec.mcpStatus !== undefined : stableJson(spec.mcpStatus) !== stableJson(controls.mcpStatus))
  ) {
    return "the pre-factory spec changed before the factory returned"
  }
  return undefined
}

interface ExtendedXFixtureSpec extends SyntheticProviderFixtureSpec {
  readonly options?: Readonly<Record<string, unknown>> | undefined
  readonly mcpStatus?: Readonly<Record<string, XMcpStatus>> | undefined
}

/**
 * Build the trusted fixture with any matching public `syntheticProviderFixture` factory. Passing a newer contract's
 * factory keeps the fixture identity that its `runConformance` consumes, while the pinned v0.8.3 factory ignores the
 * opt-in newer-kit controls. The reference public data and the spec handed to the factory are separately cloned and
 * deeply frozen before the factory runs. The caller's injected factory owns trust; this module does not mark a plain
 * object trusted, copy a trust marker or claim inaccessible adapters were validated.
 */
export function createFixture(factory?: XFixtureFactory, controls?: XFixtureControls): SyntheticProviderFixture
export function createFixture(controls: XFixtureControls): SyntheticProviderFixture
export function createFixture(factoryOrControls: XFixtureFactory | XFixtureControls = syntheticProviderFixture, maybeControls: XFixtureControls = {}): SyntheticProviderFixture {
  const factory = typeof factoryOrControls === "function" ? factoryOrControls : syntheticProviderFixture
  const controls = checkControls(typeof factoryOrControls === "function" ? maybeControls : factoryOrControls)
  const reference: ExpectedFixtureReference = deepFreezeValue<ExpectedFixtureReference>({
    plugin: X_PLUGIN_NAME,
    accounts: [
      { alias: "work", credential: "synthetic-x-work", profile: {} },
      { alias: "personal", credential: "synthetic-x-personal", profile: {} },
    ],
    state: createXFixtureState() as unknown as SyntheticProviderFixtureSpec["state"],
    inputs: createXFixtureInputs(),
    expectedEffects: clone(X_EXPECTED_EFFECTS),
    uncertain: undefined,
  })
  const callbacks: ExpectedFixtureCallbacks = deepFreezeValue({
    answerAsk: xAnswerAsk,
    mcpCall: callXMcp,
    mcpTools: clone(X_MCP_TOOLS),
  })
  const spec: ExtendedXFixtureSpec = deepFreezeValue({
    plugin: reference.plugin,
    accounts: clone(reference.accounts),
    state: clone(reference.state),
    inputs: clone(reference.inputs),
    expectedEffects: clone(reference.expectedEffects),
    answerAsk: callbacks.answerAsk,
    mcp: {
      tools: clone(callbacks.mcpTools),
      call: callbacks.mcpCall,
    },
    ...(controls.options === undefined ? {} : { options: clone(controls.options) }),
    ...(controls.mcpStatus === undefined ? {} : { mcpStatus: clone(controls.mcpStatus) }),
  })
  const returned = factory(spec)
  const problem = fixtureReturnProblem(returned, reference, spec, callbacks, controls)
  if (problem !== undefined) {
    throw new Error(`SYNTHETIC_FIXTURE_INVALID: ${problem}. Next step: return the matching public syntheticProviderFixture value for this frozen spec.`)
  }
  return returned as SyntheticProviderFixture
}

/** The trusted programmatic fixture, consumable by the public conformance surface. */
export const xSyntheticFixture: SyntheticProviderFixture = createFixture()

export interface XFixtureAttempt {
  readonly server: string
  readonly account: string
  readonly tool: string
  readonly arguments: unknown
  ok: boolean
  error?: string | undefined
}

export interface XFixtureEffectRecord {
  readonly tool: string
  readonly account: string
  readonly arguments: Record<string, unknown>
  readonly effect: SyntheticEffectInput
}

export interface XFixtureProvider {
  readonly state: Record<string, unknown>
  readonly effects: XFixtureEffectRecord[]
  readonly attempts: XFixtureAttempt[]
  readonly ctx: {
    readonly tool: { list(): Promise<readonly { id: string; execute(input: unknown, context: unknown): Promise<{ output: unknown }> }[]> }
    readonly mcp: { list(): Promise<{ data: readonly { name: string; integrationID: string; status: { status: string } }[] }> }
  }
  reset(initialState?: XFixtureState): void
  clearLog(): void
  loseNextWriteResponse(tool?: string): void
}

/** A mutable provider context over the same fixture state, for the packed OpenCode 2.6.7 host proof. */
export function createXFixtureProvider(initialState: XFixtureState = createXFixtureState()): XFixtureProvider {
  const state = clone(initialState) as unknown as Record<string, unknown>
  const effects: XFixtureEffectRecord[] = []
  const attempts: XFixtureAttempt[] = []
  const tools = X_FIXTURE_ALIASES.flatMap((alias) =>
    X_MCP_TOOL_SPECS.map((spec) => {
      const server = accountName(X_PLUGIN_NAME, alias)
      const id = toolAction(server, spec.name)
      return {
        id,
        async execute(input: unknown): Promise<{ output: unknown }> {
          const attempt: XFixtureAttempt = {
            server,
            account: alias,
            tool: spec.name,
            arguments: plain(input) ? clone(input) : input,
            ok: false,
          }
          attempts.push(attempt)
          try {
            if (!plain(input)) throw new Error("UNAVAILABLE: the synthetic X fixture tool input must be an object")
            const args = clone(input)
            const context: SyntheticProviderContext = {
              state,
              account: alias,
              credentials: { work: "synthetic-x-work", personal: "synthetic-x-personal" },
              recordEffect(effect) {
                effects.push({
                  tool: spec.name,
                  account: alias,
                  arguments: clone(args),
                  effect: clone(effect),
                })
              },
            }
            const answer = await callXMcp({ server, account: alias, tool: spec.name, arguments: args }, context)
            if (loseResponse !== undefined && (loseResponse.tool === undefined || loseResponse.tool === spec.name)) {
              loseResponse = undefined
              throw new Error("the synthetic X connection closed after the write was applied")
            }
            attempt.ok = true
            return { output: answer }
          } catch (error) {
            attempt.error = error instanceof Error ? error.message : String(error)
            throw error
          }
        },
      }
    }),
  )
  let loseResponse: { readonly tool?: string } | undefined
  return {
    state,
    effects,
    attempts,
    ctx: {
      tool: { list: async () => tools },
      mcp: {
        list: async () => ({
          data: X_FIXTURE_ALIASES.map((alias) => {
            const name = accountName(X_PLUGIN_NAME, alias)
            return { name, integrationID: name, status: { status: "connected" } }
          }),
        }),
      },
    },
    reset(next: XFixtureState = createXFixtureState()): void {
      for (const key of Object.keys(state)) delete state[key]
      Object.assign(state, clone(next))
    },
    clearLog(): void {
      attempts.splice(0, attempts.length)
      effects.splice(0, effects.length)
    },
    loseNextWriteResponse(tool?: string): void {
      loseResponse = tool === undefined ? {} : { tool }
    },
  }
}
