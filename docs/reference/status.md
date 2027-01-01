# Status and support

## Version

seam 0.8.0, released 2027-01-01.

## In 0.8.0

This release is about forms.

- **`useActionForm` wires a form to an action.** You name each field once. A failed submit keeps everything people typed, a password and a chosen file too, where React clears the form. Each message sits at its field, the focus goes to the first wrong one, and a misspelled field doesn't compile. It gives plain props, so it works with plain HTML, shadcn, Radix and Base UI. See [Forms](../guide/forms).
- **`Form.invalid({ email: "Already taken" })` blames a field from your own code,** from any service. A route answers its usual 400. See [Blame a field](../guide/forms#blame-a-field-from-your-own-code).
- **Plain HTML forms come back filled in without JavaScript,** and when someone submits before it has loaded. Files, undeclared fields, redacted fields and fields named like a secret stay out.

One fix comes with it:

- **A file input with no file chosen counts as empty again.** When React sent the form, the server got an empty file named `undefined`. `Form.Optional(Form.File)` passed it to your code, and a required `Form.File` accepted it.

**Check before you update:**

- What people type into a form without JavaScript now goes back to their own browser when it fails. Declare private fields as `Schema.RedactedFromValue(...)`.
- `useActionState` works as before. A failure of a form posted without JavaScript has a new `values` field.

## In 0.7.0

This release is about what you read when something goes wrong.

- **`next dev` shows your file, line and code for every failure.** A route, an action, `Seam.after` work, a worker and `App.api` printed paths inside `.next`, and a typed error in a page printed no path at all. Each `Effect.fn` on the way is named, and an error with no message shows its fields. See [In next dev](../guide/observability#in-next-dev).
- **Forms speak to people.** `Missing key` is now `Required`, and `Expected a value with a length of at least 8` is `Must be at least 8 characters`. Pass `messages` to `Seam.make` for your own words or another language. See [Words for every form](../guide/actions#words-for-every-form).
- **seam's own messages link a page** that explains each one. See [Messages from seam](./messages).
- **A broken app layer says so.** A route printed only the inner error. It now names the layer first, and what to do.

**Check before you update:** the new form messages reach the people who use your app, and the clients of a route with `body` or `searchParams`. A test that compares an old message needs the new one. A message you wrote yourself stays.

Three fixes come with it:

- **`App.ready()` names the variable your app is missing.** With a missing `Config` variable, `next start` and `next dev` said only `Cannot assign to read only property 'message'`. Now you see `SHOP_DATABASE_URL`, or whatever is missing.
- **`next dev` shows the real error when a schema fails in a page.** It showed `Cannot set property message of [object Object] which has only a getter`, and nothing else. The same went for your own error with a `get message()`, as [these docs](../guide/observability#give-a-wrapping-error-a-message) suggest. In production those pages were fine.
- **`App.api` says why its routes could not be built,** which it hid in the same way under `next dev`.

## In 0.6.1

- **The log says which route failed.** A line now reads `seam: route failed: POST /api/jobs/[id]`. Before, it was `seam: route failed` for all of them. What a route streams, its `Seam.after` work and `App.api` are named too. If you search your logs for that line, match its beginning.
- **Every log line in a route carries `http.route`,** the pattern, beside the method.
- **Advice on [failures nobody expects](../guide/moving#failures-nobody-expects)** for apps moving to seam.

## In 0.6.0

- **One error format for a whole API.** `errorResponse` on `Seam.make` turns every failed route into your own `Response`: a guard's 401, a typed error, bad input, a body over the cap and a crash. A route can have its own. Without it, every answer stays as it was. See [One error format](../guide/routes#one-error-format-for-the-whole-api).
- **An error report says which request failed.** `Seam.ErrorReporter` gets the `request` and its `route` pattern, for a route, what it streams, its `Seam.after` work and `App.api`.
- **`Seam.sse` with `keepAlive: false` sends no comment at all.** It still opened with one before. The browser then sees the connection open only with the first event.
- **`App.fn` takes a plain Effect,** as the docs already said.
- **A route or an `App.api` request cut off by a shutdown while the app still starts answers 503.** A route answered 500 and logged an error, and `App.api` threw.
- **Route spans have the exact pattern.** It was a guess from the path, wrong for `/[org]/settings` with an org named `settings`, and for optional catch-alls.
- **A new page, [Moving an app to seam](../guide/moving),** and warnings in the guides for what moving a real app ran into.

## In 0.5.2

These come from moving a large open source app to seam. Update if your routes write data.

- **A client that leaves no longer stops a write halfway.** seam interrupted any route when its client disconnected, so a `POST` with two writes could make the first and not the second. Now only a `GET` and a `HEAD` stop. Every other method runs to its end, as in Next.js. The new `onDisconnect` option changes that for one route. See [When the client leaves](../guide/routes#when-the-client-leaves). `App.api` still follows Effect's server, which interrupts.
- **`maxBodySize` without `body` throws when the route is defined.** It capped nothing before, and nothing said so. If your build now stops with "maxBodySize needs a body schema", that route had no limit. Add `body`, or check the size where your handler reads the body.
- **A route can be called without its arguments,** as many tests do. `GET()` threw a `TypeError`, and `GET(request)` didn't typecheck. A route that decodes `params` still needs both.
- **The samples pass a new app's linter.** They called a service through its `use` method, which React's lint rules take for a misplaced hook. They now use `Effect.flatMap(Jobs, ...)` or `yield* Jobs`.

## In 0.5.1

- **`Effect.withLogSpan` works on a static page** under Cache Components. It failed `next build`, because Effect reads its time the way it does for `DateTime.now`. seam now tells the two apart.
- **You can remove `Seam.prerenderClock`** from your layer, unless a static page uses a part of Effect that reads the time itself, such as `CircuitBreaker`. Without it, `DateTime.now` is the time of the request.

## In 0.5.0

seam now works in a new Next.js app as `create-next-app` sets one up, with Cache Components and Partial Prefetching on. Four things can change what your code does.

- **`DateTime.now` and `Clock.currentTimeMillis` wait for a request under Cache Components.** They used to fail the build, or freeze the time of the build when you merged `Seam.prerenderClock`. Outside `<Suspense>`, `next build` now names the page. See [The time](../guide/pages#the-time).
- **`App.api` refuses a handler that needs a service your app lacks,** or that calls `Seam.header`. Both compiled before, and answered 500.
- **`Seam.ErrorReporter` gets a new entry, `"background"`.** If you match on every entry, add it.
- **Effect's own `ErrorReporter` hears pages, actions and routes too.** If you wired your tracker to both, drop one.

These are fixes.

- **Logs, spans and `HttpClient` no longer fail `next build`** under Cache Components, or log errors on each visit in production. You rarely need `Seam.prerenderClock` now.
- **Effect's `HttpClient` reads Next.js's fetch cache.** It sent a header that changed on every request, so no cached answer was ever found.
- **A handler's fibers stop when the request ends.** In production, a fiber forked in a route could run on.
- **A worker that dies is logged and reported.** Its queue used to stop in silence. See [When a worker dies](../guide/runtime#when-a-worker-dies).
- **`Seam.headers` fits anything that takes a `Headers`,** such as an auth SDK's session call.
- **Getting started works as written.** It broke in a new app. A test now copies its files into one and uses the page.

## In 0.4.1

These come from an audit on 2026-12-29.

- **`App.dispose({ timeout })` stops `App.api` requests.** At the timeout a request still running is interrupted, cleans up, and answers 503. Before, it resumed on closed services and could answer 200. A routes layer still building then runs its finalizers too.
- **`Sse.listen` connects again after a 503.** The browser gives up when a server answers anything but 200, so a deploy could end live updates for good. `Sse.listen` now opens a new connection, and waits longer after each failed try, up to 30 seconds. It also keeps trying after a 401, so call the function it returned to stop.
- **Dev edits to `App.api` routes wait for every request.** A request that had just arrived could run on a routes layer the edit had closed.

## In 0.4.0

These come from an audit on 2026-12-24. The first three can change what your code sees.

- **Page and layout params are percent-decoded.** Next.js passes those two `a%20b`, and passes `generateMetadata` and routes `a b`. Now all of them get `a b`. Remove any `decodeURIComponent` you call on them.
- **`Seam.sse` waits for the subscription.** When it fails, the route answers that failure, such as a 401 or a 500, and the error is in the type. Before, the browser got an empty 200 and kept reconnecting.
- **`App.dispose` refuses a bare number** as its `timeout`, as `Seam.cacheControl` and `Seam.sse` do. The types always did.
- **Bound arguments no longer replace the form.** An action with a bound value and `useActionState` read the bound value as its input. It now reads the form, and warns in dev. A data call with more than one argument warns too, since seam reads only the first.
- **A stuck `Seam.ErrorReporter` can't hold a response.** seam waits 5 seconds at most, so `App.dispose({ timeout })` ends too.
- **A route interrupted from inside is reported.** Its 500 used to be silent. A route that `App.dispose`'s timeout cuts off answers 503.
- **`Seam.sse` keeps every `Set-Cookie` header** you pass it, not only the last.
- **`SeamTest` and `Seam.testLayer` treat cookies as Next.js does.** A `cookie` header fills the jar, and `cookies` show in the header.

## In 0.3.0

These come from an audit on 2026-12-21.

- **`App.dispose({ timeout })` stops everything.** At the timeout a `Seam.after` task is interrupted, and a streaming body ends with an error and its source is cancelled. Before, both kept running after the finalizers.
- **The layer builds outside the first request.** A background fiber in your layer no longer keeps that request's async context. Under Cache Components its `fetch` could hang forever when a regeneration built the layer.
- **`App.ready()`** builds the layer at boot, from `instrumentation.ts`.
- **`Seam.sse` keeps quiet streams open** with a comment every 15 seconds. Set `keepAlive` to change it or turn it off. `Sse.listen` takes `onError`.
- **A route answers 503 after `App.dispose()`**, and so does `App.api`. Before, the call failed and Next.js answered 500.
- **Deep input is bad input.** A body nested deep enough to overflow the stack under a recursive schema is a 400 with `InvalidInput`, not a reported 500. Actions return `InvalidInput` too.
- **A route's unsendable response is reported.** A handler that returns something other than a `Response`, or one whose body was already read, answers 500 and reaches `Seam.ErrorReporter`, with a message that names the problem.
- **`SeamTest.fn`** calls an `App.fn` export such as `generateMetadata`. `SeamTest.testLayer` is `Seam.testLayer` under the testing entry.
- **Bound action arguments.** In dev, an argument bound with `.bind` before the form logs a warning, since seam drops it. Send the value as a hidden field.

## In 0.2.2

These settle findings the 0.2.1 audit left open.

- **A tracer keeps a GET route static.** Under Cache Components, a traced GET route that reads nothing now prerenders, and `next start` regenerates it. Before, the span read the URL and `traceparent`, which Next.js counts as request data, so the route went dynamic and each regeneration failed. While Next.js prerenders, the span reads neither.
- **Dev streams end after an edit.** A body still open 30 seconds after an edit ends with an error, so it can't keep the old runtime and its services alive. An event stream still closes at once.
- **A clearer error for a reused `Response`.** A route that returns the same `Response` object on every call, such as `App.route(Effect.succeed(new Response(...)))`, fails with a message that says to build it with `Effect.sync`.
- **Cache Components is tested.** A second app builds with `cacheComponents: true` and serves it with `next start`. See [How it is tested](#how-it-is-tested).
- **The `react-server` condition.** The FAQ explains why seam can't load under it outside Next.js. See [Gotchas](./faq).

## In 0.2.1

These come from an audit on 2026-12-13.

- **`App.dispose({ timeout })`** stops waiting once the timeout passes. Work still open is interrupted, then the finalizers run. In dev it also waits for runtimes earlier edits left draining.
- **`App.api` caps bodies at 1 MiB**, like `App.route`. Raise it with `HttpIncomingMessage.MaxBodySize` in your routes or app layer. It reports only 500s, logs them at Error, and reuses the app layers your routes layer provides again instead of building a copy.
- **A route redirect answers a form post with 303**, as Next.js does, so the browser doesn't post the form again. A redirect URL with characters a header can't hold is percent-encoded.
- **Only real errors count as Next.js control flow.** A plain object with a Next.js `digest`, such as JSON from an upstream service, is no longer treated as a redirect. The bailout `dynamic = "error"` throws now reaches Next.js, so the build fails as it should.
- **Hostile input stays cheap.** A body that ends early is a 400, not a reported 500. A form field name nested more than 32 levels deep is refused before decoding. A query with many keys is read in one pass.
- **Response bodies.** A HEAD request to a `Seam.sse` route no longer leaves its subscription open. A client that leaves ends the stream before the runtime's finalizers run. A stream's own cleanup holds the runtime open for at most one second.
- **Spans.** A redirect or a 404 ends its span without an error.
- **`SeamTest`.** `SeamTest.route` passes its `headers` to the handler's request. `Seam.after` work keeps Next's limits: no cookie writes or `refresh`, and no request reads after a page.
- **Types.** Options take an explicit `undefined`. `Seam.RouteOptions`, `Seam.ApiProvided` and `Seam.DisposeOptions` are exported. `App.fn` with a `params` schema works as `generateStaticParams`.

## In 0.2

- **Routes decode their input.** `App.route` takes `searchParams` and `body` schemas. See [Route handlers](../guide/routes).
- **Pages read only what they declare.** Params are awaited only when you give a schema, and layouts pass parallel-route slots. See [Pages and layouts](../guide/pages).
- **`App.component`** runs an async server component as an Effect. **`App.fn`** decodes params for `generateMetadata`.
- **Form helpers.** `Form.Checkbox` and `Form.Optional`, and a single value decodes into an array field. See [Server actions](../guide/actions).
- **Cache helpers.** `Seam.revalidatePath`, `revalidateTag`, `updateTag` and `refresh`, each allowed only where Next.js allows it.
- **Tracing and error reports.** A span and log annotations per entry point, `traceparent` support, and `Seam.ErrorReporter`. See [Tracing and error reports](../guide/observability).
- **Testing.** `effect-seam/testing` runs pages, actions and routes without a Next.js server. See [Testing](../guide/testing).
- **`Seam.after`** runs an Effect after the response. See [The app runtime](../guide/runtime#work-after-the-response).
- **`Seam.sse`** streams server-sent events, and the client `Sse.listen` decodes them. See [Streaming](../guide/routes#streaming-and-server-sent-events).
- **`Seam.cached`** shares one lookup across a page, its layout and its metadata. **`Seam.connection`** and **`Seam.prerenderClock`** work with Cache Components.
- **Named type errors.** A missing service, a cookie write in a page, or an unlisted action error fails to compile with a message starting `seam:`. See [Gotchas and FAQ](./faq).
- **Dev checks.** An action that returns an `Option` or another class instance fails with a clear message. A plain form that drops a Failure logs a warning. A service missing at run time names the app key.
- **Typed form errors.** `ActionResult.fieldErrors` keys are typed from the input schema.
- **Guards.** `App.with` runs a guard before every entry of a derived app. It provides a service, such as the signed-in user, or navigates away. See [Guards and sign-in](../guide/guards).
- **`Seam.cacheControl`** builds a `Cache-Control` header from typed parts. See [Route handlers](../guide/routes#caching-headers).
- **`App.dispose()`** waits for open work and runs the layer's finalizers, for a graceful shutdown. See [The app runtime](../guide/runtime#graceful-shutdown).

### Changed before the first release

These changed during development, before 0.2.0 reached npm.

- An action error you don't list in `errors` no longer compiles. List it, or hide it with `Effect.orDie`.
- `ActionResult.Of` is gone. Use `ActionResult.ResultOf` for a data call's result, and `ActionResult.StateOf` for `useActionState`.
- The `App` type takes one parameter: `App<R>`. The second one checked nothing.
- A route body with no content type answers 415, and a form posted from another site answers 403.
- An action's declared error that shares its cause with a defect now throws, and the defect reaches `Seam.ErrorReporter`. It used to come back as a Failure. A declared error that fails to encode now reaches the reporter too.

## Tested with

- Next.js 16.5.3, App Router, Node.js runtime
- React 19.3.1
- Effect 4.2.3
- TypeScript 7.0.2
- Turbopack and webpack, in `next dev` and in `next build` plus `next start`

## How it is tested

- **1177 unit tests** cover each failure mapping, the runtime lifecycle, request reads and writes, and these docs' own samples.
- **Type tests** run `tsc` on code that must fail to compile, and check the `seam:` message it gives.
- **341 end-to-end checks** drive a real app through `next dev` with Turbopack and with webpack, and through `next build` plus `next start`. They cover every entry point, dev reloads, draining, streaming, `Seam.after`, `Seam.cached`, the job queue, guards, a cold-start burst and a `SIGTERM` shutdown. A second app builds with Cache Components on. It checks which pages and routes prerender, with a tracer and without, and that `Seam.connection`, `Seam.prerenderClock` and `Seam.cached` work there. A third is set up as `create-next-app` does it, and runs in production and in dev. Another check copies the files from [Getting started](../guide/getting-started) into a new app, opens the page and posts the form. The last one fills in forms in Chrome, with native, Radix and Base UI fields, with JavaScript and without.
- **11 pack checks** install the packed tarball into a clean app outside the repo, then build it, serve it and measure the overhead. seam adds 0.01 to 0.03 ms per request over a hand-wired `runtime.runPromise`.

GitHub Actions runs all of it on each push to `main` and each pull request. The unit and type tests run on Node.js 22, 24 and 26.

Every code sample on this site compiles against the real API. The test samples run.

## Not covered yet

These are untested:

- the Pages Router
- the edge runtime
- Next.js 16.5.4 and later, and hosts such as Vercel
- `useActionForm` with React Aria, Mantine or MUI
- Sentry's and OpenTelemetry's own packages. The tests use stand-ins with the same shape

`App.api` rests on Effect's HTTP modules, which Effect marks unstable. A later 4.x release may change them, so check `App.api` when you update Effect.

These are planned for later:

- a wrapper for `"use cache"`
- `proxy.ts`, the former middleware
- a bridge from server data to client atoms

## License

MIT.
