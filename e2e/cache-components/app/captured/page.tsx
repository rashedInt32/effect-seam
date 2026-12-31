import { Effect } from "effect"
import { Captured, Repo } from "@/lib/app"

// [30] Reads nothing, so it is static, though Repo runs on the tracer it was built with.
export default Captured.page(Effect.fn("CapturedPage")(function*() {
  const repo = yield* Repo
  return <main id="captured">{yield* repo.title}</main>
}))
