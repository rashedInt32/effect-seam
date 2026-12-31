# Moving an app to seam

You can move one file at a time. A seam page and a plain page run side by side, so nothing forces a big rewrite. This page lists what changes when you do. It comes from moving an open source app with 78 routes and 54 pages, whose own 1,505 tests had to pass unchanged.

## Where to start

1. Write `lib/app.ts` with the services every entry point needs, such as the database. Keep [heavy services out of it](./runtime#what-belongs-in-the-app-layer).
2. Move the routes that write data first. They gain the most from typed errors.
3. Move pages behind a sign-in next, with [a guard](./guards).
4. Leave a page that only translates and renders as it is. seam adds nothing there.

## Keep your API's errors

Clients of an existing API read its errors in one shape. Say that shape once, with [`errorResponse`](./routes#one-error-format-for-the-whole-api) on `Seam.make`, and every failed route uses it: a guard's 401, a typed error, bad input and a crash. In the app I moved, this one option replaced the error code of 43 handlers.

A handler that caught its own crash and answered 500 often only logged it. With `errorResponse` seam logs that 500 and sends it to [`Seam.ErrorReporter`](./observability#send-failures-to-an-error-tracker) too, so expect your tracker to hear of a few more.

## Failures nobody expects

Most promises you wrap reject only when something is broken: the database is down, a library has a bug. Run those with `Effect.promise`. The rejection becomes a defect, so no caller has to handle it:

<<< @/snippets/moving/query.ts

- A page throws the database's own error to Next.js, and your error tracker shows its words.
- A route answers 500, or what your `errorResponse` says. seam logs it with the route's name and reports it.
- Where a failure has an answer, use `Effect.tryPromise` and recover right there.

Don't wrap every rejection in one error type of your own, such as `Unexpected`. Each page then fails with that wrapper, and you need code to take it off again. The app I moved had three helpers for it.

::: warning Look for recovery code when you change a call
An Effect from `Effect.promise` can't fail, as far as its type says. `mapError`, `Effect.catch` and `orElseSucceed` on it still compile, and never run. `catchTag` stops compiling, so it is safe. To recover from a defect, use `Effect.catchDefect`.
:::

## What behaves differently

- **Page params arrive decoded.** Next.js passes a page `%C3%A9t%C3%A9`, and seam passes `été`. If your page looked the encoded text up, it now finds what it missed. `generateMetadata` got decoded params already.
- **A repeated query key can be a 404.** `?q=a&q=b` is a list, and `Schema.String` refuses a list. Declare `Schema.Array(Schema.String)`, which takes one value or many, where a key may repeat.
- **An action returns a result, not the value.** A caller that read `const job = await createJob(input)` reads `result.value` after it checks `result._tag`. Bad input is a `Failure` where it may have thrown before. See [Calling an action](./actions#call-it-three-ways).
- **`body` decodes before your handler runs.** It refuses JSON without a content type with a 415, since another site can send that. If your clients leave the content type out, leave `body` out, read `request.json()` in the handler, and decode with `Schema.decodeUnknownEffect`.

## Queries behind unstable_cache

Run the Effect inside it with `App.run`. Only the value is stored:

<<< @/snippets/moving/cached-query.ts

Next.js builds the cache key from the function's source text, your key and the arguments. Here every query shares one source text, so two queries with the same key would answer for each other. Give each its own.

## Libraries that return promises

Wrap the call, and keep a helper for one you call often:

```ts
// lib/i18n.ts, for next-intl
export const translations = (namespace: string) =>
  Effect.promise(() => getTranslations(namespace))
```

Request data, React's cache and static rendering all keep working inside `Effect.promise`.

## Tests you already have

Tests that call `GET(request)` or a page directly keep working. Tests that mock `next/cache` or `next/navigation` need [one line of Vitest config](./testing#tests-that-mock-next-js).
