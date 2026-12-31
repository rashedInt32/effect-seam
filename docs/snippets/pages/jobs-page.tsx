// app/jobs/page.tsx
import { Seam } from "effect-seam"
import { Effect } from "effect"
import { Suspense } from "react"
import { App } from "@/lib/app"
import { Jobs } from "@/lib/jobs"

const JobList = App.component(Effect.gen(function*() {
  // The list changes at runtime, so wait for a request before reading it.
  yield* Seam.connection
  const jobs = yield* Jobs
  const recent = yield* jobs.recent
  return (
    <ul>
      {recent.map((job) => <li key={job.id}>{job.type}: {job.status}</li>)}
    </ul>
  )
}))

// next build renders the heading ahead of time. Only the list waits.
export default App.page(Effect.sync(() => (
  <main>
    <h1>Jobs</h1>
    <Suspense fallback={<p>Loading</p>}>
      <JobList />
    </Suspense>
  </main>
)))
