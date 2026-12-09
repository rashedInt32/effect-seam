// lib/greeting.test.ts
import { describe, expect, it } from "@effect/vitest"
import { Seam } from "effect-seam"
import { Effect } from "effect"
import { greeting } from "./greeting"

describe("greeting", () => {
  // A stand-in request, with the header the code reads.
  const request = Seam.testLayer({ headers: { "x-who": "ada" } })

  it.effect("greets the caller from the x-who header", () =>
    Effect.gen(function*() {
      expect(yield* greeting).toBe("hello ada")
      // A cookie the code set can be read back.
      expect(yield* Seam.cookie("greeted")).toBe("ada")
    }).pipe(Effect.provide(request)))
})
