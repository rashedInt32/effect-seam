import { describe, expect, it } from "@effect/vitest"
import { Duration } from "effect"
import { Seam } from "../src/index.ts"

describe("Seam.cacheControl (SPEC D25)", () => {
  it("builds a public header with ages in seconds", () => {
    expect(Seam.cacheControl({ visibility: "public", maxAge: "1 minute", staleWhileRevalidate: "1 day" }))
      .toBe("public, max-age=60, stale-while-revalidate=86400")
  })

  it("puts s-maxage and the flags in a fixed order", () => {
    expect(Seam.cacheControl({
      visibility: "public",
      immutable: true,
      mustRevalidate: true,
      staleIfError: "1 hour",
      sMaxAge: "10 minutes",
      maxAge: "0 seconds",
      noCache: true,
    })).toBe("public, no-cache, max-age=0, s-maxage=600, stale-if-error=3600, must-revalidate, immutable")
  })

  it("builds a private header, and takes Duration values", () => {
    expect(Seam.cacheControl({ visibility: "private", maxAge: Duration.minutes(5) })).toBe("private, max-age=300")
  })

  it("rounds a fraction of a second down", () => {
    expect(Seam.cacheControl({ visibility: "private", maxAge: "1500 millis" })).toBe("private, max-age=1")
  })

  it("caps an age at 2^31 seconds, so the header stays digits only (RFC 9111 1.2.2)", () => {
    expect(Seam.cacheControl({ visibility: "public", maxAge: Duration.seconds(1e21) }))
      .toBe("public, max-age=2147483648")
  })

  it("throws a seam error for a bare number or an age it can't parse, naming the option", () => {
    expect(() => Seam.cacheControl({ visibility: "public", maxAge: 60 as never }))
      .toThrow(/seam: cacheControl maxAge must be a duration such as "1 minute", not a number/)
    expect(() => Seam.cacheControl({ visibility: "public", staleIfError: "1e21 seconds" }))
      .toThrow(/seam: cacheControl staleIfError/)
  })

  it("says no-store alone", () => {
    expect(Seam.cacheControl({ noStore: true })).toBe("no-store")
  })

  it("throws for a negative or infinite age", () => {
    expect(() => Seam.cacheControl({ visibility: "public", maxAge: "-5 seconds" }))
      .toThrow(/seam: cacheControl maxAge must be a finite duration, zero or more/)
    expect(() => Seam.cacheControl({ visibility: "public", sMaxAge: Duration.infinity }))
      .toThrow(/sMaxAge must be a finite duration/)
  })

  it("throws when visibility is missing, which plain JavaScript could do", () => {
    const options = { maxAge: "1 minute" } as unknown as Seam.CacheControlOptions
    expect(() => Seam.cacheControl(options)).toThrow(/seam: cacheControl needs visibility "public" or "private", or noStore/)
  })

  it("rejects risky shapes at compile time", () => {
    // Never called: typecheck runs over this file and checks each line fails to compile.
    const typeOnly = () => {
      // @ts-expect-error a private response has no shared-cache age
      Seam.cacheControl({ visibility: "private", sMaxAge: "1 minute" })
      // @ts-expect-error a bare number is ambiguous: Effect reads milliseconds, HTTP seconds
      Seam.cacheControl({ visibility: "public", maxAge: 60 })
      // @ts-expect-error visibility is required
      Seam.cacheControl({ maxAge: "1 minute" })
      // @ts-expect-error no-store stands alone
      Seam.cacheControl({ noStore: true, maxAge: "1 minute" })
    }
    expect(typeOnly).toBeTypeOf("function")
  })
})
