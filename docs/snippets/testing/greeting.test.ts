// lib/greeting.test.ts
import { describe, expect, it } from "@effect/vitest"
import { Seam } from "effect-seam"
import { Effect } from "effect"
import { greeting } from "./greeting"

describe("greeting", () => {
  it.effect("greets the caller from the x-who header", () =>
    Effect.gen(function*() {
      expect(yield* greeting).toBe("hello ada")
      expect(yield* Seam.cookie("greeted")).toBe("ada")
    }).pipe(Effect.provide(Seam.testLayer({ headers: { "x-who": "ada" } }))))
})
