# Navigation and errors

## Navigation

```ts
import { Nav } from "@rashed.parvez/seam"

yield* Nav.redirect("/login")                       // 307, push
yield* Nav.redirect("/login", { replace: true })    // 307, replace in the browser history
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
| input fails its schema | `params`: 404 | `InvalidInput` failure | `params`: 404 |
| any other failure or defect | thrown to `error.tsx` | thrown to the error boundary | 500, cause logged |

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
