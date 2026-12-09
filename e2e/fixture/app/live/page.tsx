import { Seam } from "effect-seam"
import { Effect } from "effect"
import { App } from "@/lib/app"

// Seam.connection makes the page render per request, with no route config.
export default App.page(Effect.gen(function*() {
  yield* Seam.connection
  return <main id="live">live</main>
}))
