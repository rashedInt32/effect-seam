// app/jobs/[id]/page.tsx
import type { Metadata } from "next"
import { Nav, Seam } from "effect-seam"
import { Effect, Schema } from "effect"
import { App } from "@/lib/app"
import { Jobs } from "@/lib/jobs"

const Params = Schema.Struct({ id: Schema.String })

// One lookup per request, shared by the page and its metadata.
const findJob = Seam.cached((id: string) =>
  Effect.gen(function*() {
    const jobs = yield* Jobs
    return yield* jobs.find(id)
  }).pipe(Effect.catchTag("JobNotFound", () => Nav.notFound))
)

export default App.page({ params: Params }, ({ params }) =>
  Effect.map(findJob(params.id), (job) => <h1>{job.type} is {job.status}</h1>))

// Calls findJob again, but the job is only loaded once.
export const generateMetadata = App.fn({ params: Params }, ({ params }) =>
  Effect.map(findJob(params.id), (job): Metadata => ({
    title: `${job.type} job`,
  })))
