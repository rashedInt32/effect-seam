// app/api/jobs/[id]/route.ts
import { Effect, Schema } from "effect"
import { App } from "@/lib/app"
import { Jobs } from "@/lib/jobs"

export const GET = App.route(
  { params: Schema.Struct({ id: Schema.String }) },
  (_request, { params }) =>
    Effect.gen(function*() {
      const jobs = yield* Jobs
      return yield* jobs.find(params.id).pipe(
        // Found: answer with the job as JSON.
        Effect.map((job) => Response.json(job)),
        // Not found: answer 404 with a short JSON message.
        Effect.catchTag("JobNotFound", () =>
          Effect.succeed(
            Response.json({ error: "No such job" }, { status: 404 }),
          )),
      )
    }),
)
