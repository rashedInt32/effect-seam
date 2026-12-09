// lib/api-definition.ts: endpoints only, safe to import in the browser
import { Schema } from "effect"
import { HttpApi, HttpApiEndpoint, HttpApiGroup } from "effect/http-api"

// GET /api/jobs/count answers { count }.
class JobsGroup extends HttpApiGroup.make("jobs")
  .add(
    HttpApiEndpoint.get("count", "/count", {
      success: Schema.Struct({ count: Schema.Number }),
    }),
  )
  .prefix("/jobs")
{}

export class Api extends HttpApi.make("api").add(JobsGroup).prefix("/api") {}
