// app/jobs/[id]/page.tsx: two ways to recover
import { Nav } from "effect-seam"
import { Effect, Schema } from "effect"
import { App } from "@/lib/app"
import { Jobs } from "@/lib/jobs"

// One error: catchTag leaves navigation alone.
const byTag = (id: string) =>
  Effect.gen(function*() {
    const jobs = yield* Jobs
    const job = yield* jobs.find(id)
    // A finished job sends the visitor to its result page.
    if (job.status === "done") return yield* Nav.redirect(`/jobs/${id}/result`)
    return <p>{job.status}</p>
  }).pipe(Effect.catchTag("JobNotFound", () => Nav.notFound))

// Everything: pass navigation through, or the redirect above never happens.
const catchAll = (id: string) =>
  byTag(id).pipe(
    Effect.catch((error) =>
      Nav.isNavigation(error)
        ? Effect.fail(error)
        : Effect.succeed(<p>Something went wrong.</p>)
    ),
  )

export default App.page(
  { params: Schema.Struct({ id: Schema.String }) },
  ({ params }) => catchAll(params.id),
)
