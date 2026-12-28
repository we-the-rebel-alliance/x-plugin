// One events feed: X's page walk, the cursor state each feed keeps, and the events it lists.
//
// Mentions and the home timeline are read newest first by `since_id` (or `start_time` on a first listing); bookmarks
// have no `since_id`, so they are walked newest first until a bookmark the cursor knows. Either way the events are
// listed oldest first, and a window a call cannot finish is narrowed for the next call instead of being skipped: the
// cursor holds each feed's own position, bound to the plugin, the feed and the account.
import { createHash } from "node:crypto"
import { fitPage, makeEvent, type EventsGap, type SourceEvent } from "@we-the-rebel-alliance/plugin-contract/events"
import type { ReadCache } from "../provider/cache.js"
import type { Provider, ReadCounts } from "../provider/index.js"
import type { Feed } from "../provider/index.js"
import type { Post, XUser } from "../provider/parse.js"

/** X's largest page for these reads. */
export const PAGE_SIZE = 100
/** Follow-up poll page size for mentions and home timeline, keeping steady-state reads bounded. */
const POLL_PAGE_SIZE = 10
/** The bookmark read's initial page size: small enough that one page's events always fit a page's bytes. */
const BOOKMARK_PAGE = 50
/** Follow-up poll page size for bookmarks. */
const BOOKMARK_POLL_PAGE = 10
/** Minimum `max_results` X's feed endpoints accept when bounding a page to remaining daily budget. */
const MIN_X_PAGE_SIZE = 5
/** Maximum number of non-contiguous emitted `[lo, hi]` skip spans retained in a window cursor (kept well under 1,024 chars even with 19-digit snowflakes). */
const MAX_SKIP_SPANS = 8
/** X's documented home timeline cap: at most 3,200 posts or 7 days. */
const TIMELINE_MAX_POSTS = 3_200
const TIMELINE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000
/** The newest known bookmarks a cursor keeps, so one removed bookmark does not restart the walk. */
const KNOWN_BOOKMARKS = 5
/** X lists only a user's 800 most recent bookmarks (X staff, on X's developer forum). */
const BOOKMARK_REACH = 800
/** X may count toward its 800 bookmarks posts it no longer returns, so a shorter walk still counts as reaching the end. */
const BOOKMARK_MARGIN = 100
const X_EARLIEST = Date.parse("2010-11-06T00:00:01Z")
const FIELDS = {
  expansions: "author_id",
  "post.fields": "created_at,author_id,conversation_id,text,note_tweet",
  "user.fields": "username,name",
}
/** Follow-up poll fields omit author expansions so cached authors are reused without re-expanding users on every page. */
const FIELDS_NO_EXPANSIONS = {
  "post.fields": "created_at,author_id,conversation_id,text,note_tweet",
}
const POST_ID = /^\d{1,19}$/
const OWNER_HASH = /^[0-9a-f]{16}$/

/** Stable 16-hex-char digest of X's immutable numeric user ID for cursor binding. */
export function ownerDigest(user: Pick<XUser, "id">): string {
  return createHash("sha256").update(`x-owner:${user.id}`).digest("hex").slice(0, 16)
}
const LABELS: Readonly<Record<Feed, string>> = { mentions: "mention", bookmarks: "bookmark", timeline: "timeline" }
const byId = (left: { readonly id: string }, right: { readonly id: string }) => (BigInt(left.id) < BigInt(right.id) ? -1 : BigInt(left.id) > BigInt(right.id) ? 1 : 0)
/** Oldest first, then by external id: a total order for events that share a timestamp. */
const byOldest = (left: SourceEvent, right: SourceEvent): number => {
  const time = Date.parse(left.occurred_at) - Date.parse(right.occurred_at)
  if (time !== 0) return time
  return left.external_id < right.external_id ? -1 : left.external_id > right.external_id ? 1 : 0
}
export const iso = (time: number) => new Date(time).toISOString()

type SkipSpan = readonly [string, string]

