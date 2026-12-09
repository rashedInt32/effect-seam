// app/api/jobs/route.ts
import { Effect, Option, Schema } from "effect"
import { App } from "@/lib/app"
import { Jobs } from "@/lib/jobs"
import { NewJob } from "@/lib/jobs/schema"

export const GET = App.route(Effect.gen(function*() {
  const jobs = yield* Jobs
  return Response.json(yield* jobs.recent)
}))

export const POST = App.route(Effect.fn("postJob")(function*(request) {
  const body = yield* Effect.tryPromise(() => request.json()).pipe(
    Effect.flatMap(Schema.decodeUnknownEffect(NewJob)),
    Effect.option,
  )
  if (Option.isNone(body)) {
    return Response.json({ error: "Expected a job" }, { status: 400 })
  }
  const jobs = yield* Jobs
  return yield* jobs.submit(body.value).pipe(
    Effect.map((job) => Response.json(job, { status: 201 })),
    Effect.catchTag("QueueFull", (error) =>
      Effect.succeed(Response.json(error, { status: 503 }))),
  )
}))
