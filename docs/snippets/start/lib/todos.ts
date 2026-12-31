// lib/todos.ts
import { Context, Effect, Layer, Ref } from "effect"

// What your pages and actions can call.
export class Todos extends Context.Service<Todos, {
  readonly all: Effect.Effect<ReadonlyArray<string>>
  readonly add: (text: string) => Effect.Effect<void>
}>()("app/Todos") {}

// This one keeps them in memory. A database version has the same shape.
export const TodosLive = Layer.effect(
  Todos,
  Effect.gen(function*() {
    const todos = yield* Ref.make<ReadonlyArray<string>>(["Try seam"])
    return Todos.of({
      all: Ref.get(todos),
      add: (text) => Ref.update(todos, (all) => [...all, text]),
    })
  }),
)
