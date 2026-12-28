// Durable per-account, per-UTC-day read limits for X's three metered event feeds (`mentions`, `bookmarks`, `timeline`).
//
// X charges for every post returned by a feed read, deduplicated per resource per UTC day. This ledger stores only
// truncated SHA-256 digests of post IDs and verified owner IDs (never post text, raw post IDs, handles or credentials)
// in an atomic mode-0600 JSON file under `XDG_STATE_HOME` (default `~/.local/state/opencode/plugins/x/daily-limits.json`).
//
// Bucket keying records each page under both `alias:<alias>` and `owner:<ownerDigest>`. Checking the alias before
// `get_users_me` avoids spending an identity lookup when that alias is already capped (and fails closed across an
// offline account swap); checking the owner digest after identity lookup prevents bypassing the cap by adding a second
// alias for the same X account, and deduplicates identical posts read through either alias on the same UTC day.
//
// A missing ledger starts empty. A corrupt or unreadable ledger never crashes `setup` and never resets silently to 0;
// instead, feed reads fail closed with `UNAVAILABLE` and leave the file intact for inspection.
// Note: X's feed endpoints require `max_results >= 5`, so when `1..4` posts remain on the final page that request may
// overshoot the limit by up to 4 posts before subsequent calls refuse with `RATE_LIMITED` until UTC midnight.
import { createHash } from "node:crypto"
import { refusal, RegisterError } from "@we-the-rebel-alliance/plugin-contract/register"
import { FEEDS, type Feed } from "./index.js"
import { defaultStatePath, readStateFile, withStateFileLock, writeJsonAtomic } from "./state-file.js"

/** Per-feed daily cap on unique posts returned by X per account and UTC day. */
export interface DailyLimits {
  readonly mentions: number
  readonly bookmarks: number
  readonly timeline: number
}

/** Default daily unique-post caps per account and UTC day. */
export const DEFAULT_DAILY_LIMITS: DailyLimits = {
  mentions: 60,
  bookmarks: 30,
  timeline: 100,
}

/** Snapshot of an account/feed's daily budget at a point in time. */
interface DailyBudgetStatus {
  readonly allowed: boolean
  readonly used: number
  readonly limit: number
  readonly remaining: number
  readonly utcDay: string
  readonly retryAfterSec: number
  readonly resumeAt: string
}

/** Durable per-account, per-UTC-day unique-post ledger. */
export interface DailyBudget {
  check(account: string, feed: Feed, ownerKey?: string, at?: number): DailyBudgetStatus
  record(account: string, feed: Feed, ownerKey: string | undefined, postIds: readonly string[], at?: number): void
}

interface DailyBudgetOptions {
  readonly defaults?: DailyLimits | undefined
  readonly byAlias?: ReadonlyMap<string, DailyLimits> | undefined
  readonly filePath?: string | undefined
  readonly now?: (() => number) | undefined
}

const LEDGER_VERSION = 1
const DAY_MS = 24 * 60 * 60 * 1000
const UTC_DAY = /^\d{4}-\d{2}-\d{2}$/
const POST_DIGEST = /^[0-9a-f]{16}$/
const OWNER_DIGEST = /^[0-9a-f]{16}$/

type FeedBuckets = Partial<Record<Feed, string[]>>
type DayBuckets = Record<string, FeedBuckets>
interface LedgerData {
  readonly version: typeof LEDGER_VERSION
  days: Record<string, DayBuckets>
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

const isFeed = (value: string): value is Feed => (FEEDS as readonly string[]).includes(value)

const isUtcDay = (value: string): boolean => {
  if (!UTC_DAY.test(value)) return false
  const parsed = Date.parse(`${value}T00:00:00.000Z`)
  return Number.isFinite(parsed) && new Date(parsed).toISOString().slice(0, 10) === value
}

const isBucketKey = (key: string): boolean => {
  if (key.startsWith("alias:")) return key.length > "alias:".length
  if (key.startsWith("owner:")) return OWNER_DIGEST.test(key.slice("owner:".length))
  return false
}

/** Default path for the durable daily read-limit ledger. */
export function defaultDailyBudgetPath(): string {
  return defaultStatePath("daily-limits.json")
}

/** UTC calendar day (`YYYY-MM-DD`) for an epoch timestamp. */
export function utcDayOf(at: number): string {
  return new Date(at).toISOString().slice(0, 10)
}

/** Epoch ms of the next UTC midnight (`YYYY-MM-DDT00:00:00.000Z`) strictly after `at`. */
function nextUtcMidnight(at: number): number {
  const date = new Date(at)
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + 1, 0, 0, 0, 0)
}

