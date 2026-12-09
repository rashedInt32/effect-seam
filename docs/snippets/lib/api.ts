// lib/api.ts: the handlers, on the server's services.
import { Effect, Layer } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { Api } from "./api-definition"
import { Jobs } from "./jobs"

// One handler per endpoint, using the app's own Jobs service.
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

// The routes App.api serves.
export const ApiRoutes = HttpApiBuilder.layer(Api).pipe(
  Layer.provide(JobsHandlers),
)
