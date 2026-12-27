// Synthetic test-only paid-cost authority. Its pricing URL, date, revision and microdollar bound are invented test
// data, not X pricing, and production `src/index.ts` wires no cost authority.
import type { CostAuthority, CostQuote, CostRequest } from "../../src/handlers/paid.js"

/** Clearly synthetic provenance for tests; never a real provider price claim. */
export const SYNTHETIC_PRICE = {
  source: "https://pricing.invalid/x-fixture",
  retrieved: "2026-11-25",
  revision: "fixture-1",
} as const

/** The synthetic upper bound in microdollars for one test operation. */
export const SYNTHETIC_BOUND = 250_000
/** The synthetic current host ceiling in microdollars. */
export const SYNTHETIC_CEILING = 5_000_000

/** One synthetic quote with a finite bound, ceiling and provenance; tests may override any checkpoint's answer. */
export function syntheticCostAuthority(
  options: {
    readonly quote?: (request: CostRequest) => unknown
  } = {},
): CostAuthority {
  return {
    quote(request: CostRequest): CostQuote | false | undefined {
      if (options.quote !== undefined) return options.quote(request) as CostQuote | false | undefined
      return {
        bound: { usd_micros: SYNTHETIC_BOUND },
        ceiling: { usd_micros: SYNTHETIC_CEILING },
        price: SYNTHETIC_PRICE,
      }
    },
  }
}

/** The default synthetic test authority: fixed invented quote and provenance, not production authority. */
export const SYNTHETIC_COST_AUTHORITY: CostAuthority = syntheticCostAuthority()
