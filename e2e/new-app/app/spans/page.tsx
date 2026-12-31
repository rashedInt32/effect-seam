import { Effect } from "effect"
import { App } from "@/lib/app"

// Reads nothing, so it is static. A log span reads the time for the log alone.
export default App.page(Effect.fn("SpansPage")(function*() {
  yield* Effect.log("rendering").pipe(Effect.withLogSpan("inner"))
  return <main id="spans">timed</main>
}, Effect.withLogSpan("page")))
