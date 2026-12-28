// Durable per-alias verified owner cache for zero-cost `status` responses right after a restart.
//
// `status` never calls X's metered `get_users_me` endpoint. Persisting each alias's last verified `{ id, label }`
// owner in a mode-0600 JSON file under `XDG_STATE_HOME` (default `~/.local/state/opencode/plugins/x/owners.json`) lets
// `status` report the right owner immediately after an OpenCode restart without spending a read or storing credentials.
//
// Kept separate from `daily-limits.json` so the billing ledger continues to store only truncated SHA-256 digests.
// A missing, corrupt or unreadable owner file never crashes `setup` or `status`: it simply starts empty until the next
// verified identity read refreshes it.
import type { Owner } from "@we-the-rebel-alliance/plugin-contract/manifest"
import { defaultStatePath, readStateFile, withStateFileLock, writeJsonAtomic } from "./state-file.js"

/** Durable map of account alias to last verified X owner. */
export interface OwnerStore {
  getAll(): ReadonlyMap<string, Owner>
  set(alias: string, owner: Owner): void
  delete(alias: string): void
}

interface OwnerStoreOptions {
  readonly filePath?: string | undefined
}

const STORE_VERSION = 1

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

const isValidOwner = (value: unknown): value is Owner => {
  if (!isRecord(value)) return false
  if (typeof value["id"] !== "string" || value["id"].length === 0 || value["id"].length > 320) return false
  if (typeof value["label"] !== "string" || value["label"].length > 200) return false
  return true
}

/** Default path for the durable verified-owner cache. */
function defaultOwnerStorePath(): string {
  return defaultStatePath("owners.json")
}

function parseOwnerStore(raw: string): Map<string, Owner> {
  const parsed: unknown = JSON.parse(raw)
  if (!isRecord(parsed) || parsed["version"] !== STORE_VERSION || !isRecord(parsed["owners"])) {
    return new Map()
  }
  const owners = new Map<string, Owner>()
  for (const [alias, value] of Object.entries(parsed["owners"])) {
    if (alias === "" || !isValidOwner(value)) continue
    owners.set(alias, { id: value.id, label: value.label })
  }
  return owners
}

function serializeOwnerStore(owners: ReadonlyMap<string, Owner>): string {
  const entries: Record<string, Owner> = Object.create(null) as Record<string, Owner>
  for (const [alias, owner] of owners) entries[alias] = owner
  return `${JSON.stringify({ version: STORE_VERSION, owners: entries })}\n`
}

/** Create a durable per-alias verified-owner store backed by an atomic mode-0600 JSON file. */
export function createOwnerStore(options: OwnerStoreOptions = {}): OwnerStore {
  const filePath = options.filePath ?? defaultOwnerStorePath()

  const loadFromDisk = (): Map<string, Owner> => {
    try {
      return parseOwnerStore(readStateFile(filePath))
    } catch {
      return new Map()
    }
  }

  let owners = loadFromDisk()

  const updateOnDisk = (mutate: (current: Map<string, Owner>) => boolean): void => {
    try {
      withStateFileLock(filePath, () => {
        const disk = loadFromDisk()
        const changed = mutate(disk)
        owners = disk
        if (changed) writeJsonAtomic(filePath, serializeOwnerStore(disk))
      })
    } catch {
      // Owner persistence is a best-effort restart hint; never fail a read or revoke if disk writes fail.
    }
  }

  return {
    getAll() {
      return new Map(owners)
    },
    set(alias, owner) {
      owners.set(alias, { id: owner.id, label: owner.label })
      updateOnDisk((disk) => {
        const current = disk.get(alias)
        if (current !== undefined && current.id === owner.id && current.label === owner.label) return false
        disk.set(alias, { id: owner.id, label: owner.label })
        return true
      })
    },
    delete(alias) {
      owners.delete(alias)
      updateOnDisk((disk) => disk.delete(alias))
    },
  }
}
