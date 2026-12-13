/**
 * Spans, log annotations and failure reporting for each entry point. See
 * SPEC D14.
 */
import { Cause, Effect, Exit, References, Tracer } from "effect"
import { type Entry, ErrorReporter } from "../ErrorReporter.ts"
import { hintMissingService, isControlFlow } from "./exit.ts"

/** W3C trace context, version 00: lowercase hex, fixed lengths. */
const TRACEPARENT = /^([0-9a-f]{2})-([0-9a-f]{32})-([0-9a-f]{16})-([0-9a-f]{2})$/
const ALL_ZERO = /^0+$/

/**
 * The caller's span from a `traceparent` header, or `undefined` when the
 * header is missing or invalid. Untrusted input: anything that is not exactly
 * the W3C shape is ignored, as the spec requires.
 */
export const parentFrom = (header: string | null | undefined): Tracer.ExternalSpan | undefined => {
  if (header === null || header === undefined) return undefined
  const match = TRACEPARENT.exec(header.trim())
  if (match === null) return undefined
  const [, version, traceId, spanId, flags] = match as unknown as [string, string, string, string, string]
  if (version === "ff" || ALL_ZERO.test(traceId) || ALL_ZERO.test(spanId)) return undefined
  return Tracer.externalSpan({ traceId, spanId, sampled: (Number.parseInt(flags, 16) & 1) === 1 })
}

/**
 * True when every part of the cause is navigation, Next.js control flow or
 * interruption. A defect beside a redirect, such as a cleanup step that died,
 * is still a fault and is reported.
 */
export const isQuiet = (cause: Cause.Cause<unknown>): boolean =>
  cause.reasons.length > 0 && cause.reasons.every((reason) =>
    Cause.isInterruptReason(reason) ||
    (Cause.isFailReason(reason) ? isControlFlow(reason.error) : isControlFlow(reason.defect))
  )

export interface SpanSpec {
  readonly name: string
  readonly kind?: Tracer.SpanKind | undefined
  readonly attributes?: Record<string, unknown> | undefined
  readonly parent?: Tracer.AnySpan | undefined
}

export interface ObserveOptions {
  /** The app key, named in the hint for a service missing at run time. */
  readonly key?: string | undefined
  /** The span, or a function that builds it only when a tracer backend will read it. */
  readonly span: string | (() => SpanSpec)
  /** Log annotations. Include `"seam.entry"`. Defaults to just that. */
  readonly annotations?: Record<string, unknown> | undefined
  /** Also log the failure. For routes, where seam answers 500 itself, so Next never sees it. */
  readonly log?: boolean | undefined
}

/** Logs a failure when `log` is set, then hands it to `Seam.ErrorReporter`. Never fails. */
export const report = (entry: Entry, cause: Cause.Cause<unknown>, log: boolean): Effect.Effect<void> =>
  Effect.gen(function*() {
    // stderr for the default logger, as console.error was, since hosts grade stderr as errors.
    if (log) yield* Effect.provideService(Effect.logError(`seam: ${entry} failed`, cause), References.LogToStderr, true)
    const reporter = yield* ErrorReporter
    yield* Effect.ignoreCause(Effect.suspend(() => reporter.report({ entry, cause })))
  })

/** True when a tracer backend is installed, so spans have a reader. */
export const whenTracing = <A, E, R>(f: (tracing: boolean) => Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
  Effect.withFiber((fiber) => f(fiber.getRef(Tracer.Tracer) !== Tracer.nativeTracer))

/**
 * Runs an entry point's program in its span, with its log annotations and
 * failure report. The span opens only when a tracer backend is installed:
 * with Effect's built-in tracer nothing could read it, and it costs about
 * 1.5 µs per request.
 */
export const observe = (entry: Entry, options: ObserveOptions) =>
<A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> => {
  const observed = effect.pipe(
    // onError, not tapCause: it runs uninterruptibly, so a failure that raced a disconnect is still reported.
    Effect.onError((cause) => {
      if (isQuiet(cause)) return Effect.void
      if (options.key !== undefined) hintMissingService(cause, options.key)
      return report(entry, cause, options.log === true)
    }),
    Effect.annotateLogs(options.annotations ?? { "seam.entry": entry }),
  )
  return whenTracing((tracing) => {
    if (!tracing) return observed
    const { name, ...spanOptions } = typeof options.span === "string" ? { name: options.span } : options.span()
    // A navigation or a client that left is how a request ends, not a fault,
    // so its span ends without an error. The exit passes out unchanged.
    const ended: Effect.Effect<Exit.Exit<A, E>, E, R> = Effect.flatMap(
      Effect.exit(observed),
      (exit) => Exit.isFailure(exit) && !isQuiet(exit.cause) ? Effect.failCause(exit.cause) : Effect.succeed(exit),
    )
    // No stack capture: it costs microseconds per request, and the span is seam's own frame anyway.
    const spanned = Effect.withSpan(name, spanOptions, { captureStackTrace: false })(ended)
    return Effect.flatMap(spanned, (exit): Effect.Effect<A, E> => exit)
  })
}
