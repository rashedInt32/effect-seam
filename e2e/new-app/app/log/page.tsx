import { Effect } from "effect"
import { App } from "@/lib/app"

// Reads nothing, so it is static. Effect.fn and Effect.log read the clock.
export default App.page(Effect.fn("LogPage")(function*() {
  yield* Effect.log("rendering log page")
  return <main id="log">logged</main>
}))
