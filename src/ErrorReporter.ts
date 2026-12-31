/**
 * A hook for failures nobody handled, such as a Sentry or OpenTelemetry
 * exporter. See SPEC D14.
 *
 * @since 0.2.0
 */
import { type Cause, Context, Effect } from "effect"

/**
 * The seam entry point a failure escaped from. `"background"`, since 0.5.0, is
 * a fiber the app layer forked, such as a queue worker.
 *
 * @since 0.2.0
 */
export type Entry = "page" | "layout" | "component" | "action" | "route" | "api" | "fn" | "run" | "after" | "background"

/**
 * One unexpected failure. Navigation, Next.js control flow, declared action
 * errors and bad input are expected, so they are never reported. Neither is an
 * interruption, except in a route whose client still waits.
 *
 * @since 0.2.0
 */
export interface ErrorReport {
  readonly entry: Entry
  readonly cause: Cause.Cause<unknown>
  /**
   * The request that failed, for a route, what it streams, its `Seam.after`
   * work, and `App.api`.
   *
   * @since 0.6.0
   */
  readonly request?: Request | undefined
  /**
   * The Next.js pattern of that route, such as `/api/jobs/[id]`.
   *
   * @since 0.6.0
   */
  readonly route?: string | undefined
}

/**
 * Receives every unexpected failure, inside the request's span, before seam
 * answers. Provide it in the app layer. The default does nothing. A reporter
 * that fails or dies is ignored, so it never changes the response. seam waits
 * for it at most 5 seconds. If it is slow, fork inside `report` with
 * `Effect.forkDetach`.
 *
 * @example
 * const ReporterLive = Layer.succeed(ErrorReporter, {
 *   report: ({ entry, cause }) => Effect.sync(() => Sentry.captureException(Cause.squash(cause), { tags: { entry } })),
 * })
 *
 * @since 0.2.0
 */
export const ErrorReporter = Context.Reference<{
  readonly report: (report: ErrorReport) => Effect.Effect<void>
}>("effect-seam/ErrorReporter", {
  defaultValue: () => ({ report: () => Effect.void }),
})
