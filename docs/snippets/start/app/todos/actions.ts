// app/todos/actions.ts
"use server"

import { Seam } from "effect-seam"
import { Effect, Schema } from "effect"
import { App } from "@/lib/app"
import { Todos } from "@/lib/todos"

const NewTodo = Schema.Struct({ text: Schema.String.check(Schema.isMinLength(1)) })

// The form arrives decoded. Bad input never reaches the function.
export const addTodo = App.action(
  { input: NewTodo },
  Effect.fn("addTodo")(function*({ text }) {
    const todos = yield* Todos
    yield* todos.add(text)
    yield* Seam.refresh
  }),
)
