// app/api/jobs/route.ts
import { Effect } from "effect"
import { App } from "@/lib/app"
import { Jobs } from "@/lib/jobs"
import { NewJob } from "@/lib/jobs/schema"

export const GET = App.route(Effect.gen(function*() {
  const jobs = yield* Jobs
  return Response.json(yield* jobs.recent)
}))

export const POST = App.route({ body: NewJob }, (_request, { body }) =>
  Effect.gen(function*() {
    const jobs = yield* Jobs
    return yield* jobs.submit(body).pipe(
      Effect.map((job) => Response.json(job, { status: 201 })),
      Effect.catchTag("QueueFull", (error) =>
        Effect.succeed(Response.json(error, { status: 503 }))),
    )
  }))
