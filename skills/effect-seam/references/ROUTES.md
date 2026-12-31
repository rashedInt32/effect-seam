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

- Options, all optional: `params`, `searchParams`, `body`, `maxBodySize`, `onDisconnect`. The handler gets `(request, { params, searchParams, body })`. An undeclared one is `undefined`.
- `body` decodes JSON as written, or a form from strings like an action input. A mismatch or malformed body answers 400 with `{ _tag: "InvalidInput", issues }`. A non-empty body with no content type, or another type, answers 415. An empty body decodes as `undefined`. A form whose `Origin` is another site answers 403, as Next checks for actions. Declaring `body` consumes the raw request body.
- `maxBodySize` caps the body in bytes, default 1 MiB. A bigger body answers 413 before seam reads past the cap. Raise it for uploads. The route throws when defined if it isn't a finite number, zero or more, or if there is no `body` schema, since a handler that reads the body itself gets no cap.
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

## One error format for the whole API

`errorResponse` on `Seam.make` turns every failed route into a `Response`, so no route needs its own `catchTag` for the shape:

```ts
export const App = Seam.make(AppLive, {
  errorResponse: ({ error, reason, status }) =>
    Predicate.isTagged(error, "JobNotFound")
      ? Response.json({ error: "No such job" }, { status: 404 })
      : Response.json({ error: reason }, { status }),
})
```

- `reason` is `unauthorized`, `forbidden`, `notFound`, `invalidInput`, `tooLarge`, `unsupportedMediaType`, `crossSite`, `failure` for a typed error, or `defect`. `status` is what seam would answer. `issues` is filled for `invalidInput`. `error` is what the handler failed or died with. `request` is the request.
- `undefined` leaves a failure to seam. `App.route({ errorResponse }, handler)` is asked before the app's.
- `Nav.unauthorized` in a guard goes through it. Redirects, Next's own errors and `App.api` don't.
- A defect is always logged and reported. A typed error is when it is answered with 500 or more.
- Never put `error` or its message in the answer without choosing the words: it can hold a query or a path.
- Build the `Response` in the function. One shared object can be sent only once.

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
- A redirect answers a form post with 303 instead, as Next does, so the browser does not post the form again.
- Any other failure or defect: 500 with no detail. seam logs the full cause on the server.
- A client that disconnects interrupts a `GET` or a `HEAD`. Any other method runs to its end, so a write never stops halfway. Set `onDisconnect: "interrupt"` on a costly `POST` that writes nothing, such as an AI call. A streamed body ends with its client in any method, so wrap writes inside one of its items in `Effect.uninterruptible`. `App.api` is different: Effect's server interrupts every method, so wrap several writes there in `Effect.uninterruptible`.

For a `Cache-Control` header, use `Seam.cacheControl` instead of a hand-written string. `visibility` is required, and ages are durations such as `"1 minute"`. A bare number doesn't compile, because Effect reads it as milliseconds:

```ts
return Response.json(jobs, {
  headers: { "Cache-Control": Seam.cacheControl({ visibility: "public", maxAge: "1 minute" }) },
})
```

## Streaming and server-sent events

`Seam.sse(events, schema)` answers with server-sent events. `events` is a Stream, or an Effect that subscribes and returns one:

```ts
// app/api/jobs/stream/route.ts
export const GET = App.route(Effect.gen(function*() {
  const jobs = yield* Jobs
  return yield* Seam.sse(jobs.subscribe, Job)
}))
```

- Each value goes out as one `data:` frame with its JSON encoding under the schema.
- `jobs.subscribe` has the type `Effect<Stream<Job>, never, Scope>`. Build it with `PubSub.subscribe(pubsub).pipe(Effect.map(Stream.fromSubscription))`. `Seam.sse` runs it before the response starts, so a client that has the headers misses nothing. When it fails, `Seam.sse` fails with the same error, so `Nav.unauthorized` answers 401.
- A client that leaves interrupts the stream and runs its finalizers. A failure after the response started ends the stream, logged and reported as entry `"route"`, and the browser reconnects.
- A comment frame goes out every 15 seconds, so a proxy keeps a quiet connection open. Pass `{ keepAlive: "30 seconds" }` as the third argument to change it, or `{ keepAlive: false }` for none.

In a client component, decode with the same schema:

```tsx
"use client"
import { Sse } from "effect-seam/client"

useEffect(() => Sse.listen("/api/jobs/stream", Job, (job) => setJobs((all) => [job, ...all])), [])
```

`Sse.listen` returns the close function, and skips events that don't decode. Its options take `onInvalid` and `onError`. It stays connected until closed: where the browser gives up, on any answer other than 200, it reopens after a wait that grows to 30 seconds. That includes a 401, whose status the browser hides, so call the close function to stop. `Sse.decoder(Job)` decodes one `data` string to an `Option` for your own `EventSource`. Keep `Job` in a file with no server imports.

For a plain byte stream, return `new Response(yield* Stream.toReadableStreamEffect(stream))`. The body runs on the app services after the handler returns, and only as fast as the client reads. Put `Stream.buffer` before it to keep a job going when the client is slow. Use this for a format `Seam.sse` can't send, such as one that ends with a bare `[DONE]`.

## An HttpApi on the same services

`App.api` serves an Effect `HttpApi`, or any `HttpRouter` routes layer, from a catch-all route. Its handlers get the app services, and one that needs a service the app layer lacks doesn't compile. They read the request through `HttpServerRequest`, since `Seam.header` doesn't compile there.

Put the endpoints in a file with no server imports, so client components can import it:

```ts
// lib/api-definition.ts
import { Schema } from "effect"
import { HttpApi, HttpApiEndpoint, HttpApiGroup } from "effect/http-api"

class JobsGroup extends HttpApiGroup.make("jobs")
  .add(HttpApiEndpoint.get("count", "/count", { success: Schema.Struct({ count: Schema.Number }) }))
  .prefix("/jobs")
{}

export class Api extends HttpApi.make("api").add(JobsGroup).prefix("/api") {}
```

```ts
// lib/api.ts
import { Effect, Layer } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { Api } from "./api-definition"
import { Jobs } from "./jobs"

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

A client component calls it through Effect's typed client. In the browser, relative paths resolve against the page, so no base URL is needed:

```ts
const countJobs = Effect.gen(function*() {
  const client = yield* HttpApiClient.make(Api)
  return yield* client.jobs.count()
}).pipe(Effect.provide(FetchHttpClient.layer))
```

The API prefix equals the folder path of the catch-all route. `app/api/[...path]/route.ts` serves `/api/*`, so the `HttpApi` uses `.prefix("/api")`. More specific route folders, such as `app/api/jobs/stream/route.ts`, still win over the catch-all.

A body over 1 MiB answers 413, as in `App.route`. Raise it by providing `HttpIncomingMessage.MaxBodySize` from `effect/http` in the routes layer or the app layer: `Layer.succeed(HttpIncomingMessage.MaxBodySize, ByteSize.megabytes(8))`.
