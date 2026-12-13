import { Seam } from "effect-seam"
import { Clock, Effect } from "effect"
import { Suspense } from "react"
import { App } from "@/lib/app"

// Waits for a real request, so the time is read per request, not at build.
const Now = App.component(Effect.gen(function*() {
  yield* Seam.connection
  const now = yield* Clock.currentTimeMillis
  return <p id="now">{now}</p>
}))

// The shell prerenders. Only Now waits for the request.
export default App.page(Effect.fn("Live")(function*() {
  yield* Effect.log("rendering live shell")
  return (
    <main id="live">
      <Suspense fallback={<p>Checking</p>}>
        <Now />
      </Suspense>
    </main>
  )
}))
