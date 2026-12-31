// lib/reporter.ts
import { Seam } from "effect-seam"
import { Cause, Effect, Layer } from "effect"

// Stand-in for your error tracker's client.
declare const tracker: {
  capture: (error: unknown, tags: Record<string, string>) => void
}

// Next.js never sees these fail. It reports the others itself, through
// `onRequestError`, which trackers such as Sentry listen to.
const unseen = ["route", "api", "after", "background"]

export const ReporterLive = Layer.succeed(Seam.ErrorReporter, {
  report: ({ entry, cause }) =>
    unseen.includes(entry)
      ? Effect.sync(() => tracker.capture(Cause.squash(cause), { entry }))
      : Effect.void,
})

// Then add it to the app layer in lib/app.ts:
// Seam.make(Layer.mergeAll(JobsLive, SessionsLive, ReporterLive))
