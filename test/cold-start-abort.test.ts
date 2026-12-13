// A route whose client left during a cold start. The program starts
// synchronously once the layer is built, so `ran` is set before the abort lands.
import { afterEach, describe, expect, it } from "@effect/vitest"
import { vi } from "vitest"
import { Context, Effect, Layer } from "effect"
import * as Runtime from "../src/internal/runtime.ts"
import { Seam } from "../src/index.ts"
import { inRequest } from "./helpers.ts"

afterEach(() => Runtime.resetAll())

class Probe extends Context.Service<Probe, { readonly id: number }>()("test/ColdStartAbortProbe") {}

describe("a route whose client left during a cold start", () => {
  it("answers 499 without logging an error, and never runs past the first await", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined)
    const ran: Array<string> = []
    try {
      const Slow = Layer.effect(Probe, Effect.as(Effect.sleep(30), Probe.of({ id: 1 })))
      const App = Seam.make(Slow, { key: "cold-abort" })
      const GET = App.route(Effect.gen(function*() {
        yield* Probe
        ran.push("started")
        yield* Effect.sleep(10)
        ran.push("finished")
        return new Response("ok")
      }))
      const controller = new AbortController()
      const pending = inRequest({}, () => GET(new Request("http://x/", { signal: controller.signal }), { params: Promise.resolve({}) }))
      setTimeout(() => controller.abort(), 5)
      expect((await pending).status).toBe(499)
      expect(ran).toEqual(["started"])
      expect(error).not.toHaveBeenCalled()
    } finally {
      error.mockRestore()
    }
  })
})
