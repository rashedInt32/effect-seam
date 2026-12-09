# Headers and cookies

## Read the request

Four helpers work in every seam handler: pages, layouts, actions, routes, `App.fn` and `App.run`.

| Helper | Gives you |
| --- | --- |
| `Seam.header(name)` | `string \| undefined` |
| `Seam.headers` | all headers, read-only |
| `Seam.cookie(name)` | `string \| undefined` |
| `Seam.cookies` | every cookie as `{ name, value }` |

<<< @/snippets/request/theme-page.tsx

Reading a header or a cookie makes the page dynamic, as in plain Next.js.

## Write cookies

`Seam.setCookie` and `Seam.deleteCookie` work in actions and route handlers:

<<< @/snippets/request/actions.ts

`setCookie` takes the usual options: `path`, `domain`, `maxAge`, `expires`, `httpOnly`, `secure`, `sameSite`, `priority` and `partitioned`.

To delete a cookie, pass the same `path` and `domain` it was set with. A cookie set on `/jobs` is only removed by a delete on `/jobs`.

### Why pages can't write cookies

Next.js forbids cookie writes while a page renders. seam makes that a type error instead of a runtime crash:

- Every handler gets the `RequestContext` service, which reads.
- Only actions and route handlers also get `CookieWriter`, which writes.
- `Seam.setCookie` needs `CookieWriter`, so it doesn't compile in a page.

### Session cookies

For a session cookie, store an opaque random token, never a user id. Look the token up on the server. Set it like this:

```ts
yield* Seam.setCookie("session", token, {
  httpOnly: true,           // browser JavaScript can't read it
  secure: true,             // sent over HTTPS only
  sameSite: "lax",          // held back from cross-site posts
  path: "/",                // every page gets it
  maxAge: 60 * 60 * 24 * 7, // one week, in seconds
})
```

## Request data in services

Your layer builds once and is shared by every request, so it can't capture a request. A service method that needs the request says so in its type. The handler that calls it provides it.

<<< @/snippets/lib/sessions.ts

`current` has the type `Effect<User, Unauthenticated, RequestContext>`. Any seam handler can call it, because every handler provides `RequestContext`. The [layout example](./pages#layouts) uses it to send signed-out visitors to the login page.

### Batched lookups share one caller's request

::: warning Don't read the request inside a shared resolver
Effect's `RequestResolver` batches `Effect.request` calls from different requests. The batch runs with the context of the caller that started it. So a resolver that reads `Seam.header` or `Seam.cookie` reads one user's request for every user in the batch. The types block this unless you cast.
:::

Read the request in the handler instead, and put what the lookup needs on the request itself, such as the user id. If the resolver needs a caller's service, list it in the request's requirements and read it from `entry.context`. To keep users in separate batches, use `RequestResolver.makeGrouped`.