/** Where a timeline or mentions feed stands: after post `p`, from time `t` before any, below `u` while a window is narrowed, `h` the newest post already listed above `u`, `k` strictly higher already-listed `[lo, hi]` spans, `w` the newest post it listed, and `oh` the owner digest. */
interface WindowState {
  readonly p?: string
  readonly t?: number
  readonly u?: string
  /** High-water post ID already listed above `u` when a daily budget paused the walk, so completion resumes after `h` without re-reading. */
  readonly h?: string
  /** Disjoint, strictly ascending `[lo, hi]` post-ID spans strictly above `h` that were already emitted on earlier paused days. */
  readonly k?: readonly SkipSpan[]
  readonly w?: number
  /** Set while a narrowed window sits above an earlier walk that discarded newer posts. */
  readonly d?: 1
  /** First 16 hex chars of SHA-256(`x-owner:<userId>`), binding the cursor to the verified account owner. */
  readonly oh?: string
}

/**
 * Where bookmarks stand: the newest known `k`, the first start `t`, a resumed walk `r` with its newest ids `n`, and `w`
 * when the known ones were confirmed. `o` marks a first-listing backlog that is still walking older pages, `s` holds
 * ids already listed from the current page when a byte cap split it, and `oh` binds the cursor to the owner digest.
 */
interface BookmarkState {
  readonly k?: readonly string[]
  readonly t?: number
  readonly r?: string
  readonly n?: readonly string[]
  readonly w?: number
  readonly o?: 1
  readonly s?: readonly string[]
  readonly oh?: string
}

export type FeedState = WindowState | BookmarkState

/** What one call's walk answers: the next cursor state, the events it may list, and what X returned for its reads. */
interface FeedRead {
  readonly state: FeedState
  readonly events: readonly SourceEvent[]
  readonly more: boolean
  readonly gap?: EventsGap
  readonly cost: ReadCounts
}

/** Per-feed adapter for checking and persisting daily unique-post counts during a walk. */
interface WalkDailyBudget {
  remaining(): number
  record(postIds: readonly string[]): void
}

/** One feed's walk inputs: who is signed in, where it stands, and what a call may spend. */
interface FeedWalk {
  readonly provider: Provider
  readonly account: string
  readonly feed: Feed
  readonly me: XUser
  readonly state: FeedState
  /** The first listing's start, already resolved from `since` or the default 24 hours. */
  readonly since: number
  readonly limit: number
  readonly maxBytes: number
  /** The most X reads this call makes, the account lookup included; one is already spent on `me`. */
  readonly reads: number
  readonly now: number
  readonly call: unknown
  readonly readCache?: ReadCache | undefined
  readonly dailyBudget?: WalkDailyBudget | undefined
}

function drainedWindowState(base: WindowState, now: number, feed: Feed, lastCreated?: number): { readonly state: WindowState; readonly more: boolean } {
  const resumeAfter = base.h ?? (BigInt(base.u ?? "1") - 1n).toString()
  const [nextSpan, ...restSpans] = base.k ?? []
  if (nextSpan !== undefined) {
    return {
      state: {
        ...base,
        p: resumeAfter,
        u: nextSpan[0],
        h: nextSpan[1],
        k: restSpans.length > 0 ? restSpans : undefined,
        d: 1,
        ...(lastCreated === undefined ? {} : { w: lastCreated }),
      },
      more: true,
    }
  }
  const more = base.d === 1
  const ackTip = !more && feed === "timeline" ? { w: now } : lastCreated === undefined ? {} : { w: lastCreated }
  return {
    state: {
      ...base,
      p: resumeAfter,
      u: undefined,
      h: undefined,
      k: undefined,
      d: more ? 1 : undefined,
      ...ackTip,
    },
    more,
  }
}

/**
 * Bound a feed request's `max_results` to the remaining daily budget without dropping below X's minimum of 5
 * (unless the caller's own page size is already smaller than 5).
 */
