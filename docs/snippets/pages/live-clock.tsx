// app/status/page.tsx, under cacheComponents: true
import { Seam } from "effect-seam"
import { DateTime, Effect } from "effect"
import { Suspense } from "react"
import { App } from "@/lib/app"

const CheckedAt = App.component(Effect.gen(function*() {
  yield* Seam.connection
  const now = yield* DateTime.now
  return <p>Checked at {DateTime.formatIso(now)}</p>
}))

export default function StatusPage() {
  return (
    <Suspense fallback={<p>Checking</p>}>
      <CheckedAt />
    </Suspense>
  )
}
