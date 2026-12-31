import { Seam } from "effect-seam"
import { Context, Effect, Layer, Tracer } from "effect"
import { log } from "./log"

// Seam.prerenderClock keeps Effect's spans and logs off Date.now().
// errorResponse and a reporter are set, and a GET that reads nothing still prerenders.
const Reporter = Layer.succeed(Seam.ErrorReporter, { report: ({ route }) => Effect.sync(() => log({ ev: "cc-report", route })) })
export const App = Seam.make(Layer.mergeAll(Seam.prerenderClock, Reporter), {
  key: "cc",
  errorResponse: ({ reason, status }) => Response.json({ error: reason }, { status }),
})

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

// A tracer that makes its ids when a span ends, as OtlpTracer does, under a
// service that keeps the context it was built in and runs its method there.
class ExportedSpan extends Tracer.NativeSpan {
  override end(...args: Parameters<Tracer.NativeSpan["end"]>) {
    super.end(...args)
    log({ ev: "span", name: this.name, spanId: this.spanId })
  }
}
const Exporter = Layer.succeed(Tracer.Tracer, Tracer.make({ span: (options) => new ExportedSpan(options) }))
export class Repo extends Context.Service<Repo, { readonly title: Effect.Effect<string> }>()("cc/Repo") {}
const RepoLive = Layer.effect(Repo, Effect.gen(function*() {
  const context = yield* Effect.context<never>()
  return Repo.of({ title: Effect.fn("Repo.title")(() => Effect.succeed("captured"))().pipe(Effect.provideContext(context)) })
}))
export const Captured = Seam.make(RepoLive.pipe(Layer.provideMerge(Exporter)), { key: "cc-captured" })
