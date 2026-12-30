// Paid X calls disclose unknown prices on stock OpenCode and stay strictly USD-bounded on a host execution authority.
//
// X's documented per-unit prices are recorded in `fixtures/pricing.json`, while the effective per-call USD rate depends
// on app type (shared vs own developer app) and 24-hour UTC deduplication, so the manifest declares `metered` without
// fixed price units. On stock OpenCode a preview answers the contract's unknown-price cost shape `{ kind: "unknown", unit, limit,
// note }`, never a zero-dollar placeholder, and a metered read or commit runs after the forced permission question,
// checking measured usage against its planned unit bound. When a host supplies reviewed pricing with a real source and
// date, a finite microdollar bound and its current ceiling, the plugin keeps that strict USD path at preview, preflight
// and dispatch. Missing or contradictory measurements stay uncertain and are never retried.
import { redactReason } from "@we-the-rebel-alliance/plugin-contract/accounts"
import type { Manifest } from "@we-the-rebel-alliance/plugin-contract/manifest"
import { refusal, RegisterError, type MethodCall } from "@we-the-rebel-alliance/plugin-contract/register"

/** One measured count per price or usage unit. */
export interface CostUnitCount {
  readonly per: string
  readonly count: number
}

/** Where a host's price claim comes from: a real source URL, the retrieval date and the price revision. */
interface PriceProvenance {
  readonly source: string
  readonly retrieved: string
  readonly revision: string
}

/** One exact USD amount in whole safe integer microdollars. */
interface CostAmount {
  readonly usd_micros: number
}

/** One host-verified priced quote for an exact paid route. */
export interface CostQuote {
  readonly bound: CostAmount
  readonly ceiling: CostAmount
  readonly price: PriceProvenance
}

/** The trusted host boundary that resolves reviewed X pricing and the current ceiling for one exact route. */
export interface CostAuthority {
  quote(request: CostRequest): Promise<CostQuote | false | undefined> | CostQuote | false | undefined
}

/** What the cost authority is asked: the exact route, expected finite unit bound and checkpoint. */
export interface CostRequest {
  readonly plugin: string
  readonly method: string
  readonly action?: string | undefined
  readonly checkpoint: "preview" | "preflight" | "dispatch"
  readonly door: MethodCall["door"]
  readonly sessionID: string
  readonly account: string
  readonly targets: readonly { readonly account: string; readonly tools: readonly string[] }[]
  readonly units: readonly CostUnitCount[]
  readonly approved?: CostAmount | undefined
}

/** A cost request before the paid boundary adds its checkpoint. */
export type CostRequestBase = Omit<CostRequest, "checkpoint" | "approved">

/** An unknown-price cost in a vendor unit, with no USD amount. */
interface UnknownPlanCost {
  readonly kind: "unknown"
  readonly unit: string
  readonly limit?: number
  readonly estimate?: number
  readonly note?: string
}

/** The cost a preview carries: a free mark, the finite host USD bound, or an unknown vendor-unit price. */
export type PlanCost = { readonly class: "free" } | { readonly usd_micros: number } | UnknownPlanCost

/** Measured usage returned by a provider or reported in a commit answer. */
interface MeasuredCost {
  readonly units?: readonly CostUnitCount[] | undefined
  readonly usd_micros?: number | undefined
}

/** The authorised bound a stored plan commit must stay within. */
interface ApprovedPlanBound {
  readonly bound: CostAmount
  readonly units: readonly CostUnitCount[]
}

/** The JSON Schema of one unit count. */
const UNIT_COUNT_SCHEMA = {
  type: "object",
  properties: {
    per: { type: "string", minLength: 1, maxLength: 32 },
    count: { type: "integer", minimum: 0 },
  },
  required: ["per", "count"],
  additionalProperties: false,
} as const

