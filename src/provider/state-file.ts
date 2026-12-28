// Shared helpers for durable, mode-0600 JSON state files under `XDG_STATE_HOME`.
//
// Rejects relative `XDG_STATE_HOME` values per the XDG Base Directory Specification, refuses symlinks on read/write,
// writes atomically via temp file + `fsync` + `rename`, and serializes cross-process read-modify-write updates with a
// short advisory lockfile.
import { randomUUID } from "node:crypto"
import {
  closeSync,
  constants,
  fstatSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "node:fs"
import { homedir, hostname } from "node:os"
import { dirname, isAbsolute, join } from "node:path"

const LOCK_RETRY_MS = 5
const LOCK_TIMEOUT_MS = 1_000
const STALE_LOCK_MS = 30_000
const STALE_RECLAIM_MS = 15_000
const WAIT_BUFFER = new Int32Array(new SharedArrayBuffer(4))
const OPEN_NOFOLLOW = constants.O_NOFOLLOW ?? 0
const OPEN_NONBLOCK = constants.O_NONBLOCK ?? 0
const THIS_HOST = hostname()

interface FileIdentity {
  readonly dev: number
  readonly ino: number
}

const errnoCode = (error: unknown): string | undefined => (error as NodeJS.ErrnoException | undefined)?.code

function symlinkError(path: string): NodeJS.ErrnoException {
  const error = new Error(`refusing symbolic link at ${path}`) as NodeJS.ErrnoException
  error.code = "ELOOP"
  return error
}

function isProcessDead(pid: number): boolean {
  if (!Number.isSafeInteger(pid) || pid <= 0) return true
  try {
    process.kill(pid, 0)
    return false
  } catch (error) {
    return errnoCode(error) === "ESRCH"
  }
}

function isAbandonedReclaim(reclaimPath: string, ageMs: number): boolean {
  if (ageMs <= STALE_RECLAIM_MS) return false
  if (ageMs > STALE_LOCK_MS * 2) return true
  try {
    const raw = readStateFile(reclaimPath).trim()
    const firstSep = raw.indexOf(":")
    const secondSep = firstSep === -1 ? -1 : raw.indexOf(":", firstSep + 1)
    if (firstSep === -1 || secondSep === -1) return false
    const host = raw.slice(0, firstSep)
    const pid = Number(raw.slice(firstSep + 1, secondSep))
    return host === THIS_HOST && isProcessDead(pid)
  } catch (error) {
    if (errnoCode(error) === "ELOOP") throw error
    return false
  }
}

function pathExistsNoFollow(path: string): boolean {
  try {
    const stat = lstatSync(path)
    if (stat.isSymbolicLink()) throw symlinkError(path)
    return true
  } catch (error) {
    if (errnoCode(error) === "ENOENT") return false
    throw error
  }
}

function unlinkIfSameQuiet(path: string, expected: FileIdentity): void {
  try {
    const stat = lstatSync(path)
    if (!stat.isSymbolicLink() && stat.dev === expected.dev && stat.ino === expected.ino) {
      unlinkSync(path)
    }
  } catch {
    // Ignore missing lockfile or release error so the caller's outcome is never masked.
  }
}

function maybeClearAbandonedReclaim(reclaimPath: string): void {
  let existing: ReturnType<typeof lstatSync>
  try {
    existing = lstatSync(reclaimPath)
  } catch (error) {
    if (errnoCode(error) === "ENOENT") return
    throw error
  }
  if (existing.isSymbolicLink()) throw symlinkError(reclaimPath)
  if (isAbandonedReclaim(reclaimPath, Date.now() - existing.mtimeMs)) {
    unlinkIfSameQuiet(reclaimPath, existing)
  }
}

function tryBreakStaleLock(lockPath: string, reclaimPath: string, staleStat: FileIdentity): boolean {
  let reclaimFd: number | undefined
  let reclaimStat: FileIdentity | undefined
  try {
    reclaimFd = openSync(reclaimPath, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | OPEN_NOFOLLOW, 0o600)
    reclaimStat = fstatSync(reclaimFd)
    writeFileSync(reclaimFd, `${THIS_HOST}:${process.pid}:${randomUUID()}\n`, "utf8")
  } catch (error) {
    if (reclaimFd !== undefined) {
      try {
        closeSync(reclaimFd)
      } catch {
        // Ignore close failure while unwinding.
      }
      if (reclaimStat !== undefined) {
        unlinkIfSameQuiet(reclaimPath, reclaimStat)
      } else {
        try {
          unlinkSync(reclaimPath)
        } catch {
          // Ignore cleanup failure while unwinding.
        }
      }
      throw error
    }
    if (errnoCode(error) === "EEXIST") {
      maybeClearAbandonedReclaim(reclaimPath)
      return false
    }
    throw error
  }
  try {
    let current: ReturnType<typeof lstatSync>
    try {
      current = lstatSync(lockPath)
    } catch (statError) {
      if (errnoCode(statError) === "ENOENT") return false
      throw statError
    }
    if (current.isSymbolicLink()) throw symlinkError(lockPath)
    if (current.dev === staleStat.dev && current.ino === staleStat.ino && Date.now() - current.mtimeMs > STALE_LOCK_MS) {
      try {
        unlinkSync(lockPath)
        return true
      } catch (unlinkError) {
        if (errnoCode(unlinkError) === "ENOENT") return false
        throw unlinkError
      }
    }
    return false
  } finally {
    try {
      closeSync(reclaimFd)
    } catch {
      // Ignore close failure.
    }
    if (reclaimStat !== undefined) unlinkIfSameQuiet(reclaimPath, reclaimStat)
  }
}

/** Default path under `XDG_STATE_HOME` (ignoring relative values per spec) for one X plugin state file. */
export function defaultStatePath(filename: string): string {
  const xdg = process.env["XDG_STATE_HOME"]?.trim()
  const root = xdg !== undefined && xdg !== "" && isAbsolute(xdg) ? xdg : join(homedir(), ".local", "state")
  return join(root, "opencode", "plugins", "x", filename)
}

/** Read a regular UTF-8 file without following symlinks or blocking on FIFOs. Throws `ENOENT` if absent and `ELOOP` if a symlink. */
export function readStateFile(filePath: string): string {
  const fd = openSync(filePath, constants.O_RDONLY | OPEN_NOFOLLOW | OPEN_NONBLOCK)
  try {
    const stat = fstatSync(fd)
    if (!stat.isFile()) {
      const error = new Error(`refusing non-regular file at ${filePath}`) as NodeJS.ErrnoException
      error.code = "EINVAL"
      throw error
    }
    return readFileSync(fd, "utf8")
  } finally {
    try {
      closeSync(fd)
    } catch {
      // Ignore close failure.
    }
  }
}

/** Write `payload` atomically to `filePath` with mode `0o600` (and parent directories created with `0o700`). */
export function writeJsonAtomic(filePath: string, payload: string): void {
  const dir = dirname(filePath)
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const tmpPath = `${filePath}.${process.pid}.${randomUUID()}.tmp`
  let fd: number | undefined
  try {
    fd = openSync(tmpPath, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | OPEN_NOFOLLOW, 0o600)
    writeFileSync(fd, payload, "utf8")
    fsyncSync(fd)
    closeSync(fd)
    fd = undefined
    renameSync(tmpPath, filePath)
  } catch (error) {
    if (fd !== undefined) {
      try {
        closeSync(fd)
      } catch {
        // Ignore close failure while unwinding write error.
      }
    }
    try {
      rmSync(tmpPath, { force: true })
    } catch {
      // Ignore temp cleanup failure while unwinding write error.
    }
    throw error
  }
  let dirFd: number | undefined
  try {
    dirFd = openSync(dir, constants.O_RDONLY)
    fsyncSync(dirFd)
  } catch {
    // Some filesystems or platforms do not support fsync on directories.
  } finally {
    if (dirFd !== undefined) {
      try {
        closeSync(dirFd)
      } catch {
        // Ignore close failure.
      }
    }
  }
}

/**
 * Run `fn` while holding an exclusive advisory lockfile beside `filePath`.
 * Prevents concurrent processes from dropping digests during read-merge-write cycles.
 */
export function withStateFileLock<T>(filePath: string, fn: () => T): T {
  const dir = dirname(filePath)
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const lockPath = `${filePath}.lock`
  const reclaimPath = `${lockPath}.reclaim`
  const deadline = Date.now() + LOCK_TIMEOUT_MS
  const checkDeadline = (): void => {
    if (Date.now() >= deadline) {
      const timeoutError = new Error(`timed out acquiring lock ${lockPath}`) as NodeJS.ErrnoException
      timeoutError.code = "EBUSY"
      throw timeoutError
    }
  }
  let lockFd: number | undefined
  let lockStat: FileIdentity | undefined
  let acquiredAt = 0
  while (lockFd === undefined) {
    // Do not acquire while a stale-lock reclaimer holds `.reclaim`.
    if (pathExistsNoFollow(reclaimPath)) {
      maybeClearAbandonedReclaim(reclaimPath)
      checkDeadline()
      Atomics.wait(WAIT_BUFFER, 0, 0, LOCK_RETRY_MS)
      continue
    }
    let createdFd: number | undefined
    let createdStat: FileIdentity | undefined
    try {
      createdFd = openSync(lockPath, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | OPEN_NOFOLLOW, 0o600)
      createdStat = fstatSync(createdFd)
      writeFileSync(createdFd, `${THIS_HOST}:${process.pid}:${randomUUID()}\n`, "utf8")
      lockFd = createdFd
      lockStat = createdStat
      acquiredAt = Date.now()
    } catch (error) {
      if (createdFd !== undefined) {
        try {
          closeSync(createdFd)
        } catch {
          // Ignore close failure while unwinding write/fstat error.
        }
        if (createdStat !== undefined) {
          unlinkIfSameQuiet(lockPath, createdStat)
        } else {
          try {
            unlinkSync(lockPath)
          } catch {
            // Ignore cleanup failure while unwinding.
          }
        }
        throw error
      }
      if (errnoCode(error) !== "EEXIST") throw error
      let stat: ReturnType<typeof lstatSync>
      try {
        stat = lstatSync(lockPath)
      } catch (statError) {
        if (errnoCode(statError) !== "ENOENT") throw statError
        checkDeadline()
        Atomics.wait(WAIT_BUFFER, 0, 0, LOCK_RETRY_MS)
        continue
      }
      if (stat.isSymbolicLink()) throw symlinkError(lockPath)
      if (Date.now() - stat.mtimeMs > STALE_LOCK_MS) {
        const unlinked = tryBreakStaleLock(lockPath, reclaimPath, stat)
        checkDeadline()
        if (!unlinked) Atomics.wait(WAIT_BUFFER, 0, 0, LOCK_RETRY_MS)
        continue
      }
      checkDeadline()
      Atomics.wait(WAIT_BUFFER, 0, 0, LOCK_RETRY_MS)
    }
  }
  try {
    return fn()
  } finally {
    try {
      closeSync(lockFd)
    } catch {
      // Ignore close failure.
    }
    if (lockStat !== undefined) {
      let deferToReclaimer = false
      // Only defer release to an active reclaimer when our own lock has become stale.
      if (Date.now() - acquiredAt > STALE_LOCK_MS) {
        try {
          deferToReclaimer = pathExistsNoFollow(reclaimPath)
        } catch {
          deferToReclaimer = true
        }
      }
      if (!deferToReclaimer) unlinkIfSameQuiet(lockPath, lockStat)
    }
  }
}
