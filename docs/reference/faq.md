# Gotchas and FAQ

## Gotchas

These are the things most likely to trip you up.

### My static page built the layer during `next build`

A page that reads no request data is prerendered, and prerendering runs its Effect. If your layer needs something that exists only at runtime, such as a database, start the component that uses it with `yield* Seam.connection`, inside `<Suspense>`. See [Static or dynamic](../guide/pages#static-or-dynamic).

### `"dynamic" is not compatible with nextConfig.cacheComponents`

New Next.js apps turn Cache Components on, and those refuse `export const dynamic = "force-dynamic"`. Remove the line, and use `yield* Seam.connection` in a component inside `<Suspense>`. See [Static or dynamic](../guide/pages#static-or-dynamic).

### Next.js encountered the unstable value `Date.now()` or `Math.random()`

Before seam 0.5, a page that logged, traced or used Effect's `HttpClient` hit this under Cache Components. Update seam. If it still names your page, the page reads one of them itself. Read the time with `DateTime.now`, and put a random value after `yield* Seam.connection`.

### Next.js encountered uncached or runtime data during prerendering

Something in the page waits for a request outside `<Suspense>`: `Seam.connection`, a header or a cookie, or `DateTime.now`. Before 0.5.1, `Effect.withLogSpan` did too. Move it into an `App.component` inside `<Suspense>`.

### My redirect turned into "Something went wrong"

A catch-all such as `Effect.catch` also catches `Navigation` failures. Use `catchTag` for specific errors. In a catch-all, re-fail anything where `Nav.isNavigation(error)` holds. See [Recover from errors](../guide/errors#recover-from-errors).

### Next.js registered my schema as a server action

Every export of a `"use server"` file becomes an action. Export only `App.action(...)` results from those files. Keep schemas, errors and programs in `lib/`.

### Every page sends more JavaScript since I added a service

The service's imports reach a client component, and every page imports your app layer. See [What belongs in the app layer](../guide/runtime#what-belongs-in-the-app-layer).

### `instanceof` works in my tests and fails in production

Next.js loads your error class twice there. Match by tag instead. See [Recover from errors](../guide/errors#recover-from-errors).

### My error tracker reports page errors twice

Next.js reports them too. See [Send failures to an error tracker](../guide/observability#send-failures-to-an-error-tracker).

### `vi.mock("next/cache")` does nothing

Vitest doesn't process packages by default. See [Tests that mock Next.js](../guide/testing#tests-that-mock-next-js).

### My file field doesn't decode

Use `Form.File`, not `Schema.File`, so a form post passes the `File` through.

### A client component fails to build after importing seam

Client components import `effect-seam/client`. The main entry is server code.

### `Nav.forbidden` does nothing

`Nav.forbidden` and `Nav.unauthorized` need `experimental: { authInterrupts: true }` in `next.config`.

### My handler doesn't compile, and the error starts with `seam:`

The last line of the error names the problem:

| Last line names | Means | Fix |
| --- | --- | --- |
| `seam: the app layer does not provide` | the handler needs a service your app layer lacks | add its layer to `Seam.make`. If a guard provides it, export the handler from the guarded app |
| `seam: cookie writes need an action or a route handler` | a page or layout calls `Seam.setCookie` | Next.js forbids cookie writes while rendering. Move the write to an action or a route |
| `seam: cache invalidation needs an action or a route handler` | a page calls `Seam.revalidatePath` or `revalidateTag` | move it to an action or a route |
| `seam: updateTag and refresh need an action` | a route or page calls `Seam.updateTag` or `Seam.refresh` | move it to an action |
| ``seam: list this error in `errors`, or hide it with Effect.orDie`` | an action can fail with an error it doesn't declare | add it to `errors`, or `Effect.orDie` it |

### My action returns an `Option` and the browser gets an error

React can't serialize class instances such as `Option` or `DateTime`. In dev, seam catches this first: the error starts with `seam: the action returned` and names the value and its path, such as `an Option at items[1]`. Return plain data, or declare an `output` schema to encode the value first.

### My form shows nothing when the action fails

A plain `<form action={action}>` drops the result. In dev, seam warns `seam: a plain <form action> dropped a Failure`. Read the result with `useActionForm` to show it. See [Forms](../guide/forms).

### My form is empty after an error

React clears a form once its action returns, also when it returns an error. `useActionForm` keeps the text. See [Forms](../guide/forms).

### The error says `the runtime for the key "app" has no` a service

Two `Seam.make` calls share that key, so they share one runtime. The types check each app's layer, so they can't see this. Give each app its own key. See [Several apps](../guide/runtime#several-apps-in-one-process).

### seam fails to load in a test run with the `react-server` condition

Under that condition seam imports `next/navigation` and the like without `.js`, as Next.js's server bundles need. Plain Node and Vitest can't resolve that form, because Next.js has no `exports` map. Run your tests without the condition. `SeamTest` doesn't need it.

### My in-memory data reset in dev

Each edit to a service installs a fresh runtime, and the first request in each module graph does too. Keep data you care about outside the process. See [Lifecycle](../guide/runtime#lifecycle).

## FAQ

### Do I have to convert my whole app?

No. Convert one file at a time. A seam page and a plain page can sit side by side. See [Moving an app to seam](../guide/moving).

### Does seam work with the Pages Router?

It targets the App Router. The Pages Router is untested.

### Does it work on the edge runtime?

It targets the Node.js runtime. The edge runtime is untested.

### What does it cost per request?

About 0.03 ms per request over a hand-wired `runtime.runPromise`, measured in a production build.

### Can I run two apps in one process?

Yes. Give each one a key: `Seam.make(AdminLive, { key: "admin" })`.

### Can I use my existing `HttpApi`?

Yes. Serve it from a catch-all route with [`App.api`](../guide/http-api).
