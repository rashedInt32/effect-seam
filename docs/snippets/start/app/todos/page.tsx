// app/todos/page.tsx
import { Seam } from "effect-seam"
import { Effect } from "effect"
import { Suspense } from "react"
import { App } from "@/lib/app"
import { Todos } from "@/lib/todos"
import { addTodo } from "./actions"

// An async server component. Todos comes from your layer.
const TodoList = App.component(Effect.gen(function*() {
  // The list changes, so read it for each request, not once at build time.
  yield* Seam.connection
  const todos = yield* Todos
  const all = yield* todos.all
  return <ul>{all.map((todo, i) => <li key={i}>{todo}</li>)}</ul>
}))

export default App.page(Effect.sync(() => (
  <main>
    <h1>Todos</h1>
    <Suspense fallback={<p>Loading</p>}>
      <TodoList />
    </Suspense>
    <form action={addTodo}>
      <input name="text" required />
      <button type="submit">Add</button>
    </form>
  </main>
)))
