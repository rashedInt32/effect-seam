import { Seam } from "@rashed.parvez/seam"
import { Effect } from "effect"
import { expect, it } from "vitest"

it("reads a header through the test layer", async () => {
  const who = await Effect.runPromise(
    Seam.header("x-who").pipe(Effect.provide(Seam.testLayer({ headers: { "x-who": "vitest" } }))),
  )
  expect(who).toBe("vitest")
})
