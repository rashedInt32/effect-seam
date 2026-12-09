// Audit C4: a service missing at run time names the app key. The types check
// each App's layer, so the likely cause is two Seam.make calls sharing a key.
import { afterEach, describe, expect, it } from "@effect/vitest"
import { Context, Effect, Layer } from "effect"
import * as Runtime from "../src/internal/runtime.ts"
import { Seam } from "../src/index.ts"
import { inRequest, thrown } from "./helpers.ts"

afterEach(() => Runtime.resetAll())

class Notes extends Context.Service<Notes, { readonly count: number }>()("test/Notes") {}
class Mailer extends Context.Service<Mailer, { readonly sent: number }>()("test/Mailer") {}

const props = { params: Promise.resolve({}), searchParams: Promise.resolve({}) }

/** The first app's entry points run on the second app's runtime: both use the key "shared". */
const collide = () => {
  const First = Seam.make(Layer.succeed(Notes, { count: 1 }), { key: "shared" })
  Seam.make(Layer.succeed(Mailer, { sent: 0 }), { key: "shared" })
  return First
}

describe("a service missing at run time", () => {
  it("names the service, the key and the fix in the thrown error", async () => {
    const App = collide()
    const Page = App.page(Effect.gen(function*() {
      const notes = yield* Notes
      return String(notes.count)
    }))
    const error = await thrown(() => inRequest({}, () => Page(props))) as Error
    expect(error.message).toContain(`seam: the runtime for the key "shared" has no test/Notes`)
    expect(error.message).toContain("Seam.make")
    expect(error.message).toContain("own key")
    expect(error.stack?.split("\n")[0]).toContain("seam: the runtime")
  })

  it("names them in what the error reporter sees for a route", async () => {
    const reports: Array<string> = []
    const First = Seam.make(
      Layer.mergeAll(
        Layer.succeed(Notes, { count: 1 }),
        Layer.succeed(Seam.ErrorReporter, { report: ({ cause }) => Effect.sync(() => reports.push(String(cause))) }),
      ),
      { key: "shared" },
    )
    Seam.make(
      Layer.succeed(Seam.ErrorReporter, { report: ({ cause }) => Effect.sync(() => reports.push(String(cause))) }),
      { key: "shared" },
    )
    const GET = First.route(Effect.gen(function*() {
      const notes = yield* Notes
      return new Response(String(notes.count))
    }))
    const original = console.error
    console.error = () => {}
    try {
      const response = await inRequest({}, () => GET(new Request("http://x/a"), { params: Promise.resolve({}) }))
      expect(response.status).toBe(500)
    } finally {
      console.error = original
    }
    expect(reports).toHaveLength(1)
    expect(reports[0]).toContain(`seam: the runtime for the key "shared" has no test/Notes`)
  })

  it("leaves other defects alone", async () => {
    const App = Seam.make(Layer.empty, { key: "plain" })
    const Page = App.page(Effect.die(new Error("boom")))
    const error = await thrown(() => inRequest({}, () => Page(props))) as Error
    expect(error.message).toBe("boom")
  })
})
