import { DateTime, Effect } from "effect"
import { Suspense } from "react"
import { App } from "@/lib/app"

// Reads the time and nothing else. It must be the request's time, not the build's.
const Now = App.component(Effect.gen(function*() {
  const now = yield* DateTime.now
  return <p id="now">{DateTime.toEpochMillis(now)}</p>
}))

export default App.page(Effect.fn("TimePage")(function*() {
  return (
    <main id="time">
      <Suspense fallback={<p>Checking</p>}>
        <Now />
      </Suspense>
    </main>
  )
}))
