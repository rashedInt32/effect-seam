import { Effect, Schema } from "effect"
import { App } from "@/lib/app"
import { NewJob } from "@/lib/job"
import { Jobs } from "@/lib/jobs"

export const dynamic = "force-dynamic"

// next-effect cast the body (`body.type as Type`). Here it is decoded, and
// every failure has a deliberate status.
export const POST = App.route(Effect.fn("postJob")(function*(request) {
  const body = yield* Effect.tryPromise(() => request.json()).pipe(
    Effect.flatMap(Schema.decodeUnknownEffect(NewJob)),
    Effect.option,
  )
  if (body._tag === "None") return Response.json({ error: "Expected { type }" }, { status: 400 })
  const jobs = yield* Jobs
  return yield* jobs.submit(body.value.type).pipe(
    Effect.map((job) => Response.json(job, { status: 201 })),
    Effect.catchTag("QueueFull", (e) => Effect.succeed(Response.json(e, { status: 503 }))),
  )
}))
