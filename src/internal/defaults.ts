/**
 * What seam adds to every app layer, so Effect works in Next.js as it does
 * elsewhere. See SPEC D29 and D30.
 */
import { Clock, Effect, Layer, Tracer } from "effect"
import { FetchHttpClient } from "effect/http"
import { forRequest, unwatched, watched } from "./host.ts"

const live = Clock.Clock.defaultValue()

const liveMillis = () => live.currentTimeMillisUnsafe()
const liveNanos = () => live.currentTimeNanosUnsafe()
const nowMillis = () => unwatched(liveMillis)
const nowNanos = () => unwatched(liveNanos)

/**
 * Effect's clock, with two kinds of read. Spans and log lines read the time
 * for themselves, through the unsafe methods, so Next.js never sees those.
 * `DateTime.now` and `Clock.currentTimeMillis` read it for the program, so
 * those wait for a request first, or `next build` would freeze the answer.
 */
const clock: Clock.Clock = {
  currentTimeMillisUnsafe: nowMillis,
  currentTimeMillis: Effect.suspend(() => {
    const request = forRequest()
    return request === undefined ? Effect.succeed(nowMillis()) : Effect.map(Effect.promise(() => request), nowMillis)
  }),
  currentTimeNanosUnsafe: nowNanos,
  currentTimeNanos: Effect.sync(nowNanos),
  monotonicTimeNanosUnsafe: () => live.monotonicTimeNanosUnsafe(),
  monotonicTimeNanos: live.monotonicTimeNanos,
  sleep: (duration) => live.sleep(duration),
}

/** Marks Effect's built-in tracer once wrapped. A symbol, since the check may run in another module copy. */
const BUILT_IN = Symbol.for("effect-seam/built-in-tracer")

/** True for Effect's built-in tracer, whose spans nothing reads. */
export const isBuiltIn = (tracer: Tracer.Tracer): boolean => tracer === Tracer.nativeTracer || BUILT_IN in tracer

/**
 * The same tracer, whose trace ids Next.js never sees. They are random, and
 * most tracers make them when a span is first read, which may be much later,
 * so this reads them at once. A plain request skips all of it.
 */
const quietTracer = (tracer: Tracer.Tracer): Tracer.Tracer => ({
  ...(isBuiltIn(tracer) ? { [BUILT_IN]: true } : {}),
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
})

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