/** The JSON Schema of a preview cost: free, the finite USD microdollar bound, or an unknown vendor-unit price. */
export const PLAN_COST_SCHEMA = {
  type: "object",
  oneOf: [
    {
      properties: { class: { const: "free" } },
      required: ["class"],
      additionalProperties: false,
    },
    {
      properties: { usd_micros: { type: "integer", minimum: 1 } },
      required: ["usd_micros"],
      additionalProperties: false,
    },
    {
      properties: {
        kind: { const: "unknown" },
        unit: { type: "string", minLength: 1, maxLength: 40 },
        limit: { type: "number", minimum: 0 },
        estimate: { type: "number", minimum: 0 },
        note: { type: "string", maxLength: 160 },
      },
      required: ["kind", "unit"],
      additionalProperties: false,
    },
  ],
} as const

/** The JSON Schema of measured usage in a commit answer. */
export const MEASURED_COST_SCHEMA = {
  type: "object",
  properties: {
    units: { type: "array", items: UNIT_COUNT_SCHEMA },
    usd_micros: { type: "integer", minimum: 1 },
  },
  additionalProperties: false,
} as const

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value)
const UNIT_NAME = /^[a-z][a-z0-9-]{0,31}$/
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

/** Exact USD decimal to whole safe integer microdollars, or undefined when it cannot convert exactly. */
function usdMicrosOf(value: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return undefined
  if (value === 0) return 0
  const text = String(value)
  const match = /^(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(text)
  if (match === null) return undefined
  const whole = match[1] ?? ""
  const fraction = match[2] ?? ""
  const exponent = match[3] === undefined ? 0 : Number(match[3])
  if (!Number.isSafeInteger(exponent)) return undefined
  const digits = BigInt(`${whole}${fraction}`)
  const scale = exponent - fraction.length + 6
  let micros: bigint
  if (scale >= 0) {
    if (scale > 400) return undefined
    micros = digits * 10n ** BigInt(scale)
  } else {
    if (-scale > 400) return undefined
    const divisor = 10n ** BigInt(-scale)
    if (digits % divisor !== 0n) return undefined
    micros = digits / divisor
  }
  if (micros > BigInt(Number.MAX_SAFE_INTEGER)) return undefined
  return Number(micros)
}

function amountOf(value: unknown): { readonly ok: true; readonly usd_micros: number } | { readonly ok: false; readonly problem: string } {
  if (!isRecord(value)) return { ok: false, problem: "the amount must be an object" }
  const keys = Object.keys(value)
  if (keys.length !== 1 || (keys[0] !== "usd_micros" && keys[0] !== "usd")) {
    return { ok: false, problem: "the amount must state exactly one of usd_micros or usd" }
  }
  if (keys[0] === "usd_micros") {
    const micros = value["usd_micros"]
    if (!(typeof micros === "number" && Number.isSafeInteger(micros) && micros >= 0)) {
      return { ok: false, problem: "usd_micros must be a safe non-negative integer" }
    }
    return { ok: true, usd_micros: micros }
  }
  const micros = usdMicrosOf(value["usd"])
  if (micros === undefined) return { ok: false, problem: "usd must convert exactly to whole safe integer microdollars" }
  return { ok: true, usd_micros: micros }
}

function priceOf(value: unknown, now: number): { readonly ok: true; readonly price: PriceProvenance } | { readonly ok: false; readonly problem: string } {
  if (!isRecord(value)) return { ok: false, problem: "price provenance must be an object" }
  const keys = Object.keys(value)
  if (keys.length !== 3 || keys.some((key) => key !== "source" && key !== "retrieved" && key !== "revision")) {
    return { ok: false, problem: "price provenance must state source, retrieved and revision" }
  }
  const source = value["source"]
  if (typeof source !== "string" || source.length === 0 || source.length > 2048) {
    return { ok: false, problem: "price source must be a non-empty URL" }
  }
  let url: URL
  try {
    url = new URL(source)
  } catch {
    return { ok: false, problem: "price source must be a real URL" }
  }
  if (url.protocol !== "https:" || url.hostname === "" || url.username !== "" || url.password !== "") {
    return { ok: false, problem: "price source must be an https URL with no credentials" }
  }
  const retrieved = value["retrieved"]
  if (typeof retrieved !== "string" || !ISO_DATE.test(retrieved)) {
    return { ok: false, problem: "price retrieval date must be an ISO date" }
  }
  const parsed = Date.parse(`${retrieved}T00:00:00.000Z`)
  if (!Number.isFinite(parsed) || new Date(parsed).toISOString().slice(0, 10) !== retrieved) {
    return { ok: false, problem: "price retrieval date is not a real date" }
  }
  if (parsed > now + 86_400_000) return { ok: false, problem: "price retrieval date is in the future" }
  const revision = value["revision"]
  if (typeof revision !== "string" || revision.trim() === "" || revision.length > 200) {
    return { ok: false, problem: "price revision must be a non-empty string" }
  }
  return { ok: true, price: { source, retrieved, revision } }
}

function unitsOf(value: unknown): CostUnitCount[] | undefined {
  if (!Array.isArray(value)) return undefined
  const seen = new Set<string>()
  const units: CostUnitCount[] = []
  for (const entry of value) {
    if (!isRecord(entry) || Object.keys(entry).some((key) => key !== "per" && key !== "count")) return undefined
    const per = entry["per"]
    const count = entry["count"]
    if (typeof per !== "string" || !UNIT_NAME.test(per) || seen.has(per)) return undefined
    if (!(typeof count === "number" && Number.isSafeInteger(count) && count >= 0)) return undefined
    seen.add(per)
    units.push({ per, count })
  }
  return units
}

function samePrice(left: PriceProvenance, right: PriceProvenance): boolean {
  return left.source === right.source && left.retrieved === right.retrieved && left.revision === right.revision
}

/** Read a preview or stored plan cost, rejecting malformed shapes. */
function hasControlChar(text: string): boolean {
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i)
    if (code <= 0x1f || code === 0x7f) return true
  }
  return false
}

