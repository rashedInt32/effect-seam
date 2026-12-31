# HttpApi

If you already describe your API with Effect's `HttpApi`, `App.api` serves it from one catch-all route. Its handlers use the same services as the rest of your app. seam doesn't build them twice.

## Define the API

This is plain Effect. Nothing here is seam-specific.

Keep the endpoints in their own file. It imports no server code, so client components can import it too:

<<< @/snippets/lib/api-definition.ts

The handlers live in a second file, on your app's services:

<<< @/snippets/lib/api.ts

## Mount it

<<< @/snippets/routes/api-route.ts

`GET /api/jobs/count` now answers `{"count": 3}`.

## Rules

- **The prefix equals the folder.** `app/api/[...path]/route.ts` serves `/api/*`, so the `HttpApi` uses `.prefix("/api")`.
- **More specific folders still win.** `app/api/jobs/stream/route.ts` handles its own path, and the catch-all handles the rest.
- **It takes any routes layer.** `App.api` accepts an `HttpApi` layer, or any `HttpRouter` routes layer.
- **Handlers get app services.** A service your app layer lacks is a compile error that starts with `seam:`, as in a page.
- **Handlers read the request through Effect's `HttpServerRequest`.** `Seam.header` and the like don't compile there.
- **Your tracer and logger see each request.** A tracer or logger in your app layer gets the server's request span and its access log.
- **Bodies stop at 1 MiB.** A bigger body answers 413, the same default as `App.route`. Raise it with Effect's `HttpIncomingMessage.MaxBodySize`, provided in your routes layer or app layer.
- **Your app layers are built once.** A routes layer that provides an app layer again, such as `Layer.provide(JobsLive)`, gets the one the runtime already built.
- **A client that leaves interrupts the handler,** whatever the method. This is how Effect's server works, and it differs from `App.route`. Wrap writes that belong together in a transaction or in `Effect.uninterruptible`.
- **Defects reach your error reporter.** `HttpApi` turns declared errors into responses. A defect or an undeclared failure answers 500, is logged at Error, and goes to `Seam.ErrorReporter` as entry `"api"`. A 404, a payload the schema rejects, and a client that left are not reported.

## Calling it from a client component

Effect's `HttpApiClient` builds a typed client from the same definition. In the browser it calls your own origin, so it needs no base URL:

<<< @/snippets/routes/JobCount.tsx

`client.jobs.count()` returns the endpoint's success type, and fails with its declared errors. A wrong path or payload is a compile error.

## In development

An edit to the API module builds a fresh handler on the same runtime. The old handler is disposed after the new one serves its first request, once the old handler's open requests finish.
