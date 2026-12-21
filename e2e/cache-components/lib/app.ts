import { Seam } from "effect-seam"
import { Effect, Layer, Tracer } from "effect"
import { log } from "./log"

// Seam.prerenderClock keeps Effect's spans and logs off Date.now().
export const App = Seam.make(Seam.prerenderClock, { key: "cc" })

// The same, with a tracer backend installed, so seam opens a span per entry.
const Spans = Layer.succeed(Tracer.Tracer, Tracer.make({ span: (options) => new Tracer.NativeSpan(options) }))
export const Traced = Seam.make(Layer.mergeAll(Seam.prerenderClock, Spans), { key: "cc-traced" })

// A layer with a background fiber that calls fetch, as a poller or a token
// refresher would. Each round logs when it starts and how it ends.
const Poller = Layer.effectDiscard(Effect.gen(function*() {
  const port = process.env.SEAM_E2E_PORT
  log({ ev: "bg-build", phase: process.env.NEXT_PHASE ?? "" })
  if (!port) return
  yield* Effect.gen(function*() {
    yield* Effect.sleep("300 millis")
    log({ ev: "bg-fetch-start" })
    const response = yield* Effect.tryPromise(() => fetch(`http://localhost:${port}/api/plain`))
    log({ ev: "bg-fetch", status: response.status })
  }).pipe(
    Effect.catch((error) => Effect.sync(() => log({ ev: "bg-fetch-error", error: String(error) }))),
    Effect.forever,
    Effect.forkScoped,
  )
}))
export const Polling = Seam.make(Layer.mergeAll(Seam.prerenderClock, Poller), { key: "cc-bg" })
