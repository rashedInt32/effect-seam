/**
 * A Clock that never reads `Date.now()`, for Cache Components. See SPEC D19.
 *
 * @since 0.2.0
 */
import { Clock, Effect, Layer } from "effect"

const base = Clock.Clock.defaultValue()

const nowMillis = () => Math.floor(performance.timeOrigin + performance.now())
// A microsecond origin plus elapsed nanoseconds stays exact as a bigint.
const nowNanos = () =>
  BigInt(Math.round(performance.timeOrigin * 1000)) * 1000n + BigInt(Math.round(performance.now() * 1_000_000))

const clock: Clock.Clock = {
  currentTimeMillisUnsafe: nowMillis,
  currentTimeMillis: Effect.sync(nowMillis),
  currentTimeNanosUnsafe: nowNanos,
  currentTimeNanos: Effect.sync(nowNanos),
  monotonicTimeNanosUnsafe: () => base.monotonicTimeNanosUnsafe(),
  monotonicTimeNanos: base.monotonicTimeNanos,
  sleep: (duration) => base.sleep(duration),
}

/**
 * Effect's Clock, reading wall time from `performance.timeOrigin` and
 * `performance.now()` instead of `Date.now()`. Merge it into the app layer
 * when `next.config` sets `cacheComponents: true`.
 *
 * Next.js fails a prerender that reads `Date.now()`, and Effect reads it for
 * every span and log line. So without this, a prerendered page that uses
 * `Effect.fn("name")` or `Effect.log` fails `next build`.
 *
 * Your own reads of the time, such as `DateTime.now`, then go unflagged too.
 * Put `yield* Seam.connection` before any read that must happen per request.
 *
 * @example
 * export const App = Seam.make(Layer.mergeAll(AppLive, Seam.prerenderClock))
 *
 * @since 0.2.0
 */
export const prerenderClock: Layer.Layer<never> = Layer.succeed(Clock.Clock, clock)
