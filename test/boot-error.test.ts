// SPEC D41: Next.js writes to the message of what a boot or a route throws. A
// layer's error often refuses that, and then nobody learns what was missing.
import { afterEach, expect, it, vi } from "@effect/vitest"
import { Config, Effect, Layer, Schema } from "effect"
import { HttpRouter, HttpServerResponse } from "effect/http"
import * as Runtime from "../src/internal/runtime.ts"
import { Seam } from "../src/index.ts"
import { inRequest } from "./helpers.ts"

afterEach(() => {
  vi.restoreAllMocks()
  return Runtime.resetAll()
})

const noVariable = Layer.effectDiscard(Config.String("SEAM_TEST_DATABASE_URL"))
const badRow = Layer.effectDiscard(Schema.decodeUnknownEffect(Schema.Struct({ port: Schema.Int }))({ port: "x" }))

/** What Next.js does with it: read the message, and write it back with more words. */
const asNext = (error: unknown) => {
  const thrown = error as { message: string }
  thrown.message = `An error occurred while loading instrumentation hook: ${thrown.message}`
  return thrown.message
}
const rejection = (promise: Promise<unknown>) => promise.then(() => expect.unreachable(), (error: unknown) => error)

it.each<[string, Layer.Layer<never, unknown>, string]>([["a missing variable", noVariable, "SEAM_TEST_DATABASE_URL"], ["a schema error", badRow, 'at ["port"]']])(
  "App.ready() says what the layer lacks: %s",
  async (_name, layer, words) => {
    const App = Seam.make(layer)
    expect(asNext(await rejection(App.ready()))).toContain(words)
  },
)

it("App.api says why its routes could not be built", async () => {
  const App = Seam.make(Layer.empty)
  const { GET } = App.api(Layer.mergeAll(HttpRouter.add("GET", "/*", Effect.succeed(HttpServerResponse.text("ok"))), badRow))
  const error = await rejection(inRequest({}, () => GET(new Request("http://x/api/a"), { params: Promise.resolve({}) })))
  expect(asNext(error)).toContain('at ["port"]')
})
