# Testing

Test the programs your entry points call, not the entry points. Programs are plain Effects, so you test them with layers.

## Code that reads the request

`Seam.testLayer` stands in for the request. It provides `RequestContext` and `CookieWriter` from plain values. Cookies you write in the test read back through `Seam.cookie`.

Say a program greets the caller and remembers them in a cookie:

<<< @/snippets/testing/greeting.ts

Test it with `@effect/vitest`:

<<< @/snippets/testing/greeting.test.ts

`Seam.testLayer` takes `headers` and `cookies`, both optional. Vitest needs no extra config to import seam.

## App services

Provide them the same way, with the real layer or a test one:

<<< @/snippets/testing/jobs.test.ts

## The wrappers themselves

`App.page`, `App.action` and `App.route` read the live request through `next/headers`. That exists only inside a Next.js request.

To cover them, run the app with `next dev` or `next start` and call it over HTTP.
