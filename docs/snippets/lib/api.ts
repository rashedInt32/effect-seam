// lib/api.ts
import { Effect, Layer, Schema } from "effect"
import {
  HttpApi,
  HttpApiBuilder,
  HttpApiEndpoint,
  HttpApiGroup,
} from "effect/http-api"
import { Jobs } from "./jobs"

class JobsGroup extends HttpApiGroup.make("jobs")
  .add(
    HttpApiEndpoint.get("count", "/count", {
      success: Schema.Struct({ count: Schema.Number }),
    }),
  )
  .prefix("/jobs")
{}

export class Api extends HttpApi.make("api").add(JobsGroup).prefix("/api") {}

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
