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
 * A clock that never waits for a request, not even for `DateTime.now`. Since
 * 0.5.0 you rarely need it: the clock seam puts under every app layer already
 * works under Cache Components.
 *
 * Merge it into the app layer for one case. `Effect.withLogSpan` reads the time
 * as `DateTime.now` does, so on a static page it fails `next build`. With this
 * clock it does not. `DateTime.now` on a static page is then the time of the
 * build, unless `yield* Seam.connection` comes before it.
 *
 * @example
 * export const App = Seam.make(Layer.mergeAll(AppLive, Seam.prerenderClock))
 *
 * @since 0.2.0
 */
export const prerenderClock: Layer.Layer<never> = Layer.succeed(Clock.Clock, clock)