/** Seconds until the next UTC midnight (at least 1) and its exact `YYYY-MM-DDT00:00:00Z` timestamp. */
export function retryAfterUtcMidnight(at: number): { readonly retryAfterSec: number; readonly resumeAt: string } {
  const resetAt = nextUtcMidnight(at)
  return {
    retryAfterSec: Math.max(1, Math.ceil((resetAt - at) / 1000)),
    resumeAt: `${utcDayOf(resetAt)}T00:00:00Z`,
  }
}

/** Truncated SHA-256 digest of a post ID; raw post IDs and content are never written to disk. */
export function postDigest(postId: string): string {
  return createHash("sha256").update(`x-post:${postId}`).digest("hex").slice(0, 16)
}

/** Refusal thrown when an account/feed has reached its UTC-day read limit (or is disabled with `0`). */
export function dailyLimitError(account: string, feed: Feed, status: DailyBudgetStatus): RegisterError {
  const what =
    status.limit === 0
      ? `daily read limit for ${feed} on account "${account}" is set to 0 (disabled)`
      : `daily read limit reached for ${feed} on account "${account}" (${status.used}/${status.limit} unique posts on ${status.utcDay} UTC)`
  const next =
    status.limit === 0
      ? `Increase options.dailyLimits.${feed} or options.accounts.${account}.dailyLimits.${feed} to re-enable this source.`
      : `Wait until ${status.resumeAt} (${status.retryAfterSec}s), or increase options.dailyLimits.${feed} or options.accounts.${account}.dailyLimits.${feed}.`
  // Attach `retryAfterSec` directly on the refusal object for hosts that read it (omitted when disabled with `0`).
  const base = refusal("RATE_LIMITED", what, next)
  const built = status.limit === 0 ? base : { ...base, retryAfterSec: status.retryAfterSec }
  return new RegisterError(built as ReturnType<typeof refusal>)
}

function emptyLedger(): LedgerData {
  return { version: LEDGER_VERSION, days: Object.create(null) as Record<string, DayBuckets> }
}

function parseLedger(raw: string): LedgerData {
  const parsed: unknown = JSON.parse(raw)
  if (!isRecord(parsed) || parsed["version"] !== LEDGER_VERSION || !isRecord(parsed["days"])) {
    throw new Error("unexpected ledger shape or version")
  }
  const days: Record<string, DayBuckets> = Object.create(null) as Record<string, DayBuckets>
  for (const [day, dayValue] of Object.entries(parsed["days"])) {
    if (!isUtcDay(day) || !isRecord(dayValue)) throw new Error(`invalid day entry "${day}"`)
    const buckets: DayBuckets = Object.create(null) as DayBuckets
    for (const [bucketKey, bucketValue] of Object.entries(dayValue)) {
      if (!isBucketKey(bucketKey) || !isRecord(bucketValue)) throw new Error(`invalid bucket entry "${bucketKey}"`)
      const feeds: FeedBuckets = {}
      for (const [feedKey, idsValue] of Object.entries(bucketValue)) {
        if (!isFeed(feedKey) || !Array.isArray(idsValue)) throw new Error(`invalid feed entry "${feedKey}"`)
        const seen = new Set<string>()
        for (const item of idsValue) {
          if (typeof item !== "string" || !POST_DIGEST.test(item)) throw new Error(`invalid post digest in "${feedKey}"`)
          seen.add(item)
        }
        feeds[feedKey] = [...seen]
      }
      buckets[bucketKey] = feeds
    }
    days[day] = buckets
  }
  return { version: LEDGER_VERSION, days }
}

function pruneDays(ledger: LedgerData, at: number): boolean {
  const keepFrom = utcDayOf(nextUtcMidnight(at) - 2 * DAY_MS)
  let pruned = false
  for (const day of Object.keys(ledger.days)) {
    if (day < keepFrom) {
      delete ledger.days[day]
      pruned = true
    }
  }
  return pruned
}