function boundedPageSize(baseSize: number, remaining: number | undefined): number {
  if (remaining === undefined || remaining >= baseSize) return baseSize
  if (baseSize < MIN_X_PAGE_SIZE) return baseSize
  return Math.max(MIN_X_PAGE_SIZE, remaining)
}

const add = (left: ReadCounts, right: ReadCounts): ReadCounts => ({
  posts: left.posts + right.posts,
  authors: left.authors + right.authors,
  users: left.users + right.users,
})

/** At most `max` characters, ending in `…`, never splitting a surrogate pair. */
function shorten(text: string, max: number): string {
  if (text.length <= max) return text
  let end = max - 1
  const code = text.charCodeAt(end - 1)
  if (code >= 0xd800 && code <= 0xdbff) end -= 1
  return `${text.slice(0, end)}…`
}

/** One post as a contract event, under one feed's source name, enriching cached author names when available. */
function postEvent(account: string, feed: Feed, post: Post, readCache?: ReadCache): SourceEvent {
  const cached = post.author !== undefined && post.author.username === undefined && post.author.name === undefined ? readCache?.getAuthor(account, post.author.id) : undefined
  const author = cached === undefined ? post.author : { id: post.author!.id, ...(cached.username === undefined ? {} : { username: cached.username }), ...(cached.name === undefined ? {} : { name: cached.name }) }
  const first = post.text.split("\n").find((line) => line.trim() !== "")?.trim() ?? ""
  return makeEvent({
    source: feed,
    account,
    external_id: feed === "bookmarks" ? `bookmark:${post.id}` : post.id,
    kind: feed === "bookmarks" ? "bookmark" : "message",
    occurred_at: post.created,
    thread: post.conversation === undefined ? null : `x-conversation:${post.conversation}`,
    actors:
      author === undefined
        ? []
        : [
            {
              role: "from",
              id: author.username === undefined ? `x:${author.id}` : `x:@${author.username.toLowerCase()}`,
              ...(author.name === undefined || author.name === "" ? {} : { name: author.name }),
            },
          ],
    title: first === "" ? `Post ${post.id}` : shorten(first, 120),
    text: post.text,
    url: `https://x.com/i/status/${post.id}`,
    labels: [LABELS[feed]],
    ids: {
      post_id: post.id,
      ...(author?.id === undefined ? {} : { author_id: author.id }),
      ...(post.conversation === undefined ? {} : { conversation_id: post.conversation }),
    },
  })
}

/** One feed's page walk. */
export async function walkFeed(walk: FeedWalk): Promise<FeedRead> {
  return walk.feed === "bookmarks" ? bookmarks(walk) : window(walk)
}

/** The page input every read of one feed shares. */
function pageInput(me: XUser, size: number, extra: Readonly<Record<string, unknown>>, expandAuthors = true): Record<string, unknown> {
  return { id: me.id, max_results: size, ...(expandAuthors ? FIELDS : FIELDS_NO_EXPANSIONS), ...extra }
}

/**
 * Mentions or the timeline after the state's post (or time), oldest first. The window is read newest first; a window
 * the call cannot finish is narrowed to below its oldest post so the next call continues there, and a window read to
 * its end is listed from its oldest post up to the page's limit. `u` caps a narrowed window.
 *
 * Steady-state polls skip the extra `until_id` gap check read and use `POLL_PAGE_SIZE` without re-expanding cached
 * authors. Home timeline initial catch-ups respect X's documented 7-day / 3,200-post limits.
 */
