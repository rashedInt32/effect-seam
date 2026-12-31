/**
 * What seam adds to every app layer, so Effect works in Next.js as it does
 * elsewhere. See SPEC D29.
 */
import { Clock, Effect, Layer } from "effect"
import { forRequest, unwatched } from "./host.ts"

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

/** Under the app layer, so a service there wins. */
const under = Layer.succeed(Clock.Clock, clock)

export const withDefaults = <R, E>(layer: Layer.Layer<R, E>): Layer.Layer<R, E> =>
  Layer.provideMerge(layer, under)
