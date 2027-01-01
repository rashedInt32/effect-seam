# Redirects and errors

## Navigate with Nav

```ts
import { Nav } from "effect-seam"

yield* Nav.redirect("/login")                    // 307
yield* Nav.redirect("/login", { replace: true }) // 307, replaces history
yield* Nav.permanentRedirect("/new-home")        // 308
return yield* Nav.notFound                       // 404, not-found.tsx
return yield* Nav.forbidden                      // 403, forbidden.tsx
return yield* Nav.unauthorized                   // 401, unauthorized.tsx
```

Each one fails with a `Navigation` value and has the type `Effect<never, Navigation>`. seam hands it to Next.js after the Effect ends, so your finalizers run first.

`Nav.forbidden` and `Nav.unauthorized` need this flag:

```js
// next.config.mjs
export default { experimental: { authInterrupts: true } }
```

## What each failure becomes

| Failure | Page, layout, `App.fn`, `App.run` | Action | Route |
| --- | --- | --- | --- |
| `Nav.*` | Next.js navigates | the browser navigates | 307, 308, 404, 403 or 401 |
| listed in the action's `errors` | n/a | `{ _tag: "Failure", error }` | n/a |
| fails with `Form.invalid` | thrown to `error.tsx` | `InvalidInput` failure | 400 |
| input fails its schema | `params` or `searchParams`: 404 | `InvalidInput` failure | `params`: 404. Query or body: 400. Body too large 413, wrong type 415, cross-site form 403 |
| any other failure, or a defect | thrown to `error.tsx` | a defect only: thrown to the error boundary | 500, cause logged |
| a call after `App.dispose()` | thrown | thrown | 503 |

A route handler that returns something other than a `Response`, or a `Response` whose body was already read, is a defect too: it answers 500, and the logged error says which.

A route's answers are plain text or seam's own JSON. To send them in your API's format, use [`errorResponse`](./routes#one-error-format-for-the-whole-api).

An action's other failures don't compile. List them in `errors`, or hide them with `Effect.orDie`.

In production, Next.js hides the message of anything thrown and shows a digest instead. The full error stays in the server log. Users never see your internals.

Show that digest, so a user can quote it and you can find the error in the log:

<<< @/snippets/pages/jobs-error.tsx

## Recover from errors

<<< @/snippets/errors/recover.tsx

- **Use `catchTag` for one error.** It never touches navigation, so the redirect still happens.
- **A catch-all also catches navigation.** `Effect.catch` receives `Navigation` failures too. Re-fail them when `Nav.isNavigation(error)` holds, or your redirects and 404s silently turn into "Something went wrong."

::: warning Match errors by tag, never with instanceof
Next.js loads your modules twice, once for pages and once for routes. In production the first to run builds your services for both. A page can then get an error made by the other copy, and `error instanceof JobNotFound` is false, though your tests pass. `catchTag` compares the `_tag`, so it always works.
:::

## Next.js functions inside Effects

Old code might call Next's own `redirect()` or `notFound()` inside `Effect.tryPromise`, `Effect.promise` or `Effect.sync`. That still works. seam finds those errors anywhere in the cause and rethrows them to Next.js.

The same goes for the signal Next.js throws when a page reads request data during prerendering.

For new code, prefer `Nav.*`. It stays a typed value until seam hands it over, so the compiler sees it.