async function window(walk: FeedWalk): Promise<FeedRead> {
  const { provider, account, feed, me, limit, maxBytes, now, call, readCache, dailyBudget } = walk
  const state = walk.state as WindowState
  const start = state.p === undefined && (state.t ?? 0) > now
  if (start) return { state, events: [], more: false, cost: { posts: 0, authors: 0, users: 0 } }

  let reads = walk.reads
  let cost: ReadCounts = { posts: 0, authors: 0, users: 0 }
  let gap: EventsGap | undefined
  // Separate page-size/expansion polling from initial 7-day timeline clipping so narrowed follow-up bursts use full
  // pages without re-emitting expired gaps or resetting the window floor.
  const isPoll = state.p !== undefined && state.u === undefined && state.d === undefined
  const isInitialTimeline = feed === "timeline" && state.p === undefined && state.u === undefined && state.w === undefined
  const isIdleTimelineCheck = state.u === undefined && state.d === undefined && (isPoll || state.w !== undefined)
  const timelineFloor = feed === "timeline" ? now - TIMELINE_MAX_AGE_MS : undefined
  let effectiveStart = state.t ?? 0
  if (feed === "timeline" && timelineFloor !== undefined) {
    if (isIdleTimelineCheck && now - (state.w ?? state.t ?? now) > TIMELINE_MAX_AGE_MS) {
      effectiveStart = timelineFloor
      gap = { reason: "expired", since: iso(state.w ?? state.t ?? now) }
    } else if (isInitialTimeline && (state.t ?? 0) < timelineFloor) {
      effectiveStart = timelineFloor
      gap = { reason: "expired", since: iso(state.t ?? timelineFloor) }
    }
  }
  const nextStateBase: WindowState = state.p === undefined && effectiveStart !== state.t ? { ...state, t: effectiveStart } : state

  const found = new Map<string, Post>()
  let token: string | undefined
  let complete = false
  let budgetExhausted = false
  const followed = new Set<string>()
  const basePageSize = Math.min(limit, isPoll ? POLL_PAGE_SIZE : PAGE_SIZE)
  const expandAuthors = !isPoll
  while (reads > 0) {
    const remaining = dailyBudget?.remaining()
    if (remaining !== undefined && remaining <= 0) {
      budgetExhausted = true
      break
    }
    const pageSize = boundedPageSize(basePageSize, remaining)
    const time = nextStateBase.p === undefined ? iso(Math.max(effectiveStart, X_EARLIEST)) : undefined
    const input = pageInput(
      me,
      pageSize,
      {
        ...(time === undefined ? { since_id: nextStateBase.p } : { start_time: time }),
        ...(nextStateBase.u === undefined ? {} : { until_id: nextStateBase.u }),
        ...(token === undefined ? {} : { pagination_token: token }),
      },
      expandAuthors,
    )
    const page = await provider.page(account, feed, input, call)
    reads -= 1
    cost = add(cost, { posts: page.posts_read, authors: page.authors_read, users: 0 })
    readCache?.rememberAuthors(account, page.posts)
    // Count every post returned by X before window/screening/byte filtering, and persist after every page.
    dailyBudget?.record(page.posts.map((post) => post.id))
    for (const post of page.posts) {
      // Every page keeps the first listing's window start, so a post outside it never enters a later page.
      if (post.created < effectiveStart) continue
      if (nextStateBase.p !== undefined && BigInt(post.id) <= BigInt(nextStateBase.p)) continue
      if (nextStateBase.u !== undefined && BigInt(post.id) >= BigInt(nextStateBase.u)) continue
      found.set(post.id, post)
    }
    if (feed === "timeline" && found.size >= TIMELINE_MAX_POSTS) {
      complete = true
      if (page.next !== undefined && gap === undefined) {
        const oldest = [...found.values()].sort(byId)[0]
        gap = { reason: "expired", since: iso(oldest?.created ?? effectiveStart) }
      }
      break
    }
    if (page.next === undefined || followed.has(page.next)) {
      complete = true
      break
    }
    token = page.next
    followed.add(token)
  }
  const posts = [...found.values()].sort(byId)
  const answer = (next: WindowState, events: readonly SourceEvent[], more: boolean): FeedRead => ({
    state: next,
    events,
    more,
    cost,
    ...(gap === undefined ? {} : { gap }),
  })

  if (!complete && posts.length > 0 && nextStateBase.p !== undefined && BigInt(posts[0].id) <= BigInt(nextStateBase.p) + 1n) {
    // No integer post ID can exist between `p` and `posts[0]`, even if X sent a trailing `next_token` on a full page.
    complete = true
  }
  if (!complete && !budgetExhausted && dailyBudget !== undefined && dailyBudget.remaining() <= 0) {
    // Also detect exhaustion on the final allowed read (`reads === 0`) so already-billed posts are never discarded.
    budgetExhausted = true
  }
  if (!complete) {
    // Emit already-billed posts whenever the daily budget stopped the walk or an earlier emitted span `h` is already
    // recorded (so changing `limit` or `reads` never discards paid posts or wipes `h`).
    if ((budgetExhausted || nextStateBase.h !== undefined) && posts.length > 0) {
      const events = posts.map((post) => postEvent(account, feed, post, readCache))
      const count = fitPage(events, limit, maxBytes)
      const listed = events.slice(0, count)
      const lastListed = posts[count - 1]
      if (lastListed !== undefined && count === posts.length) {
        return answer(
          { ...nextStateBase, u: posts[0].id, h: nextStateBase.h ?? lastListed.id },
          listed,
          true,
        )
      }
      if (lastListed !== undefined && nextStateBase.h === undefined) {
        return answer(
          { ...nextStateBase, u: posts[0].id, h: lastListed.id, d: 1 },
          listed,
          true,
        )
      }
      if (lastListed !== undefined && nextStateBase.u !== undefined && nextStateBase.h !== undefined) {
        const nextSpans: SkipSpan[] = [[nextStateBase.u, nextStateBase.h], ...(nextStateBase.k ?? [])]
        if (nextSpans.length <= MAX_SKIP_SPANS) {
          return answer(
            { ...nextStateBase, u: posts[0].id, h: lastListed.id, k: nextSpans, d: 1 },
            listed,
            true,
          )
        }
        return answer({ ...nextStateBase, u: posts[0].id, h: undefined, k: undefined, d: 1 }, [], true)
      }
      return answer(nextStateBase, [], true)
    }
    // Out of reads before the window ended: the next call reads below the oldest post this one saw, and nothing is listed
    // yet. The `d` flag says the posts above that point were read and discarded, so a later call returns for them.
    return answer(posts.length === 0 ? nextStateBase : { ...nextStateBase, u: posts[0].id, h: undefined, k: undefined, d: 1 }, [], true)
  }
  if (posts.length === 0) {
    if (nextStateBase.u === undefined) {
      const ackTip = feed === "timeline" ? { w: now } : {}
      return answer({ ...nextStateBase, d: undefined, ...ackTip }, [], false)
    }
    // The narrowed window is empty: resume above its cap (or above `h` when earlier paused days already emitted [u..h]).
    const drained = drainedWindowState(nextStateBase, now, feed)
    return answer(drained.state, [], drained.more)
  }
  const events = posts.map((post) => postEvent(account, feed, post, readCache))
  const count = fitPage(events, limit, maxBytes)
  const listed = events.slice(0, count)
  const lastListed = posts[count - 1]
  if (lastListed === undefined) return answer(nextStateBase, [], true)
  if (count < posts.length) {
    const end = posts.at(-1)
    if (end === undefined) return answer(nextStateBase, [], true)
    const cap = nextStateBase.u ?? (BigInt(end.id) + 1n).toString()
    return answer({ ...nextStateBase, p: lastListed.id, u: cap, w: lastListed.created, ...(nextStateBase.u === undefined ? { d: undefined } : {}) }, listed, true)
  }
  if (nextStateBase.u !== undefined) {
    // The narrowed window is listed: resume above its cap (or above `h`, popping the next skip span in `k` if any).
    const drained = drainedWindowState(nextStateBase, now, feed, lastListed.created)
    return answer(drained.state, listed, drained.more)
  }
  return answer({ ...nextStateBase, p: lastListed.id, w: feed === "timeline" ? now : lastListed.created, d: undefined }, listed, false)
}

