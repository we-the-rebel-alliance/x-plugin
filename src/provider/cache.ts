// Per-account in-memory cache for X identity (`get_users_me`) and author profiles (`includes.users`).
//
// Caching identity avoids repeating a metered `get_users_me` call on every steady-state poll, and caching authors lets
// follow-up feed polls omit `expansions: "author_id"` while still naming known authors. Entries are strictly scoped by
// account alias and cleared on sign-in failure or revoke.
import type { Post, XUser } from "./parse.js"

/** One cached author profile (username and display name, without storing post content). */
interface CachedAuthor {
  readonly id: string
  readonly username?: string
  readonly name?: string
}

/** Per-account cache shared by one plugin instance. */
export interface ReadCache {
  getMe(account: string): XUser | undefined
  setMe(account: string, user: XUser): void
  getAuthor(account: string, id: string): CachedAuthor | undefined
  rememberAuthors(account: string, posts: readonly Post[]): void
  clear(account: string): void
}

interface ReadCacheOptions {
  readonly meTtlMs?: number
  readonly maxAuthorsPerAccount?: number
  readonly now?: () => number
}

const DEFAULT_ME_TTL_MS = 60 * 60 * 1000
const DEFAULT_MAX_AUTHORS = 5_000

/** Create an isolated per-account read cache. */
export function createReadCache(options: ReadCacheOptions = {}): ReadCache {
  const meTtlMs = options.meTtlMs ?? DEFAULT_ME_TTL_MS
  const maxAuthors = options.maxAuthorsPerAccount ?? DEFAULT_MAX_AUTHORS
  const now = options.now ?? Date.now
  const meByAccount = new Map<string, { readonly user: XUser; readonly at: number }>()
  const lastUserIdByAccount = new Map<string, string>()
  const authorsByAccount = new Map<string, Map<string, CachedAuthor>>()

  const authorsFor = (account: string): Map<string, CachedAuthor> => {
    let map = authorsByAccount.get(account)
    if (map === undefined) {
      map = new Map()
      authorsByAccount.set(account, map)
    }
    return map
  }

  return {
    getMe(account) {
      const entry = meByAccount.get(account)
      if (entry === undefined) return undefined
      if (now() - entry.at >= meTtlMs) {
        meByAccount.delete(account)
        return undefined
      }
      return entry.user
    },
    setMe(account, user) {
      const previousId = lastUserIdByAccount.get(account)
      if (previousId !== undefined && previousId !== user.id) {
        authorsByAccount.delete(account)
      }
      lastUserIdByAccount.set(account, user.id)
      meByAccount.set(account, { user, at: now() })
    },
    getAuthor(account, id) {
      const map = authorsByAccount.get(account)
      const entry = map?.get(id)
      if (map === undefined || entry === undefined) return undefined
      map.delete(id)
      map.set(id, entry)
      return entry
    },
    rememberAuthors(account, posts) {
      if (maxAuthors <= 0) return
      const map = authorsFor(account)
      for (const post of posts) {
        const author = post.author
        if (author === undefined || (author.username === undefined && author.name === undefined)) continue
        const existing = map.get(author.id)
        if (existing !== undefined) map.delete(author.id)
        const username = author.username ?? existing?.username
        const name = author.name ?? existing?.name
        map.set(author.id, {
          id: author.id,
          ...(username === undefined ? {} : { username }),
          ...(name === undefined ? {} : { name }),
        })
        if (map.size > maxAuthors) {
          const oldest = map.keys().next().value
          if (oldest !== undefined) map.delete(oldest)
        }
      }
    },
    clear(account) {
      meByAccount.delete(account)
      lastUserIdByAccount.delete(account)
      authorsByAccount.delete(account)
    },
  }
}
