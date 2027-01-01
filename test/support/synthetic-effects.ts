// Independent helpers for the programmatic X synthetic fixture tests.
//
// These compare recorded effects and complete before/after provider state against the fixture's expectedEffects table.
// They do not call the fixture adapter, so a wrong result, account, operation, target or state transition fails even if
// the adapter claims success.
import type { SyntheticEffectInput, SyntheticExpectedEffect, SyntheticStateTransition } from "@we-the-rebel-alliance/plugin-contract/conformance"

const plain = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value)

/** Stable JSON text for deep equality and exact state comparison. */
export function sameJson(left: unknown, right: unknown): boolean {
  return canonical(left) === canonical(right)
}

/** Canonical JSON with sorted object keys, as the contract uses for state snapshots. */
function canonical(value: unknown): string {
  if (value === null) return "null"
  if (typeof value === "number") return Number.isFinite(value) ? (Object.is(value, -0) ? "0" : JSON.stringify(value)) : "null"
  if (typeof value === "string" || typeof value === "boolean") return JSON.stringify(value)
  if (value === undefined) return "null"
  if (Array.isArray(value)) return `[${value.map((item) => canonical(item)).join(",")}]`
  if (plain(value)) {
    const entries = Object.keys(value)
      .filter((key) => value[key] !== undefined)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`)
    return `{${entries.join(",")}}`
  }
  return JSON.stringify(String(value))
}

interface PathValue {
  readonly present: boolean
  readonly value: unknown
}

/** Read a value at a path, reporting absence separately from an undefined value. */
export function atPath(root: unknown, path: readonly string[]): PathValue {
  let current: unknown = root
  for (const key of path) {
    if (Array.isArray(current)) {
      const index = Number(key)
      if (!Number.isInteger(index) || index < 0 || index >= current.length) return { present: false, value: undefined }
      current = current[index]
      continue
    }
    if (!plain(current) || !Object.hasOwn(current, key)) return { present: false, value: undefined }
    current = current[key]
  }
  return { present: true, value: current }
}

function withoutPath(value: unknown, path: readonly string[]): unknown {
  if (path.length === 0 || !plain(value)) return value
  const [head, ...rest] = path
  if (!Object.hasOwn(value, head)) return value
  if (rest.length === 0) {
    const copy = { ...value }
    delete copy[head]
    return copy
  }
  return { ...value, [head]: withoutPath(value[head], rest) }
}

function matchesIdentity(entity: unknown, identity: Readonly<Record<string, unknown>>): boolean {
  if (!plain(entity)) return false
  return Object.entries(identity).every(([key, value]) => Object.hasOwn(entity, key) && sameJson(entity[key], value))
}

function locateIdentity(
  root: unknown,
  path: readonly string[],
  identity: Readonly<Record<string, unknown>>,
): { readonly shape: "missing" | "array" | "object" | "other"; readonly matches: unknown[]; readonly remainder: unknown } {
  const located = atPath(root, path)
  if (!located.present) return { shape: "missing", matches: [], remainder: undefined }
  const container = located.value
  if (Array.isArray(container)) {
    const matches: unknown[] = []
    const remainder: unknown[] = []
    for (const item of container) {
      if (matchesIdentity(item, identity)) matches.push(item)
      else remainder.push(item)
    }
    return { shape: "array", matches, remainder }
  }
  if (plain(container)) {
    if (matchesIdentity(container, identity)) return { shape: "object", matches: [container], remainder: null }
    const matches: unknown[] = []
    const remainder: Record<string, unknown> = {}
    for (const [key, item] of Object.entries(container)) {
      if (matchesIdentity(item, identity)) matches.push(item)
      else remainder[key] = item
    }
    return { shape: "object", matches, remainder }
  }
  return { shape: "other", matches: [], remainder: container }
}

function identitySideProblem(
  label: string,
  location: { readonly matches: unknown[] },
  present: boolean,
  expected: unknown,
  path: readonly string[],
  identity: Readonly<Record<string, unknown>>,
): string | undefined {
  const where = `${label} state at ${JSON.stringify(path)}`
  if (!present) {
    return location.matches.length === 0 ? undefined : `${where} has ${location.matches.length} target entity match(es), expected absent (${JSON.stringify(identity)})`
  }
  if (location.matches.length !== 1) return `${where} has ${location.matches.length} target entity matches for ${JSON.stringify(identity)}, expected exactly one`
  if (!sameJson(location.matches[0], expected)) {
    return `${where} target entity ${JSON.stringify(location.matches[0])} does not match expected ${label} ${JSON.stringify(expected)}`
  }
  return undefined
}

/** Problems with one independent state transition, or an empty list when it matches exactly. */
function transitionProblems(before: unknown, after: unknown, transition: SyntheticStateTransition | undefined): string[] {
  if (sameJson(before, after)) return ["left the independent synthetic provider state unchanged; a no-op is not proof"]
  if (transition === undefined) return ["changed synthetic provider state without a declared expected state transition"]
  const path = transition.path
  if (!sameJson(withoutPath(before, path), withoutPath(after, path))) {
    return [`changed provider state outside the declared target path ${JSON.stringify(path)}`]
  }
  const hasBefore = Object.hasOwn(transition, "before")
  const hasAfter = Object.hasOwn(transition, "after")
  if (transition.identity === undefined) {
    const beforeAt = atPath(before, path)
    const afterAt = atPath(after, path)
    if (beforeAt.present !== hasBefore || (hasBefore && !sameJson(beforeAt.value, transition.before))) {
      return [`before state at ${JSON.stringify(path)} was ${beforeAt.present ? JSON.stringify(beforeAt.value) : "absent"}`]
    }
    if (afterAt.present !== hasAfter || (hasAfter && !sameJson(afterAt.value, transition.after))) {
      return [`after state at ${JSON.stringify(path)} was ${afterAt.present ? JSON.stringify(afterAt.value) : "absent"}`]
    }
    return []
  }
  const beforeLocation = locateIdentity(before, path, transition.identity)
  const afterLocation = locateIdentity(after, path, transition.identity)
  if (beforeLocation.shape === "missing" || afterLocation.shape === "missing") {
    return [`target-bearing path ${JSON.stringify(path)} is missing in ${beforeLocation.shape === "missing" ? "before" : "after"} state`]
  }
  if (beforeLocation.shape !== afterLocation.shape || !sameJson(beforeLocation.remainder, afterLocation.remainder)) {
    return [`changed unrelated entries in target-bearing collection ${JSON.stringify(path)}`]
  }
  const first = identitySideProblem("before", beforeLocation, hasBefore, transition.before, path, transition.identity)
  if (first !== undefined) return [first]
  const second = identitySideProblem("after", afterLocation, hasAfter, transition.after, path, transition.identity)
  return second === undefined ? [] : [second]
}

/** Problems with the recorded provider effects and state against one declared expected effect. */
export function effectProblems(
  effects: readonly SyntheticEffectInput[],
  before: unknown,
  after: unknown,
  expected: SyntheticExpectedEffect | undefined,
): string[] {
  const problems: string[] = []
  if (expected === undefined) {
    problems.push("no expected effect was declared for this mutation")
  } else {
    if (effects.length !== 1) problems.push(`recorded ${effects.length} provider effects, not exactly one`)
    if (effects.length >= 1) {
      const actual = effects[0]!
      if (actual.operation !== expected.operation) problems.push(`operation ${JSON.stringify(actual.operation)} != ${JSON.stringify(expected.operation)}`)
      if (actual.account !== expected.account) problems.push(`account ${JSON.stringify(actual.account)} != ${JSON.stringify(expected.account)}`)
      if (actual.target !== expected.target) problems.push(`target ${JSON.stringify(actual.target)} != ${JSON.stringify(expected.target)}`)
    }
  }
  problems.push(...transitionProblems(before, after, expected?.state))
  return problems
}

function setAtPath(root: Record<string, unknown>, path: readonly string[], value: unknown): void {
  let current = root
  for (const key of path.slice(0, -1)) {
    if (!plain(current[key])) current[key] = {}
    current = current[key] as Record<string, unknown>
  }
  current[path.at(-1)!] = structuredClone(value)
}

function deleteAtPath(root: Record<string, unknown>, path: readonly string[]): void {
  let current: unknown = root
  for (const key of path.slice(0, -1)) {
    if (!plain(current)) return
    current = current[key]
  }
  if (plain(current)) delete current[path.at(-1)!]
}

/**
 * Apply one declared expected transition to a fresh state clone, producing the complete expected state after the call.
 * This is a test-side helper only and is never called by the fixture adapter.
 */
export function applyExpectedTransition<T>(state: T, transition: SyntheticStateTransition): T {
  const next = structuredClone(state) as unknown as Record<string, unknown>
  const hasAfter = Object.hasOwn(transition, "after")
  if (transition.identity === undefined) {
    if (hasAfter) setAtPath(next, transition.path, transition.after as unknown)
    else deleteAtPath(next, transition.path)
    return next as unknown as T
  }
  const identity = transition.identity
  const located = atPath(next, transition.path)
  const container = located.value
  if (Array.isArray(container)) {
    const matches = container.flatMap((item, index) => (matchesIdentity(item, identity) ? [index] : []))
    if (hasAfter) {
      const after = structuredClone(transition.after as unknown)
      if (matches.length === 0) container.push(after)
      else container[matches[0]!] = after
    } else {
      for (const index of [...matches].sort((left, right) => right - left)) container.splice(index, 1)
    }
  } else if (plain(container)) {
    if (matchesIdentity(container, identity)) {
      if (hasAfter) Object.assign(container, structuredClone(transition.after as unknown))
      else {
        const parent = atPath(next, transition.path.slice(0, -1)).value
        if (plain(parent)) delete parent[transition.path.at(-1)!]
      }
    } else if (hasAfter) {
      container[JSON.stringify(identity)] = structuredClone(transition.after as unknown)
    }
  }
  return next as unknown as T
}