export function parsePlanCost(value: unknown): PlanCost | undefined {
  if (!isRecord(value)) return undefined
  const keys = Object.keys(value)
  if (keys.length === 1 && keys[0] === "class" && value["class"] === "free") return { class: "free" }
  if (value["kind"] === "unknown") {
    const allowed = new Set(["kind", "unit", "limit", "estimate", "note"])
    if (keys.some((key) => !allowed.has(key))) return undefined
    const unit = value["unit"]
    if (typeof unit !== "string" || unit.trim() === "" || unit.length > 40 || hasControlChar(unit)) return undefined
    const limit = value["limit"]
    const estimate = value["estimate"]
    for (const field of [limit, estimate]) {
      if (field !== undefined && !(typeof field === "number" && Number.isFinite(field) && field >= 0)) return undefined
    }
    const note = value["note"]
    if (note !== undefined && (typeof note !== "string" || note.length > 160)) return undefined
    return {
      kind: "unknown",
      unit,
      ...(limit === undefined ? {} : { limit: limit as number }),
      ...(estimate === undefined ? {} : { estimate: estimate as number }),
      ...(note === undefined ? {} : { note: note as string }),
    }
  }
  if (keys.length !== 1 || keys[0] !== "usd_micros") return undefined
  const micros = value["usd_micros"]
  if (!(typeof micros === "number" && Number.isSafeInteger(micros) && micros > 0)) return undefined
  return { usd_micros: micros }
}

const BOUND_NEXT =
  "Have the host supply reviewed X pricing with its source and date, a finite microdollar bound and its current ceiling before allowing any charge; do not invent a price or widen permissions."
const NO_RETRY_NEXT =
  "Do not retry or plan a duplicate automatically; keep the reservation and reconcile X's measured usage before any new paid call."

const budgetRefusal = (what: string, next = BOUND_NEXT): RegisterError => new RegisterError(refusal("BUDGET_EXCEEDED", what, next))

