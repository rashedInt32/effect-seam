/**
 * Spans, log annotations and failure reporting for each entry point. See
 * SPEC D14.
 */
import { Cause, Effect, ErrorReporter as Core, Exit, Option, References, Tracer } from "effect"
import { type Entry, ErrorReporter } from "../ErrorReporter.ts"
import { isBuiltIn } from "./defaults.ts"
import { inDev, readable } from "./devErrors.ts"
import { type Origin, originOf, RequestContext } from "../Request.ts"
import { hintMissingService, isControlFlow } from "./exit.ts"
import { help } from "./help.ts"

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
export const isQuiet = (cause: Cause.Cause<unknown>): boolean => cause.reasons.length > 0 && cause.reasons.every(isQuietReason)

const isQuietReason = (reason: Cause.Reason<unknown>): boolean =>
  Cause.isInterruptReason(reason) ||
  (Cause.isFailReason(reason) ? isControlFlow(reason.error) : isControlFlow(reason.defect))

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
  /**
   * Whether something outside the program may have interrupted it, such as a
   * client that left. When this says no, an interruption is a fault. Without
   * it, every interruption is expected.
   */
  readonly mayInterrupt?: (() => boolean) | undefined
}

/**
 * How long a call waits for `Seam.ErrorReporter`. The wait cannot be
 * interrupted, so without a limit a reporter that never ends would hold the
 * response, and `App.dispose` past its timeout. Tests shorten it.
 */
export const reportGrace = { ms: 5_000 }

/**
 * Runs the reporter on its own fiber and waits for it, up to the grace. A
 * plain `Effect.timeout` would wait for the interrupted reporter to end.
 */
const callReporter = (run: Effect.Effect<void>): Effect.Effect<void> =>
  Effect.gen(function*() {
    const fiber = yield* Effect.forkDetach(Effect.interruptible(Effect.ignoreCause(run)), { startImmediately: true })
    // Most reporters only hand the failure on, and are done by now.
    if (fiber.pollUnsafe() !== undefined) return
    const ended = yield* Effect.callback<boolean>((resume) => {
      const timer = setTimeout(() => {
        fiber.interruptUnsafe()
        resume(Effect.succeed(false))
      }, reportGrace.ms)
      fiber.addObserver(() => {
        clearTimeout(timer)
        resume(Effect.succeed(true))
      })
    })
    if (!ended) yield* Effect.logWarning(help(
      `seam: Seam.ErrorReporter took over ${reportGrace.ms} ms, so seam stopped waiting for it. Fork slow work inside it with Effect.forkDetach.`,
      "slow-reporter",
    ))
  })

/**
 * Hands the faults in a cause to Effect's own `ErrorReporter`, where Sentry's
 * Effect layer and others listen. It takes one error at a time, so what is not
 * a fault, such as a redirect beside one, is left out here. It calls reporters
 * in place, so one that throws is ignored here too.
 */
const reportToEffect = (cause: Cause.Cause<unknown>): Effect.Effect<void> =>
  Effect.ignoreCause(Core.report(Cause.fromReasons(cause.reasons.filter((reason) => !isQuietReason(reason)))))

/**
 * Logs a failure when `log` is set, then hands it to both kinds of reporter.
 * Never fails. See SPEC D33 and D40. A route's request is on its `RequestContext`,
 * which what it streams and its `after` work keep. `App.api` passes its own.
 */
export const report = (entry: Entry, cause: Cause.Cause<unknown>, log: boolean, origin?: Origin): Effect.Effect<void> =>
  Effect.gen(function*() {
    const context = yield* Effect.serviceOption(RequestContext)
    const from = origin ?? (Option.isSome(context) ? originOf(context.value) : undefined)
    // A failure must be told even when its route can't be, as with a stub request in a test, whose URL has no host.
    const route = from === undefined ? undefined : yield* Effect.catchCause(Effect.sync(from.route), () => Effect.succeed(undefined))
    if (log) {
      const what = entry === "background" ? "a background fiber" : entry
      // In the message, not only an annotation, which the default logger prints below the whole stack.
      const where = from === undefined || route === undefined ? "" : `: ${from.request.method} ${route}`
      // stderr for the default logger, as console.error was, since hosts grade stderr as errors.
      yield* Effect.provideService(Effect.logError(`seam: ${what} failed${where}`, inDev() ? readable(cause) : cause), References.LogToStderr, true)
    }
    // Effect's HTTP server has already told Effect's reporters what App.api answered.
    if (entry !== "api") yield* reportToEffect(cause)
    const reporter = yield* ErrorReporter
    yield* callReporter(Effect.suspend(() =>
      reporter.report(from === undefined ? { entry, cause } : { entry, cause, request: from.request, route })
    ))
  })

/** True when a tracer backend is installed, so spans have a reader. */
export const whenTracing = <A, E, R>(f: (tracing: boolean) => Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
  Effect.withFiber((fiber) => f(!isBuiltIn(fiber.getRef(Tracer.Tracer))))

/**
 * Runs an entry point's program in its span, with its log annotations and
 * failure report. The span opens only when a tracer backend is installed:
 * with Effect's built-in tracer nothing could read it, and it costs about
 * 1.5 µs per request.
 */
export const observe = (entry: Entry, options: ObserveOptions) =>
<A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> => {
  const quiet = (cause: Cause.Cause<unknown>) =>
    isQuiet(cause) && !(Cause.hasInterruptsOnly(cause) && options.mayInterrupt?.() === false)
  const observed = effect.pipe(
    // onError, not tapCause: it runs uninterruptibly, so a failure that raced a disconnect is still reported.
    Effect.onError((cause) => {
      if (quiet(cause)) return Effect.void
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
      (exit) => Exit.isFailure(exit) && !quiet(exit.cause) ? Effect.failCause(exit.cause) : Effect.succeed(exit),
    )
    // No stack capture: it costs microseconds per request, and the span is seam's own frame anyway.
    const spanned = Effect.withSpan(name, spanOptions, { captureStackTrace: false })(ended)
    return Effect.flatMap(spanned, (exit): Effect.Effect<A, E> => exit)
  })
}
