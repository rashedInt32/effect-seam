// app/jobs/[id]/page.tsx
import type { Metadata } from "next"
import { Nav } from "effect-seam"
import { Effect, Schema } from "effect"
import { App } from "@/lib/app"
import { Jobs } from "@/lib/jobs"

export default App.page(
  { params: Schema.Struct({ id: Schema.String }) },
  Effect.fn("JobPage")(function*({ params }) {
    const jobs = yield* Jobs
    const job = yield* jobs.find(params.id).pipe(
      Effect.catchTag("JobNotFound", () => Nav.notFound),
    )
    return <h1>{job.type} is {job.status}</h1>
  }),
)

export const generateMetadata = App.fn(
  { params: Schema.Struct({ id: Schema.String }) },
  Effect.fn("JobMetadata")(function*({ params }) {
    const metadata: Metadata = { title: `Job ${params.id}` }
    return metadata
  }),
)
