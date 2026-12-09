// Audit B9: a client component calls an App.api mount through Effect's typed
// HttpApiClient, from a definition file that imports no server code.
import { afterEach, describe, expect, it } from "@effect/vitest"
import { Context, Effect, Layer, Schema } from "effect"
import { FetchHttpClient } from "effect/http"
import { HttpApi, HttpApiBuilder, HttpApiClient, HttpApiEndpoint, HttpApiGroup } from "effect/http-api"
import * as Runtime from "../src/internal/runtime.ts"
import { Seam } from "../src/index.ts"
import { inRequest } from "./helpers.ts"

afterEach(() => Runtime.resetAll())

// lib/api-definition.ts: schemas and endpoints only, safe for the browser.
class JobsGroup extends HttpApiGroup.make("jobs")
  .add(HttpApiEndpoint.get("count", "/count", { success: Schema.Struct({ count: Schema.Number }) }))
  .prefix("/jobs")
{}
class Api extends HttpApi.make("api").add(JobsGroup).prefix("/api") {}

// lib/api.ts: the handlers, on the server's services.
class Jobs extends Context.Service<Jobs, { readonly count: Effect.Effect<number> }>()("test/Jobs") {}
const ApiRoutes = HttpApiBuilder.layer(Api).pipe(
  Layer.provide(HttpApiBuilder.group(Api, "jobs", (handlers) =>
    handlers.handle("count", () =>
      Effect.gen(function*() {
        const jobs = yield* Jobs
        return { count: yield* jobs.count }
      })))),
)

describe("HttpApiClient against App.api", () => {
  it("calls an endpoint with typed results", async () => {
    const App = Seam.make(Layer.succeed(Jobs, Jobs.of({ count: Effect.succeed(3) })))
    const { GET } = App.api(ApiRoutes)
    // The browser's fetch, routed to the mounted handler.
    const fetch = (input: RequestInfo | URL, init?: RequestInit) =>
      inRequest({}, () => GET(new Request(input, init), { params: Promise.resolve({ path: ["jobs", "count"] }) }))
    const count = await Effect.runPromise(
      Effect.gen(function*() {
        const client = yield* HttpApiClient.make(Api, { baseUrl: "http://localhost" })
        return yield* client.jobs.count()
      }).pipe(Effect.provide(FetchHttpClient.layer), Effect.provideService(FetchHttpClient.Fetch, fetch as typeof globalThis.fetch)),
    )
    expect(count).toEqual({ count: 3 })
  })
})
