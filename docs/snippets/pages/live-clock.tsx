// app/status/page.tsx
import { DateTime, Effect } from "effect"
import { Suspense } from "react"
import { App } from "@/lib/app"

const CheckedAt = App.component(Effect.gen(function*() {
  // With Cache Components, this waits for a request by itself.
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
