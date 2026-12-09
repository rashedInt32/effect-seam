# Gotchas and FAQ

## Gotchas

These are the things most likely to trip you up.

### My static page built the layer during `next build`

A page that reads no request data is prerendered, and prerendering runs its Effect. If your layer needs runtime-only resources such as a database, add `export const dynamic = "force-dynamic"` to that page. Under Cache Components, use `yield* Seam.connection` instead. See [Static or dynamic](../guide/pages#static-or-dynamic).

### My redirect turned into "Something went wrong"

A catch-all such as `Effect.catch` also catches `Navigation` failures. Use `catchTag` for specific errors. In a catch-all, re-fail anything where `Nav.isNavigation(error)` holds. See [Recover from errors](../guide/errors#recover-from-errors).

### Next.js registered my schema as a server action

Every export of a `"use server"` file becomes an action. Export only `App.action(...)` results from those files. Keep schemas, errors and programs in `lib/`.

### My file field doesn't decode

Use `Form.File`, not `Schema.File`, so a form post passes the `File` through.

### A client component fails to build after importing seam

Client components import `effect-seam/client`. The main entry is server code.

### `Nav.forbidden` does nothing

`Nav.forbidden` and `Nav.unauthorized` need `experimental: { authInterrupts: true }` in `next.config`.

### `setCookie` doesn't compile in my page

That's on purpose. Next.js forbids cookie writes while rendering. Write cookies in an action or a route handler.

### My action returns an `Option` and the browser gets an error

React can't serialize class instances such as `Option` or `DateTime`. Return plain data, or declare an `output` schema to encode the value first.

### My in-memory data reset in dev

Each edit to a service installs a fresh runtime, and the first request in each module graph does too. Keep data you care about outside the process. See [Lifecycle](../guide/runtime#lifecycle).

## FAQ

### Do I have to convert my whole app?

No. Convert one file at a time. A seam page and a plain page can sit side by side.

### Does seam work with the Pages Router?

It targets the App Router. The Pages Router is untested.

### Does it work on the edge runtime?

It targets the Node.js runtime. The edge runtime is untested.

### What does it cost per request?

About 0.01 ms per request over a hand-wired `runtime.runPromise`, measured in a production build.

### Can I run two apps in one process?

Yes. Give each one a key: `Seam.make(AdminLive, { key: "admin" })`.

### Can I use my existing `HttpApi`?

Yes. Serve it from a catch-all route with [`App.api`](../guide/http-api).
