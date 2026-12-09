import { Seam } from "effect-seam"
import { SeamTest } from "effect-seam/testing"
import { Effect, Layer } from "effect"
import { expect, it } from "vitest"

it("reads a header through the test layer", async () => {
  const who = await Effect.runPromise(
    Seam.header("x-who").pipe(Effect.provide(Seam.testLayer({ headers: { "x-who": "vitest" } }))),
  )
  expect(who).toBe("vitest")
})

it("renders a page through SeamTest, with the real next/headers", async () => {
  const App = Seam.make(Layer.empty, { key: "pack-test" })
  const Page = App.page(() => Effect.map(Seam.cookie("who"), (who) => `hi ${who}`))
  const outcome = await SeamTest.page(Page, { cookies: { who: "pack" } })
  expect(outcome).toEqual({ _tag: "Rendered", node: "hi pack" })
})
