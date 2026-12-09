// app/api/jobs/route.ts
import { Effect } from "effect"
import { App } from "@/lib/app"
import { Jobs } from "@/lib/jobs"
import { NewJob } from "@/lib/jobs/schema"

// GET /api/jobs: the recent jobs as JSON.
export const GET = App.route(Effect.gen(function*() {
  const jobs = yield* Jobs
  return Response.json(yield* jobs.recent)
}))

// POST /api/jobs: seam decodes the body with NewJob. A bad body answers 400.
export const POST = App.route({ body: NewJob }, (_request, { body }) =>
  Effect.gen(function*() {
    const jobs = yield* Jobs
    return yield* jobs.submit(body).pipe(
      Effect.map((job) => Response.json(job, { status: 201 })),
      // A full queue answers 503, with the error as JSON.
      Effect.catchTag("QueueFull", (error) =>
        Effect.succeed(Response.json(error, { status: 503 }))),
    )
  }))
