// app/status/page.tsx, under cacheComponents: true
import { Seam } from "effect-seam"
import { DateTime, Effect } from "effect"
import { Suspense } from "react"
import { App } from "@/lib/app"

const CheckedAt = App.component(Effect.gen(function*() {
  // Wait for a real request, so the time is read per request, not at build.
  yield* Seam.connection
  const now = yield* DateTime.now
  return <p>Checked at {DateTime.formatIso(now)}</p>
}))

// The rest of the page still prerenders. Only CheckedAt waits.
export default function StatusPage() {
  return (
    <Suspense fallback={<p>Checking</p>}>
      <CheckedAt />
    </Suspense>
  )
}
