import { Context, Effect, Layer, Schedule, Schema } from "effect"
import { log } from "./log"
import { VERSION } from "./version"

/** One build of the app layer. The harness counts builds, ticks and disposals. */
export class Probe extends Context.Service<Probe, {
  readonly rt: string
  readonly version: string
}>()("fixture/Probe") {}

export const ProbeLive = Layer.effect(
  Probe,
  Effect.gen(function*() {
    const rt = crypto.randomUUID().slice(0, 6)
    const version = VERSION
    log({ ev: "build", rt, version })
    yield* Effect.addFinalizer(() => Effect.sync(() => log({ ev: "dispose", rt, version })))
    yield* Effect.sync(() => log({ ev: "tick", rt, version })).pipe(
      Effect.repeat(Schedule.spaced("500 millis")),
      Effect.forkScoped,
    )
    // A background fiber that calls fetch after the first request is over.
    const port = process.env.SEAM_E2E_PORT
    if (port) {
      yield* Effect.tryPromise(() => fetch(`http://localhost:${port}/api/health`)).pipe(
        Effect.tap((response) => Effect.sync(() => log({ ev: "bg-fetch", rt, status: response.status }))),
        Effect.catch((error) => Effect.sync(() => log({ ev: "bg-fetch-error", rt, error: String(error) }))),
        Effect.delay("1500 millis"),
        Effect.forkScoped,
      )
    }
    return Probe.of({ rt, version })
  }),
)

export class QueueFull extends Schema.TaggedError<QueueFull>()("QueueFull", {
  retryAfterMs: Schema.Number,
}) {}

export class Secret extends Schema.TaggedError<Secret>()("Secret", {
  detail: Schema.String,
}) {}
