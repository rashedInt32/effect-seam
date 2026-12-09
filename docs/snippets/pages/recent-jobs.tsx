// app/jobs/RecentJobs.tsx
import { Effect } from "effect"
import { App } from "@/lib/app"
import { Jobs } from "@/lib/jobs"

// An async server component, with typed props.
export const RecentJobs = App.component(
  Effect.fn("RecentJobs")(function*(props: { readonly limit: number }) {
    const jobs = yield* Jobs
    const recent = yield* jobs.recent
    const shown = recent.slice(0, props.limit)
    return (
      <ul>
        {shown.map((job) => <li key={job.id}>{job.type}</li>)}
      </ul>
    )
  }),
)

// app/page.tsx: render it like any server component
export const Home = App.page(() =>
  Effect.succeed(
    <main>
      <h1>Jobs</h1>
      <RecentJobs limit={5} />
    </main>,
  )
)
