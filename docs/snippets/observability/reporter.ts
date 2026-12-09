// lib/reporter.ts
import { Seam } from "effect-seam"
import { Cause, Effect, Layer } from "effect"

// Stand-in for your error tracker's client.
declare const tracker: { capture: (error: unknown, tags: Record<string, string>) => void }

export const ReporterLive = Layer.succeed(Seam.ErrorReporter, {
  report: ({ entry, cause }) =>
    Effect.sync(() => tracker.capture(Cause.squash(cause), { entry })),
})

// lib/app.ts: merge it into the app layer
// export const App = Seam.make(Layer.mergeAll(JobsLive, SessionsLive, ReporterLive))