function uncertainRefusal(method: string, problem: string, code: "UNAVAILABLE" | "BUDGET_EXCEEDED" = "UNAVAILABLE"): RegisterError {
  return new RegisterError(
    refusal(code, `X's ${method} was dispatched, and the outcome is uncertain: ${problem}`, NO_RETRY_NEXT),
  )
}

/** Build the base cost request for one exact method or action route. */
export function costRequestOf(
  manifest: Manifest,
  method: string,
  call: Pick<MethodCall, "account" | "door" | "sessionID">,
  units: readonly CostUnitCount[],
  options: { readonly action?: string | undefined; readonly targets?: readonly { readonly account: string; readonly tools: readonly string[] }[] | undefined } = {},
): CostRequestBase {
  const targets = options.targets ?? [{ account: call.account, tools: manifest.methods[method]?.operations ?? [] }]
  return {
    plugin: manifest.plugin.name,
    method,
    ...(options.action === undefined ? {} : { action: options.action }),
    door: call.door,
    sessionID: call.sessionID,
    account: call.account,
    targets,
    units,
  }
}

function checkQuote(raw: unknown, now: number): { readonly ok: true; readonly quote: CostQuote } | { readonly ok: false; readonly problem: string } {
  if (!isRecord(raw)) return { ok: false, problem: "the host cost authority returned no quote object" }
  const keys = Object.keys(raw)
  if (keys.length !== 3 || keys.some((key) => key !== "bound" && key !== "ceiling" && key !== "price")) {
    return { ok: false, problem: "the quote must state exactly bound, ceiling and price provenance" }
  }
  const bound = amountOf(raw["bound"])
  if (!bound.ok) return { ok: false, problem: `bound: ${bound.problem}` }
  const ceiling = amountOf(raw["ceiling"])
  if (!ceiling.ok) return { ok: false, problem: `ceiling: ${ceiling.problem}` }
  if (bound.usd_micros <= 0) return { ok: false, problem: "the paid bound must be positive" }
  if (bound.usd_micros > ceiling.usd_micros) {
    return { ok: false, problem: `the bound ${bound.usd_micros} micros exceeds the current ceiling ${ceiling.usd_micros} micros` }
  }
  const price = priceOf(raw["price"], now)
  if (!price.ok) return { ok: false, problem: price.problem }
  return {
    ok: true,
    quote: { bound: { usd_micros: bound.usd_micros }, ceiling: { usd_micros: ceiling.usd_micros }, price: price.price },
  }
}

async function resolveQuote(
  authority: CostAuthority | undefined,
  base: CostRequestBase,
  checkpoint: CostRequest["checkpoint"],
  approved: CostAmount | undefined,
  now: number,
): Promise<CostQuote> {
  if (authority === undefined) {
    throw budgetRefusal(`X's ${base.method} has no trusted host cost authority, so no paid X call was made`)
  }
  let raw: unknown
  try {
    raw = await authority.quote({ ...base, checkpoint, ...(approved === undefined ? {} : { approved }) })
  } catch (error) {
    throw budgetRefusal(
      `the host cost authority failed while checking X's ${base.method}, so no paid X call was made: ${redactReason(error instanceof Error ? error.message : String(error))}`,
    )
  }
  if (raw === false || raw === undefined || raw === null) {
    throw budgetRefusal(`the host cost authority did not authorise a finite priced bound for X's ${base.method}, so no paid X call was made`)
  }
  const checked = checkQuote(raw, now)
  if (!checked.ok) {
    throw budgetRefusal(`the host cost authority for X's ${base.method} returned no enforceable quote: ${checked.problem}, so no paid X call was made`)
  }
  return checked.quote
}

/** The unknown-price cost for one charged action: its vendor unit and finite unit limit, never a zero USD amount. */
function unknownPlanCost(base: CostRequestBase): UnknownPlanCost {
  const posts = base.units.some((unit) => unit.per === "post")
  const total = base.units.reduce((sum, unit) => sum + unit.count, 0)
  return {
    kind: "unknown",
    unit: posts ? "posts" : "calls",
    limit: total > 0 ? total : 1,
    note: "X's effective per-call USD price depends on app type and UTC-day deduplication; the limit bounds metered units.",
  }
}

