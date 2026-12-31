/**
 * Tells a log span's read of the clock from the program's. See SPEC D29.
 *
 * `Effect.withLogSpan` reads the time through the same effect as
 * `DateTime.now`, so a clock can't tell who asks. What differs is who gets the
 * answer: for a log span it is always the same function inside Effect, and the
 * fiber already holds it when the clock is read. So seam runs one log span at
 * startup, to learn what that function looks like, and compares.
 *
 * The fiber's field is private to Effect, so this must fail safe. seam learns
 * the other readers of the time as well. When it can't read the field, or can't
 * tell a log span from any of those, it takes every read for the program's. A
 * static page with a log span then fails to build, as it did before, and does
 * not keep the time of the build.
 *
 * One page can still keep it: a static one that shows where its own log span
 * began, by reading `References.CurrentLogSpans`. The clock has answered by then.
 */
import { Clock, DateTime, Effect, type Fiber } from "effect"

/** The source text of the function that will get the value `fiber` is about to receive. */
const receiverOf = (fiber: Fiber.Fiber<unknown, unknown>): string | undefined => {
  // Private to Effect: the continuations of the running effect, the next one last.
  const { _stack: stack } = fiber as { readonly _stack?: ReadonlyArray<{ readonly payload?: unknown } | undefined> }
  const receiver = Array.isArray(stack) ? stack.at(-1)?.payload : undefined
  return typeof receiver === "function" ? Function.prototype.toString.call(receiver) : undefined
}

interface Receivers {
  readonly logSpans: Set<string>
  readonly program: Set<string>
}

const RECEIVERS = Symbol.for("effect-seam/clock-receivers")

/**
 * What this process has learned. Each module copy of Effect adds its own, since
 * a bundler minifies them apart, and one copy's clock serves the others' pages.
 */
export const receivers = (): Receivers => {
  const g = globalThis as typeof globalThis & { [RECEIVERS]?: Receivers }
  return (g[RECEIVERS] ??= { logSpans: new Set(), program: new Set() })
}

/** Runs `effect` on a clock that notes who receives the time. */
const receiverIn = (effect: Effect.Effect<unknown>): string | undefined => {
  let receiver: string | undefined
  const note = <A>(time: A) =>
    Effect.withFiber((fiber) => {
      receiver = receiverOf(fiber)
      return Effect.succeed(time)
    })
  const clock: Clock.Clock = Object.assign(Object.create(Clock.Clock.defaultValue()), {
    currentTimeMillis: note(0),
    currentTimeNanos: note(0n),
  })
  Effect.runSync(Effect.provideService(effect, Clock.Clock, clock))
  return receiver
}

/** Every way a program reads the time. A log span must look like none of them. */
const programReads: ReadonlyArray<Effect.Effect<unknown>> = [
  DateTime.now,
  DateTime.nowAsDate,
  Clock.currentTimeMillis,
  Clock.currentTimeNanos,
  Effect.map(Clock.currentTimeMillis, (now) => now),
  Effect.flatMap(Clock.currentTimeMillis, () => Effect.void),
  Effect.andThen(Clock.currentTimeMillis, () => Effect.void),
  Effect.tap(Clock.currentTimeMillis, () => Effect.void),
  Effect.gen(function*() {
    return yield* Clock.currentTimeMillis
  }),
]

let learned = false

/** Learns this module copy's receivers. Each copy calls it once, from `Seam.make`. */
export const learnLogSpans = (): void => {
  if (learned) return
  learned = true
  const { logSpans, program } = receivers()
  try {
    for (const read of programReads) {
      const receiver = receiverIn(read)
      if (receiver !== undefined) program.add(receiver)
    }
    const one = receiverIn(Effect.withLogSpan(Effect.void, "one"))
    const other = receiverIn(Effect.withLogSpan(Effect.succeed(1), "other"))
    if (one !== undefined && one === other) logSpans.add(one)
  } catch {
    // Effect runs these some other way now. Every read is then the program's.
  }
}

/** True when the time `fiber` is reading goes to a log span. */
export const isLogSpan = (fiber: Fiber.Fiber<unknown, unknown>): boolean => {
  const receiver = receiverOf(fiber)
  const { logSpans, program } = receivers()
  return receiver !== undefined && logSpans.has(receiver) && !program.has(receiver)
}
