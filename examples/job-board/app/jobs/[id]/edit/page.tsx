import { App, findJob, viewer } from "@/lib/app"
import { JobId } from "@/lib/jobs/schema"
import { Nav } from "effect-seam"
import { Effect, Schema } from "effect"
import type { Metadata } from "next"
import { SignIn } from "../../../(auth)/SignIn"
import { JobForm } from "../../JobForm"

export const metadata: Metadata = { title: "Edit a job" }

export default App.page(
  { params: Schema.Struct({ id: JobId }) },
  Effect.fn("EditJobPage")(function*({ params }) {
    const user = yield* Effect.orDie(viewer())
    if (user === undefined) {
      return <SignIn title="Sign in to edit a job" to={`/jobs/${params.id}/edit`} />
    }
    const job = yield* findJob(params.id)
    // The action checks this again. A page is no protection for an action.
    if (job.owner !== user.id) return yield* Nav.notFound
    return (
      <div className="flex flex-col gap-6">
        <h1 className="text-xl font-medium">Edit a job</h1>
        {/* Next.js keeps this page when you leave it, and a field that is kept
            ignores a new text. Another job, or a changed one, starts over. */}
        <JobForm key={JSON.stringify(job)} job={job} />
      </div>
    )
  }),
)
