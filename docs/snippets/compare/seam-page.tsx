// app/jobs/[id]/page.tsx
import { Nav } from "effect-seam"
import { Effect, Schema } from "effect"
import { App } from "@/lib/app"
import { Jobs } from "@/lib/jobs"
import { Sessions } from "@/lib/sessions"

export default App.page(
  { params: Schema.Struct({ id: Schema.String }) },
  Effect.fn("JobPage")(function*({ params }) {
    const sessions = yield* Sessions
    yield* sessions.current.pipe(
      Effect.catchTag("Unauthenticated", () => Nav.redirect("/login")),
    )
    const jobs = yield* Jobs
    const job = yield* jobs.find(params.id).pipe(
      Effect.catchTag("JobNotFound", () => Nav.notFound),
    )
    return <h1>{job.type} is {job.status}</h1>
  }),
)
