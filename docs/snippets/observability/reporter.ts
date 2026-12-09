// lib/reporter.ts
import { Seam } from "effect-seam"
import { Cause, Effect, Layer } from "effect"

// Stand-in for your error tracker's client.
declare const tracker: {
  capture: (error: unknown, tags: Record<string, string>) => void
}

// Sends each failure nobody handled to the tracker, tagged by entry point.
export const ReporterLive = Layer.succeed(Seam.ErrorReporter, {
  report: ({ entry, cause }) =>
    Effect.sync(() => tracker.capture(Cause.squash(cause), { entry })),
})

// Then add it to the app layer in lib/app.ts:
// Seam.make(Layer.mergeAll(JobsLive, SessionsLive, ReporterLive))
