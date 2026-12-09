/**
 * Per-render memoization, the Effect form of React's `cache`. See SPEC D19.
 *
 * @since 0.2.0
 */
import { Cause, Deferred, Effect, Exit, Option } from "effect"
import { cache } from "react"
import { RequestContext, snapshotOf } from "./Request.ts"

interface Slot<A, E> {
  deferred: Deferred.Deferred<A, E> | undefined
}

/**
 * Wraps an Effect function so that, within one server render, each set of
 * arguments runs once. A layout, its page, `generateMetadata` and every
 * `App.component` in the render then share the result, failures included.
 *
 * It is built on React's `cache`, so it memoizes only during a React server
 * render. In actions, route handlers and tests, every call runs. Arguments
 * match like React's: primitives by value, objects by identity.
 *
 * @example
 * export const findJob = Seam.cached((id: string) =>
 *   Effect.gen(function*() {
 *     const jobs = yield* Jobs
 *     return yield* jobs.find(id)
 *   })
 * )
 *
 * @since 0.2.0
 */
export const cached = <Args extends ReadonlyArray<unknown>, A, E, R>(
  f: (...args: Args) => Effect.Effect<A, E, R>,
): (...args: Args) => Effect.Effect<A, E, R> => {
  // React keys the slot by request and arguments. Outside a render it gives a fresh one.
  const slotFor = cache((..._args: Args): Slot<A, E> => ({ deferred: undefined }))
  const call = (args: Args): Effect.Effect<A, E, R> =>
    Effect.flatMap(Effect.serviceOption(RequestContext), (request) => {
      // React finds the request through AsyncLocalStorage, so look it up in the
      // seam call's own context: a fiber may resume in another request's.
      const snap = Option.isSome(request) ? snapshotOf(request.value) : undefined
      const slot = snap === undefined ? slotFor(...args) : snap(() => slotFor(...args))
      // Check, claim and arm the exit hook with no interrupt in between, so a
      // claimed slot always completes and waiters never hang.
      return Effect.uninterruptibleMask((restore) => {
        const pending = slot.deferred
        if (pending !== undefined) {
          // The first caller was interrupted: run it again for this one.
          return restore(Effect.catchCause(
            Deferred.await(pending),
            (cause) => Cause.hasInterruptsOnly(cause) ? call(args) : Effect.failCause(cause),
          ))
        }
        const deferred = Deferred.makeUnsafe<A, E>()
        slot.deferred = deferred
        // suspend: a function that throws before returning its Effect still completes the slot.
        return Effect.onExit(restore(Effect.suspend(() => f(...args))), (exit) => {
          if (Exit.hasInterrupts(exit)) slot.deferred = undefined
          return Deferred.done(deferred, exit)
        })
      })
    })
  return (...args) => call(args)
}
