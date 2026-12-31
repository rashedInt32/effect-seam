import { Effect } from "effect"
import { Traced } from "@/lib/app"

// Reads nothing, so it is static. Its spans need trace ids, which are random.
export default Traced.page(Effect.fn("TracedPage")(function*() {
  return <main id="traced">traced</main>
}))
