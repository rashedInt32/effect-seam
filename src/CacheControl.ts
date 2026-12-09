/**
 * A `Cache-Control` header from typed parts. See SPEC D25.
 *
 * @since 0.2.0
 */
import { Duration } from "effect"

/**
 * An age, as an Effect duration: `"1 minute"` or `Duration.hours(1)`. Never a
 * bare number, since Effect reads one as milliseconds and HTTP as seconds.
 *
 * @since 0.2.0
 */
export type CacheAge = Duration.Duration | `${number} ${Duration.Unit}`

interface CacheCommon {
  /** `max-age`: how long any cache may serve the response. */
  readonly maxAge?: CacheAge | undefined
  /** `stale-while-revalidate`: how long a stale copy may serve while a fresh one loads. */
  readonly staleWhileRevalidate?: CacheAge | undefined
  /** `stale-if-error`: how long a stale copy may serve when the origin fails. */
  readonly staleIfError?: CacheAge | undefined
  /** `no-cache`: a cache may store it, but must check with the server before each use. */
  readonly noCache?: boolean | undefined
  /** `must-revalidate`: never serve it stale once `max-age` passes. */
  readonly mustRevalidate?: boolean | undefined
  /** `immutable`: the body never changes while fresh. */
  readonly immutable?: boolean | undefined
}

/**
 * What `Seam.cacheControl` takes. Visibility is required, so a private
 * response is never cached as public by omission.
 *
 * @since 0.2.0
 */
export type CacheControlOptions =
  | ({ readonly noStore: true } & { readonly [K in keyof CacheCommon | "visibility" | "sMaxAge"]?: never })
  | (CacheCommon & {
    /** Any cache may store it, a CDN included. */
    readonly visibility: "public"
    /** `s-maxage`: how long a shared cache, such as a CDN, may serve it. */
    readonly sMaxAge?: CacheAge | undefined
  })
  | (CacheCommon & {
    /** Only the user's browser may store it. */
    readonly visibility: "private"
  })

/** RFC 9111 1.2.2: the largest age a cache must understand. */
const MAX_SECONDS = 2147483648

const seconds = (name: string, age: CacheAge): number => {
  // Effect reads a bare number as milliseconds. A plain JavaScript caller means seconds.
  if (typeof age === "number") {
    throw new Error(`seam: cacheControl ${name} must be a duration such as "1 minute", not a number. Got ${String(age)}.`)
  }
  let duration: Duration.Duration
  try {
    duration = Duration.fromInputUnsafe(age)
  } catch {
    throw new Error(`seam: cacheControl ${name} must be a duration such as "1 minute". Got ${String(age)}.`)
  }
  if (!Duration.isFinite(duration) || Duration.isNegative(duration)) {
    throw new Error(`seam: cacheControl ${name} must be a finite duration, zero or more. Got ${String(age)}.`)
  }
  return Math.min(Math.floor(Duration.toSeconds(duration)), MAX_SECONDS)
}

/**
 * Builds a `Cache-Control` header value. Ages are Effect durations, rounded
 * down to whole seconds. A negative or infinite age throws.
 *
 * @example
 * return Response.json(jobs, {
 *   headers: { "Cache-Control": Seam.cacheControl({ visibility: "public", maxAge: "1 minute" }) },
 * })
 * // "public, max-age=60"
 *
 * @since 0.2.0
 */
export const cacheControl = (options: CacheControlOptions): string => {
  if ("noStore" in options && options.noStore === true) return "no-store"
  const parts = options as CacheCommon & { readonly visibility?: unknown; readonly sMaxAge?: CacheAge | undefined }
  if (parts.visibility !== "public" && parts.visibility !== "private") {
    throw new Error(`seam: cacheControl needs visibility "public" or "private", or noStore. Got ${String(parts.visibility)}.`)
  }
  const out: Array<string> = [parts.visibility]
  if (parts.noCache === true) out.push("no-cache")
  if (parts.maxAge !== undefined) out.push(`max-age=${seconds("maxAge", parts.maxAge)}`)
  if (parts.visibility === "public" && parts.sMaxAge !== undefined) out.push(`s-maxage=${seconds("sMaxAge", parts.sMaxAge)}`)
  if (parts.staleWhileRevalidate !== undefined) {
    out.push(`stale-while-revalidate=${seconds("staleWhileRevalidate", parts.staleWhileRevalidate)}`)
  }
  if (parts.staleIfError !== undefined) out.push(`stale-if-error=${seconds("staleIfError", parts.staleIfError)}`)
  if (parts.mustRevalidate === true) out.push("must-revalidate")
  if (parts.immutable === true) out.push("immutable")
  return out.join(", ")
}
