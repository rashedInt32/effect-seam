/**
 * What seam adds to every app layer, so Effect works in Next.js as it does
 * elsewhere. See SPEC D29 and D30.
 */
import { Clock, Context, Effect, Layer, Tracer } from "effect"
import { FetchHttpClient } from "effect/http"
import { forRequest, unwatched, watched } from "./host.ts"
import { isLogSpan } from "./logSpan.ts"

const live = Clock.Clock.defaultValue()

const liveMillis = () => live.currentTimeMillisUnsafe()
const liveNanos = () => live.currentTimeNanosUnsafe()
const nowMillis = () => unwatched(liveMillis)
const nowNanos = () => unwatched(liveNanos)

/** A read of the time for the program. It waits for a request first, or `next build` would freeze the answer. */
const perRequest = <A>(read: () => A): Effect.Effect<A> =>
  Effect.withFiber((fiber) => {
    const request = watched() && !isLogSpan(fiber) ? forRequest() : undefined
    return request === undefined ? Effect.succeed(read()) : Effect.map(Effect.promise(() => request), read)
  })

/**
 * Effect's clock, with two kinds of read. Spans, log lines, metrics and
 * schedules read the time for themselves, through the unsafe methods, so
 * Next.js never sees those. `DateTime.now` and the `Clock` effects read it for
 * the program. `Effect.withLogSpan` reads it as the program would, and
 * `logSpan.ts` tells the two apart.
 */
const clock: Clock.Clock = {
  currentTimeMillisUnsafe: nowMillis,
  currentTimeMillis: perRequest(nowMillis),
  currentTimeNanosUnsafe: nowNanos,
  currentTimeNanos: perRequest(nowNanos),
  monotonicTimeNanosUnsafe: () => live.monotonicTimeNanosUnsafe(),
  monotonicTimeNanos: live.monotonicTimeNanos,
  sleep: (duration) => live.sleep(duration),
}

/** Marks Effect's built-in tracer once wrapped. A symbol, since the check may run in another module copy. */
const BUILT_IN = Symbol.for("effect-seam/built-in-tracer")

/** True for Effect's built-in tracer, whose spans nothing reads. */
export const isBuiltIn = (tracer: Tracer.Tracer): boolean => tracer === Tracer.nativeTracer || BUILT_IN in tracer

/** Marks a wrapped tracer, so none is wrapped twice. */
const QUIET = Symbol.for("effect-seam/quiet-tracer")

/**
 * The same tracer, whose trace ids Next.js never sees. They are random, and
 * most tracers make them when a span is first read, which may be much later,
 * so this reads them at once. A plain request skips all of it.
 */
const quietTracer = (tracer: Tracer.Tracer): Tracer.Tracer =>
  QUIET in tracer ? tracer : Object.assign<Tracer.Tracer, object>({
    context: tracer.context?.bind(tracer),
    span: (options) =>
      watched()
        ? unwatched(() => {
          const span = tracer.span(options)
          void span.traceId
          void span.spanId
          return span
        })
        : tracer.span(options),
  }, { [QUIET]: true, ...(isBuiltIn(tracer) ? { [BUILT_IN]: true } : {}) })

/** Without a tracer of its own the context stays so, or it could later replace the app's. */
export const withQuietTracer = <R>(context: Context.Context<R>): Context.Context<R> => {
  const tracer = Context.getOrUndefined(context as Context.Context<never>, Tracer.Tracer)
  return tracer === undefined ? context : Context.add(context, Tracer.Tracer, quietTracer(tracer)) as Context.Context<R>
}

/**
 * The global fetch, without the `b3` header. Effect's HttpClient sends its span
 * as `b3` and as `traceparent`. Next.js keys its fetch cache on the headers and
 * leaves out only the W3C one, so with `b3` no cached answer is ever found.
 */
const fetch: typeof globalThis.fetch = (input, init) => {
  if (init?.headers === undefined) return globalThis.fetch(input, init)
  const headers = new Headers(init.headers)
  headers.delete("b3")
  return globalThis.fetch(input, { ...init, headers })
}

/** Under the app layer, so a service there wins. */
const under = Layer.mergeAll(Layer.succeed(Clock.Clock, clock), Layer.succeed(FetchHttpClient.Fetch, fetch))

/** Over the app layer, since it wraps the tracer the layer provides. */
const over = Layer.effect(Tracer.Tracer, Effect.map(Tracer.Tracer, quietTracer))

export const withDefaults = <R, E>(layer: Layer.Layer<R, E>): Layer.Layer<R, E> =>
  over.pipe(Layer.provideMerge(layer), Layer.provideMerge(under))