/**
 * Give a preview its finite host-verified USD microdollar bound, or the contract's unknown-price cost when stock
 * OpenCode supplies no host pricing authority.
 */
export async function previewCost(authority: CostAuthority | undefined, base: CostRequestBase, now: number): Promise<PlanCost> {
  if (authority === undefined) return unknownPlanCost(base)
  const quote = await resolveQuote(authority, base, "preview", undefined, now)
  return { usd_micros: quote.bound.usd_micros }
}

/**
 * Preflight a paid read and revalidate its bound against the host's current ceiling right before dispatch. Without a
 * host cost authority the read runs unhosted and its measured units are settled against the planned unit limit.
 */
export async function beginPaidRead(
  authority: CostAuthority | undefined,
  base: CostRequestBase,
  now: number,
): Promise<CostQuote | undefined> {
  if (authority === undefined) return undefined
  const preflight = await resolveQuote(authority, base, "preflight", undefined, now)
  const dispatch = await resolveQuote(authority, base, "dispatch", preflight.bound, now)
  if (!samePrice(preflight.price, dispatch.price)) {
    throw budgetRefusal(`the host's current X price provenance changed while checking ${base.method}, so no paid X call was made`)
  }
  if (dispatch.bound.usd_micros > preflight.bound.usd_micros) {
    throw budgetRefusal(
      `the host cost bound for X's ${base.method} rose from ${preflight.bound.usd_micros} to ${dispatch.bound.usd_micros} micros before dispatch, so no paid X call was made`,
    )
  }
  if (dispatch.ceiling.usd_micros < preflight.bound.usd_micros) {
    throw budgetRefusal(
      `the host's current ceiling ${dispatch.ceiling.usd_micros} micros is below the authorised bound ${preflight.bound.usd_micros} micros for X's ${base.method}, so no paid X call was made`,
    )
  }
  return { bound: preflight.bound, ceiling: dispatch.ceiling, price: dispatch.price }
}

/** Read the host-authorised bound a stored preview plan carries, or undefined for an unhosted unknown-price plan. */
export function approvedPlanBound(cost: PlanCost | undefined, expected: readonly CostUnitCount[], method: string, now: number): ApprovedPlanBound | undefined {
  if (cost === undefined || "class" in cost) {
    throw budgetRefusal(`the stored plan for X's ${method} has no cost bound, so no X call was made`)
  }
  if ("kind" in cost) {
    const keys = Object.keys(cost)
    if (cost.kind !== "unknown" || typeof cost.unit !== "string" || cost.unit.trim() === "") {
      throw budgetRefusal(`the stored plan for X's ${method} has an invalid unknown-price cost, so no X call was made`)
    }
    if (keys.some((key) => !["kind", "unit", "limit", "estimate", "note"].includes(key))) {
      throw budgetRefusal(`the stored plan for X's ${method} carries an unknown-price field, so no X call was made`)
    }
    void expected
    void now
    return undefined
  }
  const bound = amountOf({ usd_micros: cost.usd_micros })
  if (!bound.ok || bound.usd_micros <= 0) {
    throw budgetRefusal(`the stored plan for X's ${method} has no positive finite microdollar bound, so no X call was made`)
  }
  void now
  return { bound: { usd_micros: bound.usd_micros }, units: expected }
}

/**
 * Revalidate an approved plan's USD bound against the host's current ceiling before dispatch. An unhosted unknown-price
 * plan needs no USD revalidation; a host authority refuses one because hosted paths stay strictly USD-bounded.
 */
