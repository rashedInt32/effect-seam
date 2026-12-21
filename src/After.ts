/**
 * Work that runs after the response is sent, through Next's `after`. See
 * SPEC D17.
 *
 * @since 0.2.0
 */
import { Effect } from "effect"
import { observe } from "./internal/observe.ts"
import { host } from "./internal/host.ts"
import { ending, hold, type Slot } from "./internal/runtime.ts"
import type { Snapshot } from "./internal/snapshot.ts"
import { RequestContext } from "./Request.ts"

/**
 * Runs an Effect after the response is sent, or after a prerender finishes,
 * with the same services as the caller. Use it for analytics, audit logs and
 * other work that should not delay the response.
 *
 * It runs even when the request fails or navigates. A failure is logged and
 * goes to `Seam.ErrorReporter` as entry `"after"`. It never reaches the user.
 *
 * @example
 * yield* Seam.after(Analytics.track("job-submitted", { id: job.id }))
 *
 * @since 0.2.0
 */
export const after = <E, R>(effect: Effect.Effect<void, E, R>): Effect.Effect<void, never, RequestContext | R> =>
  Effect.gen(function*() {
    const context = yield* Effect.context<R>()
    const request = yield* RequestContext
    const task = effect.pipe(observe("after", { span: "seam.after", log: true }), Effect.ignoreCause)
    // The signal aborts when the app is disposed with the task still running. It then ends, and never rejects.
    yield* request.after((signal) =>
      Effect.runPromiseExitWith(context)(task, { signal }).then(() => undefined)
    )
  })

/**
 * Hands a task to Next's `after` for one call on `slot`. The task holds the
 * slot, so a dev reload waits for it, and gets the signal that aborts when the
 * slot is disposed under it. Inside `SeamTest`, it runs once the call ends.
 */
export const scheduleAfter =
  (snap: Snapshot, slot: Slot) => (task: (signal?: AbortSignal) => Promise<void>): Effect.Effect<void> =>
  Effect.sync(() => {
    const release = hold(slot)
    const held = () => task(ending(slot)).finally(release)
    try {
      snap(() => host().after(held))
    } catch (error) {
      release()
      throw error
    }
  })