/**
 * The first bookmarks listing walks pages newest first up to its reads and limit, so a page larger than five is never
 * silently cut to the newest five; when older pages remain, the cursor continues that backlog with `o`. Later cursors
 * stop at the first bookmark the known boundary `k` holds, list only the new bookmarks above it, and resume a capped
 * walk from the next X page token without repeating a page. A byte cap that splits a page records the listed ids in
 * `s` and resumes the same page without duplicating them.
 */
async function bookmarks(walk: FeedWalk): Promise<FeedRead> {
  const { provider, account, me, limit, maxBytes, now, call, readCache, dailyBudget } = walk
  const state = walk.state as BookmarkState
  let reads = walk.reads
  let cost: ReadCounts = { posts: 0, authors: 0, users: 0 }
  const known = state.k ?? []
  const start = state.t ?? 0
  const answer = (next: BookmarkState, events: readonly SourceEvent[], more: boolean, gap?: EventsGap): FeedRead => ({
    state: next,
    events,
    more,
    cost,
    ...(gap === undefined ? {} : { gap }),
  })
  const skipped = state.s ?? []

  if (known.length === 0) {
    let token = state.r
    let newest = state.n
    let skipNow = skipped
    const listed: SourceEvent[] = []
    const followed = new Set<string>(token === undefined ? [] : [token])
    let walked = 0
    const paused = (): FeedRead => {
      const next: BookmarkState = {
        ...(state.t === undefined ? {} : { t: state.t }),
        ...(state.w === undefined ? {} : { w: state.w }),
        ...(newest === undefined ? {} : { n: newest }),
        ...(token === undefined ? {} : { r: token }),
        o: 1,
        ...(skipNow.length === 0 ? {} : { s: skipNow }),
      }
      return answer(next, [...listed].sort(byOldest), true)
    }
    while (true) {
      const room = limit - listed.length
      if (reads <= 0 || room <= 0) return paused()
      const remaining = dailyBudget?.remaining()
      if (remaining !== undefined && remaining <= 0) return paused()
      const size = boundedPageSize(Math.min(BOOKMARK_PAGE, room), remaining)
      const page = await provider.page(account, "bookmarks", pageInput(me, size, { ...FIELDS, ...(token === undefined ? {} : { pagination_token: token }) }), call)
      reads -= 1
      cost = add(cost, { posts: page.posts_read, authors: page.authors_read, users: 0 })
      readCache?.rememberAuthors(account, page.posts)
      dailyBudget?.record(page.posts.map((post) => post.id))
      newest = [...(newest ?? []), ...page.posts.map((post) => post.id)].filter((id, index, all) => all.indexOf(id) === index).slice(0, KNOWN_BOOKMARKS)
      const posts = skipNow.length === 0 ? page.posts : page.posts.filter((post) => !skipNow.includes(post.id))
      const events = posts.filter((post) => post.created >= start).map((post) => postEvent(account, "bookmarks", post, readCache)).sort(byOldest)
      const fit = fitPage(events, limit - listed.length, maxBytes)
      if (fit < events.length) {
        const kept = events.slice(0, fit)
        listed.push(...kept)
        skipNow = [...skipNow, ...kept.map((event) => event.external_id.replace(/^bookmark:/, ""))].filter((id, index, all) => all.indexOf(id) === index)
        return paused()
      }
      skipNow = []
      listed.push(...events)
      walked += page.posts.length
      if (page.next === undefined || followed.has(page.next) || walked >= BOOKMARK_REACH) {
        const k = newest ?? []
        const lost = page.next !== undefined && walked >= BOOKMARK_REACH - BOOKMARK_MARGIN
        const next: BookmarkState = {
          ...(k.length === 0 ? {} : { k }),
          ...(state.t === undefined ? {} : { t: state.t }),
          w: now,
        }
        return answer(next, [...listed].sort(byOldest), false, lost ? { reason: "expired", since: iso(state.w ?? state.t ?? now) } : undefined)
      }
      token = page.next
      followed.add(token)
    }
  }

  let newest = state.n
  let token = state.r
  let skipNow = skipped
  let walked = 0
  const listed: SourceEvent[] = []
  const listedPage = () => [...listed].sort(byOldest)
  const followed = new Set<string>(token === undefined ? [] : [token])
  const stateOf = (more: boolean): BookmarkState => ({
    k: known,
    ...(state.t === undefined ? {} : { t: state.t }),
    ...(state.w === undefined ? {} : { w: state.w }),
    ...(newest === undefined ? {} : { n: newest }),
    ...(token === undefined ? {} : { r: token }),
    ...(skipNow.length === 0 ? {} : { s: skipNow }),
    ...(more && state.o === 1 ? { o: 1 as const } : {}),
  })
  while (true) {
    const room = limit - listed.length
    if (reads <= 0 || room <= 0) return answer(stateOf(true), listedPage(), true)
    const remaining = dailyBudget?.remaining()
    if (remaining !== undefined && remaining <= 0) return answer(stateOf(true), listedPage(), true)
    const size = boundedPageSize(Math.min(BOOKMARK_POLL_PAGE, room), remaining)
    const page = await provider.page(account, "bookmarks", pageInput(me, size, token === undefined ? {} : { pagination_token: token }, false), call)
    reads -= 1
    cost = add(cost, { posts: page.posts_read, authors: page.authors_read, users: 0 })
    readCache?.rememberAuthors(account, page.posts)
    dailyBudget?.record(page.posts.map((post) => post.id))
    newest = [...(newest ?? []), ...page.posts.map((post) => post.id)].filter((id, index, all) => all.indexOf(id) === index).slice(0, KNOWN_BOOKMARKS)
    const posts = skipNow.length === 0 ? page.posts : page.posts.filter((post) => !skipNow.includes(post.id))
    const stop = posts.findIndex((post) => known.includes(post.id))
    // A post saved after the cursor can have been created before the window start. The cursor keeps `t`, and every
    // page applies it, so the next page cannot list an event outside the first listing's window.
    const fresh = (stop === -1 ? posts : posts.slice(0, stop)).filter((post) => post.created >= start)
    const events = fresh.map((post) => postEvent(account, "bookmarks", post, readCache)).sort(byOldest)
    const fit = fitPage(events, limit - listed.length, maxBytes)
    if (fit < events.length) {
      const kept = events.slice(0, fit)
      listed.push(...kept)
      skipNow = [...skipNow, ...kept.map((event) => event.external_id.replace(/^bookmark:/, ""))].filter((id, index, all) => all.indexOf(id) === index)
      return answer(stateOf(true), listedPage(), true)
    }
    skipNow = []
    listed.push(...events)
    walked += page.posts.length
    if (stop !== -1 || page.next === undefined || followed.has(page.next) || walked >= BOOKMARK_REACH) {
      const k = [...(newest ?? []), ...known].filter((id, index, all) => all.indexOf(id) === index).slice(0, KNOWN_BOOKMARKS)
      const lost = stop === -1 && walked >= BOOKMARK_REACH - BOOKMARK_MARGIN
      return answer({ k, t: state.t, w: now }, listedPage(), false, lost ? { reason: "expired", since: iso(state.w ?? state.t ?? now) } : undefined)
    }
    token = page.next
    followed.add(token)
  }
}

