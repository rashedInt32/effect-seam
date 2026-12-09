/**
 * A hook for failures nobody handled, such as a Sentry or OpenTelemetry
 * exporter. See SPEC D14.
 *
 * @since 0.2.0
 */
import { type Cause, Context, Effect } from "effect"

/**
 * The seam entry point a failure escaped from.
 *
 * @since 0.2.0
 */
export type Entry = "page" | "layout" | "component" | "action" | "route" | "api" | "fn" | "run" | "after"

/**
 * One unexpected failure. Navigation, Next.js control flow, interruption,
 * declared action errors and bad input are expected, so they are never
 * reported.
 *
 * @since 0.2.0
 */
export interface ErrorReport {
  readonly entry: Entry
  readonly cause: Cause.Cause<unknown>
}

/**
 * Receives every unexpected failure, inside the request's span, before seam
 * answers. Provide it in the app layer. The default does nothing. A reporter
 * that fails or dies is ignored, so it never changes the response. Fork
 * inside `report` if it is slow.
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
