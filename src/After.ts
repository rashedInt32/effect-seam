/**
 * Work that runs after the response is sent, through Next's `after`.
 *
 * @since 0.2.0
 */
import { Context, Effect } from "effect"
// `#next/...` is mapped in package.json, like `#next/headers`.
import { after as nextAfter } from "#next/server"
import { observe } from "./internal/observe.ts"
import { hold, type Slot } from "./internal/runtime.ts"
import { testRequests } from "./internal/testStore.ts"
import type { Snapshot } from "./Request.ts"

/**
 * Schedules work for after the response. Provided to every seam entry point.
 *
 * @since 0.2.0
 */
export class AfterResponse extends Context.Service<AfterResponse, {
  readonly schedule: (task: () => Promise<void>) => Effect.Effect<void>
}>()("effect-seam/AfterResponse") {}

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
export const after = <E, R>(effect: Effect.Effect<void, E, R>): Effect.Effect<void, never, AfterResponse | R> =>
  Effect.gen(function*() {
    const context = yield* Effect.context<R>()
    const scheduler = yield* AfterResponse
    const task = effect.pipe(observe("after", { span: "seam.after", log: true }), Effect.catchCause(() => Effect.void))
    yield* scheduler.schedule(() => Effect.runPromiseWith(context)(task))
  })

/**
 * The live AfterResponse for one call on `slot`. The task holds the slot, so
 * a dev reload waits for it. Inside `SeamTest`, it runs once the call ends.
 */
export const liveAfterResponse = (snap: Snapshot, slot: Slot): AfterResponse["Service"] =>
  AfterResponse.of({
    schedule: (task) =>
      Effect.sync(() => {
        const release = hold(slot)
        const held = () => task().finally(release)
        try {
          snap(() => {
            const test = testRequests.getStore()
            if (test === undefined) nextAfter(held)
            else test.after.push(held)
          })
        } catch (error) {
          release()
          throw error
        }
      }),
  })
