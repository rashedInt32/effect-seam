/**
 * Reports workers a layer started that died, such as the loop behind a queue.
 * Nobody waits on one, so its death is otherwise silent. See SPEC D32.
 *
 * `Effect.forkScoped` ties a fiber to its layer's scope. So the workers of a
 * layer are the fibers in its scope once it is built. seam reads them there and
 * watches no other fiber, which means a request pays nothing, and a failure the
 * program deals with elsewhere is never taken for a dead worker.
 */
import { type Cause, Context, Effect, Exit, Fiber, Pull, Result, type Scope } from "effect"
import { isQuiet, report } from "./observe.ts"

/** The fault a fiber ended with, if any. Interruption is not one, nor is `Done`, which is how a stream's fibers end. */
const faultOf = (exit: Exit.Exit<unknown, unknown>): Cause.Cause<unknown> | undefined => {
  if (Exit.isSuccess(exit)) return undefined
  const fault = Result.match(Pull.filterDone(exit.cause), { onFailure: (cause) => cause, onSuccess: () => undefined })
  return fault === undefined || isQuiet(fault) ? undefined : fault
}

/** The fibers tied to a scope. Effect keys the finalizer that interrupts each one by the fiber itself. */
const fibersIn = ({ state }: Scope.Scope): ReadonlyArray<Fiber.Fiber<unknown, unknown>> =>
  state._tag === "Open" ? [state.finalizerKey, ...(state.finalizers?.keys() ?? [])].filter(Fiber.isFiber) : []

/** The workers of one app, or of one `App.api` mount. */
export interface Workers {
  /** Watches the workers of a layer that has just been built in `scope`. */
  readonly watch: (scope: Scope.Scope) => void
  /** Called once every layer is built, with what they provide. Reports wait for it, so every reporter hears them. */
  readonly built: (services: Context.Context<never>) => void
}

export const makeWorkers = (): Workers => {
  const watched = new WeakSet<Fiber.Fiber<unknown, unknown>>()
  let services: Context.Context<never> | undefined
  let waiting: Array<(services: Context.Context<never>) => void> = []

  const watch = (fiber: Fiber.Fiber<unknown, unknown>): void => {
    if (watched.has(fiber)) return
    watched.add(fiber)
    // Read now, since a fiber drops its context once it has ended.
    const own = fiber.context
    fiber.addObserver((exit) => {
      const cause = faultOf(exit)
      if (cause === undefined) return
      const tell = (all: Context.Context<never>) =>
        // The worker's own services win, such as a logger given to it alone.
        void Effect.runForkWith(Context.merge(all, own))(
          Effect.annotateLogs(report("background", cause, true), "seam.entry", "background"),
        )
      if (services === undefined) waiting.push(tell)
      else tell(services)
    })
  }

  return {
    watch: (scope) => fibersIn(scope).forEach(watch),
    built: (all) => {
      services = all
      for (const tell of waiting) tell(all)
      waiting = []
    },
  }
}
