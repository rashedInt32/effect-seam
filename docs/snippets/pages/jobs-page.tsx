// app/jobs/page.tsx
import { Effect } from "effect"
import { App } from "@/lib/app"
import { Jobs } from "@/lib/jobs"

// The list changes at runtime, so render it on every request.
export const dynamic = "force-dynamic"

export default App.page(Effect.gen(function*() {
  // yield* gets the service from the app's layer.
  const jobs = yield* Jobs
  const recent = yield* jobs.recent
  return (
    <ul>
      {recent.map((job) => <li key={job.id}>{job.type}: {job.status}</li>)}
    </ul>
  )
}))
