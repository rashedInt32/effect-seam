# Navigation and errors

## Navigation

```ts
import { Nav } from "effect-seam"

yield* Nav.redirect("/login")                       // 307. Next pushes from an action, replaces elsewhere
yield* Nav.redirect("/login", { replace: true })    // 307, always replaces the history entry
yield* Nav.permanentRedirect("/new-home")           // 308
return yield* Nav.notFound                          // 404, renders not-found.tsx
return yield* Nav.forbidden                         // 403, renders forbidden.tsx
return yield* Nav.unauthorized                      // 401, renders unauthorized.tsx
```

Each one fails with a `Navigation` value and has the type `Effect<never, Navigation>`. seam hands it to Next.js after the Effect ends, so finalizers run first.

`Nav.forbidden` and `Nav.unauthorized` need this in `next.config`:

```js
export default { experimental: { authInterrupts: true } }
```

## What each entry point does with a failure

| Failure | Page, layout, `App.fn`, `App.run` | Action | Route |
| --- | --- | --- | --- |
| `Nav.*` | Next.js navigates | browser navigates | 307, 308, 404, 403 or 401 response |
| declared in `errors` | not applicable | `{ _tag: "Failure", error }` | not applicable |
| input fails its schema | `params` or `searchParams`: 404 | `InvalidInput` failure | `params`: 404. Query or body: 400. Body too large 413, wrong type 415, cross-site form 403 |
| any other failure or defect | thrown to `error.tsx` | a compile error for failures; a defect throws to the error boundary | 500, cause logged |

In production, Next.js hides the message of anything thrown and shows a digest. The full error stays in the server log.

## Recovering

Handle a specific error with `catchTag`. It leaves navigation alone.

```ts
Effect.gen(function*() {
  const accounts = yield* Accounts
  const account = yield* accounts.find(id)
  if (account.closed) return yield* Nav.redirect("/closed")
  return <AccountView account={account} />
}).pipe(Effect.catchTag("AccountNotFound", () => Nav.notFound))
```

Never test a service's error with `instanceof`. In production Next.js loads its class twice, once for pages and once for routes, and the services of both come from one copy. Compare `_tag`, or use `catchTag`.

Don't wrap every rejected promise in one typed error, such as `Unexpected`. Pages then fail with the wrapper, and it needs unwrapping everywhere. `Effect.promise` makes the rejection a defect that keeps the original error. On such an Effect `mapError`, `Effect.catch` and `orElseSucceed` compile and never run, so recover with `Effect.catchDefect`, or use `Effect.tryPromise` there.

A catch-all recovery also receives `Navigation` failures. Re-fail them so the redirect still happens:

```ts
effect.pipe(
  Effect.catch((error) =>
    Nav.isNavigation(error) ? Effect.fail(error) : Effect.succeed(<p>Something went wrong.</p>)
  ),
)
```

## Next.js functions inside Effects

Code that calls Next's own `redirect()` or `notFound()` inside `Effect.tryPromise`, `Effect.promise` or `Effect.sync` still works. seam finds those errors anywhere in the cause and rethrows them to Next.js. The same goes for the signal Next.js throws when a page reads request data during prerendering.

For new code, prefer `Nav.*`: it stays a typed value until seam hands it over.

## Tracing, logs and error reports

- With a tracer in the app layer, each entry point runs in a span: `GET /jobs/[id]` for routes, `seam.page`, `seam.layout`, `seam.component`, `seam.action`, `seam.fn`, `seam.run`, and `seam.after` for `Seam.after` tasks. Without one, seam opens no span.
- Routes and actions continue the caller's W3C `traceparent`. An invalid header starts a new trace.
- Log lines inside an entry point carry `seam.entry`. Route logs also carry `http.request.method` and `http.route`, the pattern.
- A route failure nobody handled is logged at error level through the app's logger, with its cause, and answers 500. The line names it: `seam: route failed: POST /api/jobs/[id]`.
- `Seam.ErrorReporter` receives `{ entry, cause }`, plus `request` and `route` (the pattern, such as `/api/jobs/[id]`) for a route and `App.api`, for every failure nobody handled, from every entry point including `App.api` (entry `"api"`), and for a worker in the layer that died (entry `"background"`). Effect's own `ErrorReporter` hears the same failures, so wire an error tracker to one of the two, not both. Navigation, Next.js control flow, a client that left, declared action errors and bad input are never reported. Provide it in the app layer:

```ts
// Next.js never sees these fail. It reports the others itself, through onRequestError.
const unseen = ["route", "api", "after", "background"]
const ReporterLive = Layer.succeed(Seam.ErrorReporter, {
  report: ({ entry, cause }) =>
    unseen.includes(entry) ? Effect.sync(() => tracker.capture(Cause.squash(cause), { entry })) : Effect.void,
})
```

- Sentry's Next.js setup listens to `onRequestError`, so a reporter that sends every entry counts each failed page twice. Send every entry only when nothing listens there.
- A page's error reaches the tracker as it is. A tagged error that wraps a `cause` has an empty message, so give it one: `override get message() { return `Query failed: ${this.cause}` }`.
- `Effect.logError` writes to stdout by default, while seam's own failure lines go to stderr. `Layer.succeed(References.LogToStderr, true)` in the app layer sends them all to stderr.

- A reporter that fails is ignored. seam waits for it before answering, for at most 5 seconds. If it is slow, fork inside it with `Effect.forkDetach`.
