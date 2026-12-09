import { Seam } from "@rashed.parvez/seam"
import { Context, Effect, Layer, Ref } from "effect"

export class Counter extends Context.Service<Counter, { readonly next: Effect.Effect<number> }>()("pack/Counter") {}

export const CounterLive = Layer.effect(
  Counter,
  Effect.gen(function*() {
    const count = yield* Ref.make(0)
    return Counter.of({ next: Ref.updateAndGet(count, (n) => n + 1) })
  }),
)

export const App = Seam.make(CounterLive)