// ── Cursor state ────────────────────────────────────────────────────────

const optional = <T>(value: unknown, check: (value: unknown) => T | undefined): T | undefined | false => (value === undefined ? undefined : (check(value) ?? false))
const id = (value: unknown) => (typeof value === "string" && POST_ID.test(value) ? value : undefined)
const time = (value: unknown) => (typeof value === "number" && Number.isSafeInteger(value) ? value : undefined)
const checked = (value: unknown) => (value === 1 ? (1 as const) : undefined)
const tokenValue = (value: unknown) => (typeof value === "string" && /^[A-Za-z0-9_.:-]{1,200}$/.test(value) ? value : undefined)
const ids = (value: unknown): string[] | undefined => (Array.isArray(value) && value.length <= KNOWN_BOOKMARKS && value.every((entry) => typeof entry === "string" && POST_ID.test(entry)) ? value : undefined)
const listedIds = (value: unknown): string[] | undefined =>
  Array.isArray(value) && value.length > 0 && value.length <= BOOKMARK_PAGE && value.every((entry) => typeof entry === "string" && POST_ID.test(entry)) ? value : undefined
const ownerHashValue = (value: unknown) => (typeof value === "string" && OWNER_HASH.test(value) ? value : undefined)
const record = (value: unknown): Record<string, unknown> => (typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {})