export async function verifyPaidCommit(
  authority: CostAuthority | undefined,
  base: CostRequestBase,
  approved: ApprovedPlanBound | undefined,
  now: number,
): Promise<CostQuote | undefined> {
  if (approved === undefined) {
    if (authority !== undefined) {
      throw budgetRefusal(
        `the stored plan for X's ${base.method} carries an unknown-price cost, which a host execution authority does not accept; preview it again with a finite USD bound`,
      )
    }
    return undefined
  }
  if (authority === undefined) {
    throw budgetRefusal(
      `the stored plan for X's ${base.method} carries a USD bound, and no trusted host cost authority is present to revalidate it; preview it again`,
    )
  }
  const check = async (checkpoint: "preflight" | "dispatch"): Promise<CostQuote> => {
    const quote = await resolveQuote(authority, base, checkpoint, approved.bound, now)
    if (quote.bound.usd_micros > approved.bound.usd_micros) {
      throw budgetRefusal(
        `the host's current X bound ${quote.bound.usd_micros} micros exceeds the approved plan bound ${approved.bound.usd_micros} micros for ${base.method}, so no X call was made; plan the change again`,
      )
    }
    if (quote.ceiling.usd_micros < approved.bound.usd_micros) {
      throw budgetRefusal(
        `the host's current ceiling ${quote.ceiling.usd_micros} micros is below the approved plan bound ${approved.bound.usd_micros} micros for ${base.method}, so no X call was made`,
      )
    }
    return quote
  }
  const preflight = await check("preflight")
  const dispatch = await check("dispatch")
  if (!samePrice(preflight.price, dispatch.price)) {
    throw budgetRefusal(`the host's current X price provenance changed while checking ${base.method}, so no paid X call was made`)
  }
  return { ...dispatch, ceiling: dispatch.ceiling }
}

function countsOf(counts: { readonly posts: number; readonly authors: number; readonly users: number; readonly conversations: number; readonly trends: number; readonly lists: number }): readonly CostUnitCount[] {
  return [
    { per: "post", count: counts.posts },
    { per: "author", count: counts.authors },
    { per: "user", count: counts.users },
    { per: "conversation", count: counts.conversations },
    { per: "trend", count: counts.trends },
    { per: "list", count: counts.lists },
  ]
}

/** Verify the counts X returned stay valid and within the finite unit bound authorised before the read. */
export function settleReadCounts(
  counts: { readonly posts: number; readonly authors: number; readonly users: number; readonly conversations: number; readonly trends: number; readonly lists: number },
  planned: readonly CostUnitCount[],
  method: string,
): CostUnitCount[] {
  const raw = countsOf(counts)
  for (const unit of raw) {
    if (!(typeof unit.count === "number" && Number.isSafeInteger(unit.count) && unit.count >= 0)) {
      throw uncertainRefusal(method, `the provider returned an invalid ${unit.per} usage count`)
    }
  }
  const allowed = new Map(planned.map((unit) => [unit.per, unit.count] as const))
  for (const unit of raw) {
    const limit = allowed.get(unit.per) ?? 0
    if (unit.count > limit) {
      throw new RegisterError(
        refusal(
          "BUDGET_EXCEEDED",
          `X's ${method} was dispatched, and the outcome is uncertain: the measured ${unit.per} usage ${unit.count} exceeds the authorised bound ${limit}`,
          NO_RETRY_NEXT,
        ),
      )
    }
  }
  return raw.filter((unit) => unit.count > 0)
}

