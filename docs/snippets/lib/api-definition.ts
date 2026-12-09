// lib/api-definition.ts: endpoints and schemas only, so the browser can import it.
import { Schema } from "effect"
import { HttpApi, HttpApiEndpoint, HttpApiGroup } from "effect/http-api"

class JobsGroup extends HttpApiGroup.make("jobs")
  .add(
    HttpApiEndpoint.get("count", "/count", {
      success: Schema.Struct({ count: Schema.Number }),
    }),
  )
  .prefix("/jobs")
{}

export class Api extends HttpApi.make("api").add(JobsGroup).prefix("/api") {}
