# Tracing, logs and error reports

seam adds three things to every page, layout, component, action, route, `App.fn` and `App.run`: a span, log annotations, and a report for failures nobody handled. You install the backends in your app layer, as with any Effect program.

## Spans

When your app layer installs a tracer, such as Effect's OTLP exporter, each entry point runs in a span:

| Entry point | Span name |
| --- | --- |
| route | the method and route pattern, like `GET /jobs/[id]` |
| page, layout, component | `seam.page`, `seam.layout`, `seam.component` |
| action | `seam.action` |
| `App.fn`, `App.run` | `seam.fn`, `seam.run` |
| a `Seam.after` task | `seam.after` |

Route spans are server spans. They carry `http.request.method`, `url.path` and `http.route`. Your own `Effect.fn("name")` spans nest inside.

Without a tracer, seam opens no span, so you pay nothing for it.

### Joining the caller's trace

A route continues the trace in the request's `traceparent` header. An action does the same with the header on the action's POST. A header that is not exactly the W3C shape is ignored, and the span starts a new trace. While Next.js prerenders a route, at build or when it regenerates a static one, there is no caller, so seam reads no header. A GET route that reads nothing then stays static under Cache Components.

`App.api` gets this from Effect's HTTP server, which reads `traceparent` and `b3` itself.

## In next dev

When something fails, the terminal shows your file, the line and the code, with each `Effect.fn` that led there:

```
ProductNotFound: { id: 'p1' }
    at Shop.find (lib/shop.ts:20:19)
    at checkout (app/x/page.tsx:8:37)
    at ProductPage (app/x/page.tsx:16:10)
  18 | const ShopLive = Layer.succeed(Shop, Shop.of({
  19 |   find: Effect.fn("Shop.find")(function*(id: string) {
> 20 |     return yield* new ProductNotFound({ id })
     |                   ^
```

- It is the same for a page, an action, a route, `Seam.after` work, a worker and `App.api`, and through any logger you installed.
- An error with no message shows its fields. Next.js's overlay shows them too.
- Name your steps with `Effect.fn("Shop.find")`. A plain `Effect.gen` has no name to show.
- A schema error doesn't know its line, so it points at the function it happened in.
- `next start` prints as before. An error's fields can be private, and the bundled files have no lines to show.

Messages of seam's own say how to fix the problem and link [their page](../reference/messages).

## Log annotations

Every log line inside an entry point carries `seam.entry`, such as `"page"` or `"route"`. Route logs also carry `http.request.method` and `http.route`, the pattern, such as `/api/jobs/[id]`. Use them to filter logs by entry point.

## Failures nobody handled

These are expected, so seam never reports them:

- navigation, like `Nav.redirect` or `Nav.notFound`
- Next.js's own control flow, like a redirect thrown inside `tryPromise`
- interruption, such as a client that disconnects
- an action's declared errors and its bad input, which end the action's span without an error

A failure can have several parts, such as a redirect plus a cleanup step that died. seam reports it if any part is outside this list. The redirect still happens. An action's declared error beside a defect, or one whose fields fail to encode, is reported and thrown too.

Everything else is a failure nobody handled. seam then does two things:

1. **Routes log it.** A route answers 500 itself, so Next.js never sees the error. seam logs it through your app's logger at error level, with the full cause. The default logger writes it to stderr. The line names the route: `seam: route failed: POST /api/jobs/[id]`.
2. **Every entry point reports it.** seam calls `Seam.ErrorReporter` inside the request's span, before it answers. The report's `entry` names where it came from: `"page"`, `"layout"`, `"component"`, `"action"`, `"route"`, `"api"`, `"fn"`, `"run"`, `"after"` or `"background"`. The last is [a worker that died](./runtime#when-a-worker-dies). For a route and `App.api` the report also holds the `request` and its `route`, such as `/api/jobs/[id]`. What a route streams and its `Seam.after` work carry them too.

Pages, layouts and actions still throw to Next.js, which logs the error and shows your error boundary.

### Send failures to an error tracker

<<< @/snippets/observability/reporter.ts

- **It skips pages, layouts and actions on purpose.** Those throw to Next.js, which tells `onRequestError` in `instrumentation.ts`. Sentry's Next.js setup listens there, so sending them here too counts each one twice. If nothing of yours listens there, send every entry.
- **Pass Sentry the request and route,** or each id becomes a route of its own there. Its `captureRequestError` takes both, as Next.js passes them: `Sentry.captureRequestError(error, { path, method, headers }, { routerKind: "App Router", routePath: route, routeType: "route" })`.
- The default reporter does nothing.
- A reporter that fails or dies is ignored. It never changes the response.
- seam waits for `report` before it answers, for at most 5 seconds. If your tracker is slow, fork inside it with `Effect.forkDetach`.

### Give a wrapping error a message

What a page fails with is what your tracker sees. If nobody recovers from an error, [don't wrap it](./moving#failures-nobody-expects). When you do wrap one, keep its words. A tagged error that wraps another has an empty message of its own, so every failed query looks like the same nameless error. Put the inner words in it:

<<< @/snippets/observability/query-failed.ts

### Your own error logs

seam writes its own failure lines to stderr, where hosts look for errors. Your `Effect.logError` goes to stdout, which is Effect's default. To send all your logs to stderr, merge this into the app layer:

```ts
Layer.succeed(References.LogToStderr, true) // References is from "effect"
```

### Effect's own ErrorReporter

Effect has an `ErrorReporter` module of its own, and libraries such as Sentry's Effect layer listen there. seam tells it of the same failures, so a reporter you install with `ErrorReporter.layer` in your app layer hears pages, actions, routes and workers too. It gets one error at a time, and never a redirect. The entry is on the fiber, as the log annotation `seam.entry`.

Use one or the other. An error tracker wired to both reports each failure twice. seam doesn't wait for Effect's reporters, so prefer `Seam.ErrorReporter` where the process can freeze once the response is sent.

::: tip Next.js's onRequestError misses routes
Next.js's `onRequestError` hook in `instrumentation.ts` sees errors that pages and actions throw. A seam route turns its failure into a 500 response, so that hook never sees it. `Seam.ErrorReporter` sees all of them, with the full Effect cause.
:::
