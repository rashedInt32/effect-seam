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
 * A clock that never waits for a request, not even for `DateTime.now`, so a
 * static page keeps the time of the build.
 *
 * You rarely need it. The clock seam puts under every app layer works under
 * Cache Components, for logs, spans and log spans too. It is for a static page
 * that uses a part of Effect which reads the time as a program does, such as
 * `CircuitBreaker`. That page fails `next build` without this clock, unless it
 * does so inside `<Suspense>`.
 *
 * @example
 * export const App = Seam.make(Layer.mergeAll(AppLive, Seam.prerenderClock))
 *
 * @since 0.2.0
 */
export const prerenderClock: Layer.Layer<never> = Layer.succeed(Clock.Clock, clock)
