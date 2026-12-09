# HttpApi

If you already describe your API with Effect's `HttpApi`, `App.api` serves it from one catch-all route. Its handlers use the same services as the rest of your app. seam doesn't build them twice.

## Define the API

This is plain Effect. Nothing here is seam-specific.

<<< @/snippets/lib/api.ts

## Mount it

<<< @/snippets/routes/api-route.ts

`GET /api/jobs/count` now answers `{"count": 3}`.

## Rules

- **The prefix equals the folder.** `app/api/[...path]/route.ts` serves `/api/*`, so the `HttpApi` uses `.prefix("/api")`.
- **More specific folders still win.** `app/api/jobs/stream/route.ts` handles its own path, and the catch-all handles the rest.
- **It takes any routes layer.** `App.api` accepts an `HttpApi` layer, or any `HttpRouter` routes layer.
- **Handlers get app services.** They read the request through Effect's `HttpServerRequest`, not `Seam.header`.
- **Your tracer and logger see each request.** A tracer or logger in your app layer gets the server's request span and its access log.

## In development

An edit to the API module builds a fresh handler on the same runtime. The old handler is disposed after the new one serves its first request, once the old handler's open requests finish.