/** Create a durable per-account, per-UTC-day read budget backed by an atomic mode-0600 JSON file. */
export function createDailyBudget(options: DailyBudgetOptions = {}): DailyBudget {
  const defaults = options.defaults ?? DEFAULT_DAILY_LIMITS
  const byAlias = options.byAlias ?? new Map<string, DailyLimits>()
  const filePath = options.filePath ?? defaultDailyBudgetPath()
  const now = options.now ?? Date.now

  const readLedger = (): LedgerData => {
    try {
      return parseLedger(readStateFile(filePath))
    } catch (error) {
      const code = (error as NodeJS.ErrnoException | undefined)?.code
      if (code === "ENOENT") return emptyLedger()
      const message = error instanceof Error ? error.message : String(error)
      throw new RegisterError(
        refusal(
          "UNAVAILABLE",
          `the daily read-limit ledger at ${filePath} could not be read: ${message}`,
          `Inspect or remove ${filePath}, then call events_list again. No X feed read was made.`,
        ),
      )
    }
  }

  const limitFor = (account: string, feed: Feed): number => byAlias.get(account)?.[feed] ?? defaults[feed]

  const countOf = (ledger: LedgerData, day: string, bucketKey: string, feed: Feed): number =>
    ledger.days[day]?.[bucketKey]?.[feed]?.length ?? 0

  const addToBucket = (ledger: LedgerData, day: string, bucketKey: string, feed: Feed, digests: readonly string[]): boolean => {
    let dayBuckets = ledger.days[day]
    if (dayBuckets === undefined) {
      dayBuckets = Object.create(null) as DayBuckets
      ledger.days[day] = dayBuckets
    }
    let feeds = dayBuckets[bucketKey]
    if (feeds === undefined) {
      feeds = {}
      dayBuckets[bucketKey] = feeds
    }
    const existing = feeds[feed]
    const seen = new Set<string>(existing)
    const before = seen.size
    for (const digest of digests) seen.add(digest)
    if (seen.size === before) return false
    feeds[feed] = [...seen]
    return true
  }

  return {
    check(account, feed, ownerKey, at = now()) {
      const ledger = readLedger()
      const utcDay = utcDayOf(at)
      const limit = limitFor(account, feed)
      const aliasCount = countOf(ledger, utcDay, `alias:${account}`, feed)
      const ownerCount = ownerKey !== undefined && OWNER_DIGEST.test(ownerKey) ? countOf(ledger, utcDay, `owner:${ownerKey}`, feed) : 0
      const used = Math.max(aliasCount, ownerCount)
      const { retryAfterSec, resumeAt } = retryAfterUtcMidnight(at)
      return {
        allowed: used < limit,
        used,
        limit,
        remaining: Math.max(0, limit - used),
        utcDay,
        retryAfterSec,
        resumeAt,
      }
    },

    record(account, feed, ownerKey, postIds, at = now()) {
      try {
        withStateFileLock(filePath, () => {
          const ledger = readLedger()
          const utcDay = utcDayOf(at)
          const digests = postIds.map(postDigest)
          let changed = false
          if (digests.length > 0) {
            if (account !== "" && addToBucket(ledger, utcDay, `alias:${account}`, feed, digests)) changed = true
            if (ownerKey !== undefined && OWNER_DIGEST.test(ownerKey)) {
              if (addToBucket(ledger, utcDay, `owner:${ownerKey}`, feed, digests)) changed = true
            }
          }
          if (pruneDays(ledger, at)) changed = true
          if (changed) writeJsonAtomic(filePath, `${JSON.stringify(ledger)}\n`)
        })
      } catch (error) {
        if (error instanceof RegisterError) throw error
        const message = error instanceof Error ? error.message : String(error)
        throw new RegisterError(
          refusal(
            "UNAVAILABLE",
            `the daily read-limit ledger at ${filePath} could not be updated: ${message}`,
            `Inspect or fix permissions on ${filePath}, then retry. Counts from this read may not have been saved.`,
          ),
        )
      }
    },
  }
}