const skipSpans = (value: unknown): readonly SkipSpan[] | undefined => {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_SKIP_SPANS) return undefined
  const out: SkipSpan[] = []
  for (const entry of value) {
    if (!Array.isArray(entry) || entry.length !== 2) return undefined
    const [lo, hi] = entry
    if (typeof lo !== "string" || typeof hi !== "string" || !POST_ID.test(lo) || !POST_ID.test(hi)) return undefined
    if (BigInt(lo) <= 0n || BigInt(hi) < BigInt(lo)) return undefined
    out.push([lo, hi])
  }
  return out
}

/** A window state from a cursor, or undefined when the cursor is not one this feed issued. */
function windowState(value: unknown): WindowState | undefined {
  const data = record(value)
  const [p, t, u, h, k, w, d, oh] = [
    optional(data["p"], id),
    optional(data["t"], time),
    optional(data["u"], id),
    optional(data["h"], id),
    optional(data["k"], skipSpans),
    optional(data["w"], time),
    optional(data["d"], checked),
    optional(data["oh"], ownerHashValue),
  ]
  if (p === false || t === false || u === false || h === false || k === false || w === false || d === false || oh === false || oh === undefined || (p === undefined && t === undefined)) return undefined
  if (u !== undefined && BigInt(u) <= 0n) return undefined
  if (p !== undefined && u !== undefined && BigInt(p) >= BigInt(u)) return undefined
  if (h !== undefined && (u === undefined || BigInt(h) < BigInt(u))) return undefined
  if (k !== undefined) {
    if (h === undefined) return undefined
    let floor = BigInt(h)
    for (const [lo, hi] of k) {
      if (BigInt(lo) <= floor) return undefined
      floor = BigInt(hi)
    }
  }
  return {
    ...(p === undefined ? {} : { p }),
    ...(t === undefined ? {} : { t }),
    ...(u === undefined ? {} : { u }),
    ...(h === undefined ? {} : { h }),
    ...(k === undefined ? {} : { k }),
    ...(w === undefined ? {} : { w }),
    ...(d === undefined ? {} : { d }),
    oh,
  }
}