function measuredFromRaw(raw: unknown): {
  readonly ok: true
  readonly units?: readonly CostUnitCount[] | undefined
  readonly usd_micros?: number | undefined
} | {
  readonly ok: false
  readonly problem: string
} {
  if (!isRecord(raw)) return { ok: false, problem: "the provider returned no measured usage object" }
  const keys = Object.keys(raw)
  if (keys.length === 0 || keys.some((key) => key !== "units" && key !== "usd" && key !== "usd_micros")) {
    return { ok: false, problem: "measured usage has no recognised field" }
  }
  const hasUsd = raw["usd"] !== undefined
  const hasMicros = raw["usd_micros"] !== undefined
  if (hasUsd && hasMicros) return { ok: false, problem: "measured usage states both usd and usd_micros" }
  let micros: number | undefined
  if (hasMicros) {
    const value = raw["usd_micros"]
    if (!(typeof value === "number" && Number.isSafeInteger(value) && value >= 0)) {
      return { ok: false, problem: "measured usd_micros must be a safe non-negative integer" }
    }
    micros = value
  }
  if (hasUsd) {
    micros = usdMicrosOf(raw["usd"])
    if (micros === undefined) return { ok: false, problem: "measured usd must convert exactly to whole safe integer microdollars" }
  }
  let units: CostUnitCount[] | undefined
  if (raw["units"] !== undefined) {
    units = unitsOf(raw["units"])
    if (units === undefined || units.length === 0) return { ok: false, problem: "measured units must be a non-empty list of unit counts" }
  }
  if (units === undefined && micros === undefined) return { ok: false, problem: "measured usage is missing" }
  if (micros !== undefined && micros <= 0) return { ok: false, problem: "measured USD usage is zero for a paid operation" }
  return {
    ok: true,
    ...(units === undefined ? {} : { units }),
    ...(micros === undefined ? {} : { usd_micros: micros }),
  }
}

/**
 * Verify a paid commit's independently measured usage against the exact planned units, the approved bound and the
 * host's current ceiling. When no usage is returned and the plan carries no USD bound (as on stock OpenCode MCP tools),
 * return `{}` so the commit succeeds without inventing usage. Missing usage on a USD-bounded plan, or malformed,
 * contradictory or over-bound usage, leaves the outcome uncertain.
 */
export function settleCommitUsage(
  raw: unknown,
  expected: readonly CostUnitCount[],
  boundMicros: number | undefined,
  ceilingMicros: number | undefined,
  extraUnits: readonly CostUnitCount[] = [],
  method: string,
): MeasuredCost {
  if (raw === undefined && boundMicros === undefined && ceilingMicros === undefined) {
    return {}
  }
  const measured = measuredFromRaw(raw)
  if (!measured.ok) throw uncertainRefusal(method, measured.problem)
  const combined = new Map<string, number>()
  for (const unit of [...extraUnits, ...(measured.units ?? [])]) {
    combined.set(unit.per, (combined.get(unit.per) ?? 0) + unit.count)
  }
  let units: CostUnitCount[] | undefined
  if (measured.units !== undefined) {
    const expectedMap = new Map(expected.map((unit) => [unit.per, unit.count] as const))
    for (const unit of expected) {
      if ((combined.get(unit.per) ?? 0) !== unit.count) {
        throw uncertainRefusal(method, `the provider reported ${unit.per} units that do not match the planned ${unit.count}`)
      }
    }
    for (const per of combined.keys()) {
      if (!expectedMap.has(per)) throw uncertainRefusal(method, `the provider reported an unplanned ${per} unit`)
    }
    units = [...expected.map((unit) => ({ per: unit.per, count: combined.get(unit.per) ?? 0 }))]
  }
  if (measured.usd_micros !== undefined) {
    if (boundMicros !== undefined && measured.usd_micros > boundMicros) {
      throw uncertainRefusal(method, `the measured charge ${measured.usd_micros} micros exceeds the approved bound ${boundMicros} micros`, "BUDGET_EXCEEDED")
    }
    if (ceilingMicros !== undefined && measured.usd_micros > ceilingMicros) {
      throw uncertainRefusal(method, `the measured charge ${measured.usd_micros} micros exceeds the current ceiling ${ceilingMicros} micros`, "BUDGET_EXCEEDED")
    }
  }
  return {
    ...(units === undefined ? {} : { units }),
    ...(measured.usd_micros === undefined ? {} : { usd_micros: measured.usd_micros }),
  }
}

/** The read units a metered provider has actually returned so far. */
export function meterUnits(counts: { readonly posts: number; readonly authors: number; readonly users: number; readonly conversations: number; readonly trends: number; readonly lists: number }): CostUnitCount[] {
  return countsOf(counts).filter((unit) => unit.count > 0)
}
