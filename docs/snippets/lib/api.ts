// lib/api.ts: the handlers, on the server's services.
import { Effect, Layer } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { Api } from "./api-definition"
import { Jobs } from "./jobs"

const JobsHandlers = HttpApiBuilder.group(
  Api,
  "jobs",
  Effect.fn(function*(handlers) {
    const jobs = yield* Jobs
    return handlers.handleAll({
      count: () => Effect.map(jobs.count, (count) => ({ count })),
    })
  }),
)

export const ApiRoutes = HttpApiBuilder.layer(Api).pipe(
  Layer.provide(JobsHandlers),
)
