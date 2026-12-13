import { Effect } from "effect"
import { App } from "@/lib/app"

// Reads no request data, so next build prerenders it. Effect.fn and
// Effect.log read the clock, which fails the build without Seam.prerenderClock.
export default App.page(Effect.fn("Home")(function*() {
  yield* Effect.log("rendering home")
  return <main id="home">home</main>
}))
