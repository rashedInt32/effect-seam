import { Seam } from "effect-seam"
import { Effect } from "effect"
import { App } from "@/lib/app"
import { NewJob } from "@/lib/job"
import { Jobs } from "@/lib/jobs"

export const dynamic = "force-dynamic"

// next-effect cast the body (`body.type as Type`). Here seam decodes it: a bad
// body answers 400 with InvalidInput, and every other failure has a status.
export const POST = App.route({ body: NewJob }, (_request, { body }) =>
  Effect.gen(function*() {
    const jobs = yield* Jobs
    // Resolves next/cache through seam's #next/cache map in a real route.
    yield* Seam.revalidateTag("jobs")
    return yield* jobs.submit(body.type).pipe(
      Effect.map((job) => Response.json(job, { status: 201 })),
      Effect.catchTag("QueueFull", (e) => Effect.succeed(Response.json(e, { status: 503 }))),
    )
  }))
