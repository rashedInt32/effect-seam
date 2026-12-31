import { Seam } from "effect-seam"
import { Effect, Layer } from "effect"
import { log } from "./log"

// [33] A worker that dies a moment after it starts, in an app of its own. The
// reporter sits beside it, as the docs wire one.
const Worker = Layer.effectDiscard(
  Effect.sleep("50 millis").pipe(Effect.andThen(Effect.die(new Error("worker died"))), Effect.forkScoped),
)
const Reporter = Layer.succeed(Seam.ErrorReporter, {
  report: ({ entry }) => Effect.sync(() => log({ ev: "worker-report", entry })),
})
export const WorkerApp = Seam.make(Layer.mergeAll(Worker, Reporter), { key: "worker" })
