# Route handlers

## A route

```ts
// app/api/jobs/route.ts
import { Effect } from "effect"
import { App } from "@/lib/app"
import { Jobs } from "@/lib/jobs"
import { NewJob } from "@/lib/jobs/schema"

export const POST = App.route({ body: NewJob }, (_request, { body }) =>
  Effect.gen(function*() {
    const jobs = yield* Jobs
    return yield* jobs.submit(body).pipe(
      Effect.map((job) => Response.json(job, { status: 201 })),
      Effect.catchTag("QueueFull", (error) => Effect.succeed(Response.json(error, { status: 503 }))),
    )
  }))
```

- Options, all optional: `params`, `searchParams`, `body`, `maxBodySize`. The handler gets `(request, { params, searchParams, body })`. An undeclared one is `undefined`.
- `body` decodes JSON as written, or a form from strings like an action input. A mismatch or malformed body answers 400 with `{ _tag: "InvalidInput", issues }`. Other content types answer 415. Declaring `body` consumes the raw request body.
- `maxBodySize` caps the body in bytes, default 1 MiB. A bigger body answers 413 before seam reads past the cap. Raise it for uploads.
- `searchParams` decodes the query from strings. A mismatch answers 400 with `InvalidInput`, not 404.
- The handler is an Effect, or `(request, context) => Effect`. A handler that needs no request is a plain Effect:

  ```ts
  export const GET = App.route(Effect.gen(function*() {
    const jobs = yield* Jobs
    return Response.json(yield* jobs.recent)
  }))
  ```

- Pass `{ params: Schema }` first to decode segments. A bad segment answers 404.
- Give every expected failure a deliberate status with `catchTag`. `Response.json(error)` on a `Schema.TaggedError` sends its fields plus `_tag`, for example `{"_tag":"QueueFull","retryAfterMs":1000}`.
- GET handlers are dynamic by default in Next.js 16.

```ts
// app/api/jobs/[id]/route.ts
export const GET = App.route(
  { params: Schema.Struct({ id: Schema.String }) },
  (_request, { params }) =>
    Effect.gen(function*() {
      const jobs = yield* Jobs
      const job = yield* jobs.find(params.id)
      return Response.json(job)
    }),
)
```

## What the client receives

- A returned `Response` as is.
- `Nav.redirect` gives 307, `Nav.permanentRedirect` 308, `Nav.notFound` 404, `Nav.forbidden` 403, `Nav.unauthorized` 401.
- Any other failure or defect: 500 with no detail. seam logs the full cause on the server.
- A client that disconnects interrupts the Effect, and the status is 499.

## Streaming and server-sent events

`Stream.toReadableStreamEffect` turns a Stream into a response body that runs on the app services after the handler returns. A client that disconnects cancels the body, which interrupts the stream.

```ts
// app/api/jobs/stream/route.ts
import { Effect, Schema, Stream } from "effect"
import { App } from "@/lib/app"
import { Jobs } from "@/lib/jobs"
import { JobJson } from "@/lib/jobs/schema"

const toEvent = Schema.encodeSync(JobJson)

export const GET = App.route(Effect.gen(function*() {
  const jobs = yield* Jobs
  const events = Stream.unwrap(Effect.gen(function*() {
    const updates = yield* jobs.subscribe
    return Stream.make(": connected\n\n").pipe(
      Stream.concat(updates.pipe(Stream.map((job) => `data: ${toEvent(job)}\n\n`))),
    )
  }))
  const body = yield* Stream.toReadableStreamEffect(Stream.encodeText(events))
  return new Response(body, {
    headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform" },
  })
}))
```

Two details make this correct:

- The opening comment flushes the headers. Node sends headers with the first body chunk, so a quiet stream would otherwise leave the client waiting.
- `jobs.subscribe` has the type `Effect<Stream<Job>, never, Scope>`: it subscribes when it runs, and `Stream.unwrap` keeps that subscription for the life of the stream. The opening comment goes out after the subscription exists, so nothing published after the client sees the headers is lost. Build it in the service with `PubSub.subscribe(pubsub).pipe(Effect.map(Stream.fromSubscription))`.

`JobJson` is `Schema.fromJsonString(Schema.toCodecJson(Job))`, so the browser can decode each event with the same schema.

## An HttpApi on the same services

`App.api` serves an Effect `HttpApi`, or any `HttpRouter` routes layer, from a catch-all route. Its handlers get the app services.

```ts
// lib/api.ts
import { Effect, Layer, Schema } from "effect"
import { HttpApi, HttpApiBuilder, HttpApiEndpoint, HttpApiGroup } from "effect/http-api"
import { Jobs } from "./jobs"

class JobsGroup extends HttpApiGroup.make("jobs")
  .add(HttpApiEndpoint.get("count", "/count", { success: Schema.Struct({ count: Schema.Number }) }))
  .prefix("/jobs")
{}

export class Api extends HttpApi.make("api").add(JobsGroup).prefix("/api") {}

const JobsHandlers = HttpApiBuilder.group(Api, "jobs", Effect.fn(function*(handlers) {
  const jobs = yield* Jobs
  return handlers.handleAll({ count: () => Effect.map(jobs.count, (count) => ({ count })) })
}))

export const ApiRoutes = HttpApiBuilder.layer(Api).pipe(Layer.provide(JobsHandlers))
```

```ts
// app/api/[...path]/route.ts
import { App } from "@/lib/app"
import { ApiRoutes } from "@/lib/api"

export const { GET, POST, PUT, PATCH, DELETE } = App.api(ApiRoutes)
```

The API prefix equals the folder path of the catch-all route. `app/api/[...path]/route.ts` serves `/api/*`, so the `HttpApi` uses `.prefix("/api")`. More specific route folders, such as `app/api/jobs/stream/route.ts`, still win over the catch-all.