/** A bookmark state from a cursor, or undefined when the cursor is not one this feed issued. */
function bookmarkState(value: unknown): BookmarkState | undefined {
  const data = record(value)
  const [k, t, r, n, w, o, s, oh] = [
    optional(data["k"], ids),
    optional(data["t"], time),
    optional(data["r"], tokenValue),
    optional(data["n"], ids),
    optional(data["w"], time),
    optional(data["o"], checked),
    optional(data["s"], listedIds),
    optional(data["oh"], ownerHashValue),
  ]
  if (k === false || t === false || r === false || n === false || w === false || o === false || s === false || oh === false || oh === undefined || (k === undefined && t === undefined && o === undefined)) return undefined
  return {
    ...(k === undefined ? {} : { k }),
    ...(t === undefined ? {} : { t }),
    ...(r === undefined ? {} : { r }),
    ...(n === undefined ? {} : { n }),
    ...(w === undefined ? {} : { w }),
    ...(o === undefined ? {} : { o }),
    ...(s === undefined ? {} : { s }),
    oh,
  }
}

/** The state a cursor of `feed` carries, or undefined when it is not one this feed issued. */
export const feedState = (feed: Feed, value: unknown): FeedState | undefined => (feed === "bookmarks" ? bookmarkState(value) : windowState(value))
