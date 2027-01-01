# Spec: seam, Effect v4 for the Next.js App Router — V1

Status: approved 2026-12-09.

## Objective

seam lets you write Next.js App Router code as Effect v4 programs. Pages,
layouts, server actions and route handlers become Effects that run on one
typed runtime built from your app layer.

Who it is for: people building Next.js 16 apps with Effect 4. That includes my
own next-effect and any future Effect app on Next.

Why now: Effect 4 is stable (4.2.1, 2026-12-06), and nothing published covers
every App Router surface with one managed runtime. Checked on 2026-12-09:

- `@mcrovero/effect-nextjs` 0.32.1 requires `effect >=3.20.0 <4`.
- Its `effect-v4` branch is one commit from 2026-09-05. It has no PR, and its
  `0.33.0-rc.0` was never published to npm.
- `@prb/effect-next` 2.1.0 supports Effect 4. It wraps handlers and actions,
  builds one runtime per `Next.make` call, and never disposes it on a dev reload.
- `@rpc-effect/next` 0.1.0, first published 2026-12-08, is tRPC-style RPC over
  `effect/rpc` with TanStack Query.
- The Effect team has no Next.js package, shipped or planned. The first search
  missed the two above.
- Effect core v4 ships HTTP, RPC, SQL, Schema, atoms and a web handler, but
  nothing for pages, server actions or Next navigation.

What hand wiring costs today, as seen in my next-effect:

- The runtime is pinned on `globalThis` as `ManagedRuntime<any, any>`, so types are lost.
- Request input is cast, not decoded (`body.type as Type`).
- Every failure becomes an opaque 500.
- Edits to services never take effect in dev until a restart. The spike proved this.

User stories:

1. I build one runtime from my app layer. Every page, layout, action and route
   handler uses it, fully typed.
2. I edit a service in `next dev`. The next request runs the new code. Old
   runtimes and their background fibers stop.
3. I write a page as an Effect. Params and search params arrive decoded. A bad
   param gives a 404. In dev, the schema issue is logged first.
4. I write a server action as an Effect and use it three ways: call it with
   data, pass it to `<form action>`, or pass it to `useActionState`. Input is
   decoded. Declared errors and invalid input reach the client as typed values,
   even in a production build.
5. I redirect, 404, 403 or 401 from inside an Effect, and my error handlers
   cannot swallow it by accident.
6. I read headers and cookies as Effects. Reading them is what makes a page
   dynamic, not using seam. I set cookies from actions and route handlers only.
7. I serve a core `HttpApi` from a catch-all route in one line, on the same
   services as the rest of the app.
8. I unit test my handlers without Next, using a test layer for request data.

## Spike Evidence

All of this was measured on 2026-12-09 with Next 16.5.1, React 19.3.1,
Effect 4.2.1, TypeScript 7.0.2 and Node 26.7.0. The spike lives in
`~/Documents/codes/spikes/seam-hmr`. Rerun it with
`node harness/run.mjs <pin|fresh|replace|latest> <dev|drain|prod> [turbopack|webpack]`.
Also run `harness/nav-check.mjs`, `harness/boom-check.mjs` and `harness/als-check.mjs`.

How Next loads a shared module such as `lib/runtime.ts`:

- Turbopack loads it twice, in dev and in production: one copy for route
  handlers and one for pages plus server actions. Both server action call
  styles (form post and fetch) use the page copy.
- Webpack dev loads two copies at first, then one shared copy per edit.
- All copies run in one process and share `globalThis`.
- There is no server-side hot reload API. `import.meta.hot` is undefined.
  `module.hot` is undefined under webpack, and `module` does not exist under Turbopack.
- `next build` evaluates the module while collecting page data. A lazy
  `ManagedRuntime` did not build the layer there.

Runtime strategies, three edits each (v1, v2, v3):

| Strategy | New code after edit | Runtimes alive at end | Requests on a dead runtime |
|---|---|---|---|
| pin (`g.rt ??= make()`, next-effect today) | No, stayed v1 | 1 | 0 |
| fresh (new runtime per module load) | Yes | 6, all leaking | 0 |
| replace (dispose previous on load) | Yes | 1 | 3 of 3 rounds failed with `ManagedRuntime disposed` |
| latest (global slot, resolved per call, drain then dispose) | Yes | 1 | 0 |

More results for `latest`:

- Drain: a 4 s request that started on v1 finished on v1 during the v2 edit.
  The v1 runtime was disposed only after it finished.
- Webpack dev: correct, one runtime alive at the end.
- Production: correct, but it built the layer twice on the first requests.
  `pin` built it once. Production should therefore pin.

Navigation errors inside Effect 4 (`runPromise` with a Next-style error that
carries `digest`):

- A throw in `Effect.sync` or `Effect.promise` rejects with the same object.
  Next would handle it.
- `Effect.catch` does not catch it, because it is a defect.
- `catchDefect` and `catchCause` swallow it. Navigation is lost.
- `tryPromise` wraps it in a new object without `digest`. Next would see a 500.

Server actions in a production build:

- A thrown error reaches the client as `E{"digest":"…"}` only. The message
  appears only in the server log.
- `export const x = makeAction(...)` in a `"use server"` file builds, appears in
  the server reference manifest, and returns its value to the client (status 200).

AsyncLocalStorage, which `next/headers` relies on:

- 50 concurrent fake requests each read their own store inside a fiber after
  `yieldNow` and `sleep`, with zero wrong reads.
- A fiber woken by another request's `Deferred.succeed` still read its own
  store. A snapshot taken at entry was also correct in every case.

## Design Decisions

**D1. Runtime lifecycle.** In development the latest module load wins. One
global slot per app key holds the current runtime. Every call reads the slot
when it starts, so a module copy never holds a stale or disposed runtime. A
replaced runtime is disposed once its in-flight calls reach zero. In production
the first load wins and nothing is replaced. Both modes build the layer lazily,
on the first call.

Cost: under Turbopack dev, an edit can build the layer twice when both module
copies get requests. In-memory service state resets on every edit, and once
after start when the second module copy first loads. That is the price of
running new code.

Added after the T12 review: a failed layer build is retried on the next call
in both modes, and the failed runtime is disposed. In dev, a route's response
body holds its slot until the body ends, so a reload never disposes the
runtime under a live stream. A finalizer that fails during disposal is logged,
not left as an unhandled rejection. Since the 2026-12-09 review, a
`text/event-stream` body is the exception: it never ends, so it would hold
the old runtime and its services forever. A reload closes it once its
cleanup runs, and `EventSource` reconnects to the new runtime. Since 0.2.2,
any other body still open 30 seconds after a reload ends with an error, not a
close, so the client cannot take a cut-short body as complete. Until then a
body that never ended kept the old runtime and its services alive.

**D2. Navigation is a typed failure.** `Nav.redirect`, `Nav.permanentRedirect`,
`Nav.notFound`, `Nav.forbidden` and `Nav.unauthorized` fail with a `Navigation`
error that shows up in the error type. seam runs the Effect to an `Exit`, then
calls Next's own function outside the fiber. `catchTag` for other errors cannot
catch it, and `catchDefect` or `catchCause` never see it as a defect. A blanket
`Effect.catch` can still catch it, but the error type shows that. As a safety
net, seam scans the failure cause for any error with a Next navigation `digest`,
including inside a wrapper's `cause` chain, and rethrows the original object.

**D3. Server actions return a result union.** An action resolves to
`{ _tag: "Success", value }` or `{ _tag: "Failure", error }`. The error is one
of the declared errors, encoded with its Schema, or the built-in
`InvalidInput`. Everything else is rethrown, so Next keeps hiding it behind a
digest in production. One export accepts three call shapes: plain input,
`FormData`, and `(previousState, FormData)` for `useActionState`.

**D4. Request context is lazy.** `Seam.headers`, `Seam.header(name)`,
`Seam.cookies` and `Seam.cookie(name)` read through an
`AsyncLocalStorage.snapshot()` taken when the call starts. Nothing touches
`next/headers` until a handler reads it, so pages stay static unless they need
request data. `Seam.setCookie` and `Seam.deleteCookie` need a `CookieWriter`
service. Only actions and route handlers provide it, so writing a cookie from a
page fails to typecheck.

**D5. API routes reuse core.** `App.api(apiLayer)` mounts a core `HttpApi`
through `HttpRouter.toWebHandler`. The API layer is provided with the current
runtime's built context, so app services are never built twice. That context is
merged in, so the app's tracer and logger also see the server's request span and
access log. The handler is rebuilt when the runtime is replaced and disposed
with it. In dev, a newer `App.api` mount that serves a route an older mount
served has replaced it, so the older handler is disposed once its requests
finish. A route is the request path with its param values swapped for their
names. seam builds no router of its own. The handler builds with a fork of the
runtime's MemoMap, so an app layer the routes layer provides again is the one
the runtime built. Bodies stop at 1 MiB, as in `App.route`, unless the routes or
app layer provides `HttpIncomingMessage.MaxBodySize`. Only a 500 is reported.

**D6. No class identity across module copies.** Route handler code can run on a
runtime built by the page copy. Service lookup by string key worked across copies
in the spike. seam never uses `instanceof` across that boundary. It matches errors
by `_tag` only.

**D7. Failure mapping.**

| Where | Navigation | Declared error | Other typed failure or defect |
|---|---|---|---|
| page, layout, `App.run`, `App.fn` | Next navigates | n/a | original error thrown to `error.tsx` |
| action | Next navigates | returned as `Failure` | rethrown, digest only in production |
| route | seam answers 307, 308, 404, 403 or 401 itself, 303 for a form post | n/a | plain 500, cause logged |

**D8. Package shape.** `effect-seam` is the server entry. `effect-seam/client`
holds client-safe `ActionResult`, `Form` and `Sse` and never imports
`next/headers`. `effect-seam/testing`, added in V1.1, holds `SeamTest` for unit
tests (D15). ESM only.
Effect, Next and React are peers. There are no runtime dependencies.

**D9. Next imports go through a conditional `#next` map.** Added during T10.
`package.json` maps `#next/navigation`, `#next/headers` and, since V1.1,
`#next/cache` and `#next/server`. Next's server bundles match `react-server` and get the bare
specifier, which Next aliases per layer. Node and vitest get the `.js` file,
which plain ESM resolves. Without this, a user's vitest test that imports seam
fails to load. Verified with Turbopack dev and prod, webpack prod, Node and
vitest.

**D10. Route exports take a required context.** Added during T9. Next's
generated route types check the second argument against
`{ params: Promise<Segments> }`, so it cannot be optional or admit `undefined`.
The `App.api` handlers take it too, since A6 of the 2026-12-09 audit. Since
0.5.2 an export has a second call shape, with the arguments left out, because an
app's tests call `GET()`. The two-argument one stays last, where Next reads it. A
route that decodes `params` has only that one.

**D11. Pages and layouts read only what they declare.** Added in V1.1. Awaiting
`params` or `searchParams` makes a segment dynamic under Cache Components. So a
page or layout awaits each one only when its options declare a schema for it.
An undeclared one reaches the handler as `undefined`. Routes always await
params, since a route handler is dynamic anyway. `App.fn(options, handler)`
decodes the same way from its first argument, for `generateMetadata` and image
routes.

**D12. Layout slots are declared.** Added in V1.1. Next passes each
parallel-route slot as a layout prop. `App.layout({ slots: [...] })` lists the
names, which types each one as a `ReactNode` prop. Undeclared slots are not
passed, so the handler's props match its type.

**D13. Routes decode their query and body.** Added in V1.1. `App.route` takes
`searchParams`, `body` and `maxBodySize`. The body is read with a byte cap: a
declared length over it answers 413 before any read, and a stream is cancelled
once it passes it. Since 0.5.2 a cap without a `body` schema throws when the
route is defined, since the handler reads the body then and nothing would check
it. JSON and form bodies decode like action input. A mismatch
answers 400 with the action's `InvalidInput` shape, other content types 415. A
bad query is a 400 here, not a 404 as on pages, since an API caller sent it.
Since the 2026-12-09 review, a browser's simple requests are guarded, because
another site can send them without a CORS preflight. A body with no content
type answers 415, and a form whose `Origin` host is not this server's answers
403 before it is read. The check matches Next's for actions: the forwarded
host, the Host header or the URL host. No `Origin` passes, and `"null"` fails.
Since the 2026-12-13 audit, a body stream that errors mid-read answers 400, not
a reported 500, and a form field name nested more than 32 levels deep is a 400
before any decode, for actions too. Since the 2026-12-21 audit, input nested
deep enough to overflow the stack under a recursive schema is `InvalidInput`
too, not a reported 500. The check runs only after an overflow, and only for
input nested more than 64 levels deep.

**D14. Each entry point is observed.** Added in V1.1. Each entry point's
program runs with a `seam.entry` log annotation and, when a tracer backend is
installed, in a span. Routes name it by method and route pattern, and routes
and actions continue a valid W3C `traceparent`. Since 0.2.2 a route reads
its path from `nextUrl` and skips `traceparent` while Next prerenders, at
`next build` or when `next start` regenerates a static route. Next counts
`request.url` and `request.headers` as request data, so those reads made a
traced GET route dynamic, and failed every regeneration of a static one.
Next has no public signal for a prerender, so seam reads Next's work-unit
store, which Next keeps on `globalThis`. If a release moves it, seam reads
`traceparent` as before outside `next build`. With Effect's built-in tracer
seam opens no span, since nothing could read it, which keeps the per-call cost
under a microsecond for pages. A failure that is not navigation, Next.js
control flow, interruption, a declared action error or bad input goes to
`Seam.ErrorReporter`. A cause is quiet only when every part of it is one of
these, so a defect beside a redirect is still reported. An action turns a
declared error or bad input into its `Failure` value inside its span, so the
span ends without an error. A declared error that fails to encode, or one
beside a defect, stays a failure and is reported. Since the 2026-12-24 audit
an interruption in a route is quiet only when the client left or the slot is
being disposed, since the 500 it answers was silent. A call waits at most 5
seconds for the reporter. `App.api` reports as
entry `"api"` through a server middleware: HttpApi turns declared errors into
responses, so only defects and undeclared failures reach it. The server's own
logger already logs them, so seam only reports. Routes also log it through the app logger, replacing
`console.error`, since Next never sees a route's 500.

**D15. Entry points are testable without Next.** Added in V1.1. `SeamTest`
runs an export inside a fake request: an AsyncLocalStorage store keyed on
`Symbol.for`, so module copies share it. Inside it the live request services
read and write the store instead of `next/headers`, and `navigate` throws a
marker that `SeamTest` returns as a `Navigated` value. One internal module,
`internal/host.ts`, makes every call to Next and picks the Next or test
adapter per call. Outside a test, nothing changes but one store lookup per
request read.

**D16. Cache invalidation is typed by scope.** Added in V1.1. Next allows
`revalidatePath` and `revalidateTag` in actions and route handlers, and
`updateTag` and `refresh` in actions only. Two services carry those scopes:
`CacheWriter` for actions and routes, `ActionResponse` for actions. Pages get
neither, so a call during render is a compile error, not a runtime throw. Each
call runs in the request's AsyncLocalStorage snapshot, through `#next/cache`
(see D9). `revalidateTag` defaults its profile to `"max"`, as Next recommends.

**D17. Work after the response goes through Next's `after`.** Added in V1.1.
`Seam.after(effect)` captures the caller's context and hands Next a callback
that runs the Effect, through `#next/server` (see D9). The scheduler lives on
`RequestContext`, which every entry point provides, so it type-checks anywhere
a request exists. A separate service cost about 0.3 µs on every request, used
or not. All request services go in through one `Effect.updateContext` per
call for the same reason. The task runs in its own span and reports failures as entry
`"after"`. It never rejects, because Next would log an unhandled error. In
dev the task holds the runtime slot from scheduling until it settles, so a
reload never disposes services under it. `SeamTest` runs the tasks before it
returns. `Seam.testLayer` runs each at once.

**D18. Server-sent events share one schema.** Added in V1.1. `Seam.sse` frames
each value as one `data:` line holding `fromJsonString(toCodecJson(schema))`,
and `Sse.decoder` in `effect-seam/client` decodes with the same codec, so
dates and other non-JSON types survive. It takes a Stream, or a scoped
Effect that subscribes and returns one. With the Effect, the opening comment
goes out after the subscription, because Node sends headers with the first
chunk: a client that has the headers misses nothing. Since the 2026-12-24
audit `Seam.sse` waits for the subscription, and fails with its error, so
`Nav.unauthorized` answers 401. It had been an empty 200 the browser kept
reconnecting to. The Effect still runs on the stream's own fiber, so what it
forks lives as long as the stream. A plain Stream cannot
promise that, since `Stream.toPull` subscribes lazily. A failure after the
headers can only end the stream, so it is logged and reported as `"route"`,
and the browser reconnects. seam adds no HttpApi client: Effect's
`HttpApiClient` already resolves relative URLs against the page, so the docs
split the definition into a client-safe file instead.

**D19. Rendering helpers sit on React and Next primitives.** Added in V1.1.
`Seam.cached` memoizes through React's `cache`, which keys on the React
request, so it shares a result across a layout, page, `generateMetadata` and
components in one render, and does nothing elsewhere. Each slot holds a
`Deferred`, so concurrent callers share one run, failures included. An
interrupted first run clears its slot, and a waiter reruns. The slot lookup
runs in the call's AsyncLocalStorage snapshot (D4), found through a symbol property on
the live `RequestContext`, so it adds no requirement. A WeakMap cost 0.4 µs
per request. `Seam.connection` wraps
Next's `connection()` on `RequestContext`. `Seam.prerenderClock` is opt-in:
Effect stamps spans and logs with `Date.now()`, which fails a Cache Components
prerender, and the clock reads `performance.timeOrigin + performance.now()`
instead. It also hides user time reads from Next's check, so it is not on by
default. A throwaway `cacheComponents: true` build showed the page fails
without the clock. Since 0.2.2, `e2e/cache-components` builds with Cache
Components on and checks criterion 27: the page builds static with the
clock, and a `Seam.connection` component builds as a partial prerender.

**D20. Mistakes in handlers fail to compile with a named message.** Added in
V1.1. Each entry point leaves `R2` and `E` unconstrained and intersects the
Effect the handler returns with message types: `Needs` names a service the
app layer lacks, a cookie or cache write outside an action or route, or
`updateTag` outside an action, and `Listed` names an action error that is
neither declared nor navigation. A plain constraint gave eight lines ending in
`RequestContext`. The checks sit on the returned Effect, not the handler,
because a check on the handler makes TypeScript fix `R2` to `unknown` before a
handler that destructures its props is typed. Errors are four lines, with the
message last. `test/type-errors.test.ts` runs `tsc` on cases that must fail,
since TypeScript 7 has no JS API. An undeclared action error used to reach
the browser as a bare digest. Now it must be declared or turned into a defect
with `Effect.orDie`, which is the one breaking change in V1.1.

**D21. Dev mode names the mistakes types cannot see.** Added in V1.1. Outside
production, an action with no `output` schema walks its result before React
sees it. A class instance such as `Option`, `DateTime` or a `Schema.Class`
fails the call with a message that names the value, its path and the `output`
option. React's own error names neither. Plain objects, arrays, `Date`, `Map`,
`Set` and the other values React can send pass. The walk stops at depth 8 or
2000 values. A plain `<form action>` post, which is one `FormData` argument,
drops its result, so a Failure there logs a `console.warn` that points to
`useActionState`. Since the 2026-12-09 review, defining an action whose
declared error has a field that can hold any value, such as `Schema.Defect()`,
`Unknown` or `Any` at any depth, logs a `console.warn`: every declared field
reaches the browser, so a raw error message would too. Production skips all
three. In every mode, Effect's `Service not
found` defect is rewritten in place to name the app key. The types check each
App's layer, so at run time the likely cause is two `Seam.make` calls sharing
a key. The rewrite runs only on failure, so it costs nothing per request.

**D22. Action types name their fields and their state.** Added in V1.1.
`InvalidInput<Field>` carries the encoded input's top-level keys as a
type-only symbol property, so `fieldErrors` keys are `Field`, nested paths
under one, or `""`, and a misspelled field fails to compile. A loose `unknown`
error keeps string keys. `ActionResult.Of` inferred from the last overload,
the `useActionState` one, so its name hid that it included `Idle`. It splits
into `ResultOf`, for a data call, and `StateOf`, for `useActionState`. Both
read the last overload by its shape, so the client entry imports no server
types. Removing `Of` is breaking, which is fine before the first publish.

**D23. Guards run before every entry of a derived app.** Added in V1.3, after
reading `@prb/effect-next`, `@mcrovero/effect-nextjs` and `rpc-effect`, which
all have handler middleware. Next's auth guide warns that a layout check does
not protect its pages, so the check has to run in each page, action and route.
`App.with(Service, make)` returns a derived app. Every entry of that app runs
`make` first, then provides its value as `Service` to the handler.
`App.with(check)` runs `check` first and provides nothing. Derived apps chain:
`App.with(CurrentUser, signedIn).with(adminOnly)` runs `signedIn` first, so
`adminOnly` can use `CurrentUser`.

- A guard fails only with a `Nav` navigation, such as `Nav.redirect("/login")`
  for a page or `Nav.unauthorized` for a route. Any other error is a named
  compile error, like D20's. So a guard never turns into an action `Failure`
  value or a typed route error, and the handler's own `catchTag` never sees it.
- A guard needs only the parent app's services and `RequestContext`, so one
  guard fits pages, layouts, components, actions, routes, `fn` and `run`.
- The guard runs inside the entry's span and request services, and before
  anything reads input: params, query, the route body, the action input. An
  anonymous caller gets the navigation, never `InvalidInput` or a 413.
- A guard defect fails closed: the handler never runs, and the entry fails as
  it would for a handler defect.
- Each call runs its guards afresh. Nothing is shared across requests. A page,
  its layout and its components each run the guard, so a costly lookup goes
  through `Seam.cached`.
- A derived app has no `api`. An `HttpApi` has its own middleware, which runs
  per request inside the router. It has no `dispose` either, because the
  runtime is the base app's.
- The types let a guard fail only with a navigation. A failure that gets past
  them, through a wrongly typed service, becomes a defect. It never reaches an
  action's declared errors as a value.

Threat model. The asset is whatever the guard protects. The abuse cases, each
a test: a handler that runs after its guard failed; a guard defect that lets
the handler run; input decoded, or a body read, before the guard; a handler's
blanket catch that swallows the guard's redirect; one request's user seen by
another. A page exported from the base `App` instead of the guarded one is
unguarded. Types cannot catch that, so the docs put each section's pages on
its guarded app.

**D24. `App.dispose` runs the layer's finalizers.** Added in V1.3. `next
start` closes the server on `SIGTERM` and exits without disposing anything, so
a layer's finalizers never ran in production. `prb/effect-next` disposes on
signals itself. seam cannot, because Next's own handler calls `process.exit`
when its cleanup ends, and the two would race. Next lets an app take over
signals with `NEXT_MANUAL_SIG_HANDLE`, so seam gives that handler something to
call. `App.dispose()` stops new calls, ends held event streams, waits for
in-flight calls, held bodies and `after` tasks, then disposes the runtime. It
resolves once the finalizers ran. Calls after it fail with a message naming
the key. Since the 2026-12-21 audit a route and an `App.api` mount answer 503
instead, which a load balancer reads as "try another instance". The rejection
had become Next's 500. Calling it twice returns the same wait. A dev reload replaces a
disposed slot like any other. Response bodies are held in production too, for
this, at about 0.01 ms per request. An event stream that a call returns after
dispose started ends at once. Since 0.2.1 it takes `{ timeout }`, an Effect
duration: work still open when it passes is interrupted and the finalizers run.
That covers what is not a fiber of the runtime too: a body still open ends
with an error and its source is cancelled, and `Seam.after` work is
interrupted through a signal the slot aborts. A route cut off this way
answers 503. Since the 2026-12-29 audit an `App.api` request is interrupted
too, before its routes layer closes, and answers 503. It had resumed on closed
services. A routes layer still building then is closed as well.
Without one, a call that never ends keeps it waiting. In dev it also waits for
runtimes that earlier reloads left draining. A body the client cancels holds
the slot while its source's cleanup runs, for at most one second, so a source
whose cancel never settles cannot block disposal.

**D25. `Seam.cacheControl` builds the header from typed parts.** Added in
V1.3, after `@prb/effect-next`'s builders. Visibility is required, so a
private response is never cached as public by omission. `sMaxAge` exists only
on public responses. Ages are Effect durations, such as `"1 minute"`, never
bare numbers, since Effect reads a number as milliseconds and HTTP as seconds.
A negative or infinite age throws when called. The result is a plain string
for a `Response` header, with no parsing and no strings from the caller in it.

**D26. The layer builds outside the first request, and `App.ready` builds it
at boot.** Added after the 2026-12-21 audit. The first call starts the layer
build, and a fiber the layer forks keeps the async context it was built in.
Built in the call's context, that fiber read the first request's stores for
good. Next.js treats a `fetch` from it as that request's. Under Cache
Components the first call can be a regeneration, and there an uncached `fetch`
never settles: a poller in the layer hung forever. So `Seam.make` captures its
own async context, and the build runs in that one. Module evaluation happens
before Next.js opens a request's stores, which criterion 28 checks. This
replaces the deferred `App.warmup()`. `App.ready()` builds the layer on
demand and rejects with the layer's error, for `register` in
`instrumentation.ts`: the server fails at boot when a service cannot start,
and the first request does not wait for the build. A guarded app has no
`ready`, as it has no `dispose`.

**D27. `Seam.sse` sends a keep-alive comment.** Added after the 2026-12-21
audit. A proxy drops a connection that stays silent past its idle timeout,
often 60 seconds, and `EventSource` misses what was published before it
reconnects. `Seam.sse` sends `: keep-alive` every 15 seconds by default.
`keepAlive` takes an Effect duration, never a bare number, or `false` for
none. The beats end with the data stream. `Sse.listen` takes `onError`.
`EventSource` reconnects after a drop, but gives up on any answer other than
200. `App.dispose` ends each stream, so a browser that came back to the same
instance got a 503 and stayed closed, and a deploy silently ended live updates.
Since the 2026-12-29 audit `Sse.listen` opens a new source then. The wait
starts at 1 second, doubles with each failed try up to 30, and is half random,
so clients do not return at once. The browser hides the status, so it retries
a 401 too. The function `listen` returns stops it.

**D28. A page and a layout get decoded params.** Added after the 2026-12-24
audit. Next.js passes a page and a layout each param percent-encoded, and
passes `generateMetadata`, image routes and route handlers the same param
decoded. One schema then read two values for one URL, so a page could miss a
row its metadata found, and `Seam.cached` saw two keys. seam decodes each
segment once, for a page and a layout only, before the schema. A malformed
escape stays as it came. `App.fn` and routes pass theirs through, since a
second decode would corrupt `100%25`. `SeamTest` takes plain values and
encodes them for a page and a layout.

**D29. Effect's own clock and trace reads stay out of Next's sight.** Added in
0.5.0. `create-next-app` turns Cache Components on, and there Next fails a
prerender that reads `Date.now()` or `Math.random()`. Effect reads the first for
each span and log line and the second for each trace id, so a new app failed to
build, or logged errors in production once a prefetch prerendered a page. seam
puts a clock under every app layer, and wraps the tracer the layer provides. For
these reads it leaves Next's work-unit store for a moment, as Next does for its
own spans, and only while Next is watching: in a prerender, or a request that
renders in stages. So the time is the real one, and a plain request pays one
store lookup. `DateTime.now` and the `Clock` effects read the time for the
program, so they wait on Next's `io()` first. A clock in the app layer wins, and
the program's own `Date.now()` stays flagged. A service may keep the context it
was built in, so each layer builds on a wrapped tracer, through the memo map.
Not covered: a tracer a service installs itself, or one under `Layer.fresh`; and
a method run as a root fiber on a captured context that holds no tracer.

`Effect.withLogSpan` reads the clock through the same effect as `DateTime.now`.
Since 0.5.1 seam tells them apart by who gets the answer. For a log span it is
always one function inside Effect, which the fiber holds when the clock is read.
`Seam.make` runs a log span on a clock of its own to learn that function's
source text, once per module copy, as bundlers minify each copy apart. The
fiber's field is private to Effect, so this fails safe: seam learns the other
readers of the time too, and when it can't read the field, or a log span looks
like any of those, it waits as for the program. A static page then fails to
build, and does not keep the time of the build. One page can: a static one that
shows where its own log span began, by reading `References.CurrentLogSpans`.
Parts of Effect that read the time as a program does, such as `CircuitBreaker`,
still wait. `Seam.prerenderClock` from D19 stays for a static page that uses one.

**D30. `HttpClient` reads Next's fetch cache.** Added in 0.5.0. Effect's client
sends its span as `b3` and as `traceparent`. Next keys its fetch cache on the
headers and leaves out only the W3C ones, so with `b3` no cached answer was ever
found. seam provides a `Fetch` that drops `b3`. One in the app layer wins.

**D31. A handler's child fibers end with it, in every module copy.** Added in
0.5.0. Effect turns on child interruption at the first `forkChild`, once per
copy of itself, and Next loads a copy for pages and one for routes. A route's
fork could then outlive the request. `Seam.make` turns it on first thing, since
in production the second copy returns early.

**D32. A worker that dies is logged and reported.** Added in 0.5.0, extends D14.
A worker the layer forks has no caller to fail. `Effect.forkScoped` ties it to
its layer's scope, so once a layer is built, the fibers in its scope are its
workers. seam watches those and no others. One that fails goes to
`Seam.ErrorReporter` as entry `"background"`. The report waits for the whole app
to build and runs with its services, so a reporter merged beside the worker
hears it. Interruption is not a failure, nor is `Done`, which ends the fibers
inside a stream. seam does not restart a worker. Not reported: one started
another way, one that dies before its own layer has finished building, and what
a worker forks. Two earlier versions watched every fiber and guessed which were
workers, and reviews found false reports in both.

**D33. Effect's own `ErrorReporter` hears the same failures.** Added in 0.5.0,
extends D14. Sentry's Effect layer and others listen there, and heard only
`App.api`, from Effect's server. seam hands it each fault on its own, without
the navigation beside it, and skips entry `"api"`. A `Nav` value is marked as
ignored. `Seam.ErrorReporter` stays, since Effect's cannot be waited for.

**D34. `App.api` checks what each request needs.** Added in 0.5.0, fixes D5 and
D20. Effect keeps the needs of a request apart from those of the layer, and the
signature accepted any. A handler that needed a missing service compiled, then
answered 500. It is now the named error from D20. `Seam.header` is refused there
too. A layer annotated with `Seam.ApiProvided` hides its needs, so it is not
checked.

**D35. A client that leaves stops a read, never a write.** Added in 0.5.2. seam
passed the request's signal to every route's run, so a client that disconnected
interrupted the handler at its next step. Next.js lets a handler finish. A
`POST` with two writes could make the first and not the second, which moving a
real app to seam brought out. Now only a `GET` and a `HEAD` get the signal.
`onDisconnect` on `App.route` overrides that per route. A write is not made
uninterruptible, so the timeout of `App.dispose` still cuts it off. An upload
that breaks off answers 499, since the handler has not run. When the handler
reads the body itself, that read fails with Node's "aborted" error, and a route
that failed only with it answers a quiet 499 too. A client that leaves even
earlier makes Next.js drop the body, so the handler doesn't run, or it would
take the body for an empty one. A cookie set after the client left does nothing
if Next.js refuses it, as it does once `after` work waits. An action can't know
that its client left, so there a refused cookie still throws. `App.api` keeps
what Effect's server does, which is to interrupt any method. Known limit: a
write that never ends holds its runtime after its client has left. A reload in
`next dev` then keeps the old runtime, and `App.dispose()` without a timeout
waits for good. With a timeout it ends.

**D36. `errorResponse` turns a failed route into a Response.** Added in 0.6.0.
An API answers errors in one shape, and seam's own answers are text, so a real
app of 78 routes had caught every failure by hand in 100 places. `Seam.make`
and `App.route` take `errorResponse`. It gets `{ reason, status, issues, error,
request }` and returns a Response, or `undefined` to pass. The route's own is
asked first, then the app's, then seam answers as D7 says. A derived app keeps
its parent's.

- `Nav.unauthorized`, `forbidden` and `notFound` go through it, so a guard can
  answer in the app's shape and D23 stays as it is. So does what seam refuses
  (D13), and an app layer that fails to build.
- Not asked: a redirect, Next's control flow, a client that left, and the 503 of
  a disposed app, also for a request that still waited for the layer. `App.api`
  does not use it, since an `HttpApi` declares its errors.
- It may call Next's `redirect()` or `notFound()`, or read the request while Next
  prerenders. Those errors go to Next.js, as they do from a handler.
- It changes what the client sees, never what is heard. A defect is always
  logged and reported. A typed failure is when its answer is 500 or more, which
  is the line `App.api` draws. A function that throws, or gives no Response that
  can be sent, is a defect itself, and the client gets seam's 500.

**D37. An error report says which request failed.** Added in 0.6.0, extends D14.
`Seam.ErrorReporter` gets `request` and `route`, Next's pattern, for entries
`route` and `api`. Next does not pass the pattern to a handler, so seam reads it
from Next's work store on `globalThis`, as D14 reads the work-unit store. If a
release moves it, seam goes back to matching the params against the path, which
is wrong for `/[org]/settings` with an org named `settings`, and for optional
catch-alls. Route spans use the same pattern. The request sits on the call's `RequestContext`, so a stream
that fails later and `after` work carry it too. seam hands the object on and
reads nothing from it, so a prerendered GET stays static.

**D38. `Seam.sse` with `keepAlive: false` sends no comment.** Added in 0.6.0,
changes D18. It still opened with `: connected`, which flushes the headers. Some
clients of a hand-written stream read every line. Without it the headers go out
with the first event.

**D39. `App.fn` takes a plain Effect.** Added in 0.6.0, as every other entry
does.

**D40. A failure's log line names its route.** Added in 0.6.1, extends D14. An
audit of a real app found 26 lines of `seam: route failed` in one run, with only
the method beside them, where the app had once written a label by hand in 99
handlers. The line now ends with the method and Next's pattern, as D37 gives the
reporter. They are in the message, since the default logger prints annotations
below the whole stack. The path itself is left out, since a path can hold a
token. Every log line in a route also carries the pattern as `http.route`, but
only when Next's store gives it, never a guess.

**D41. What seam throws to Next.js has a message Next.js can write to.** Added in
0.7.0. `next dev` writes to an error's `message` before it prints it. A schema
error's message is a getter, and so is that of a tagged error with a
`get message()`, which these docs teach. Next.js then failed with a `TypeError`
of its own, and the terminal never named the real error. A failed
`instrumentation.ts` does the same, also in production, so `App.ready()` hid
which variable a `Config` missed. seam gives such an error an own `message` that
takes a write and says the same words until then, on the same object. That goes
for what a page, an action, `App.ready()` and `App.api` throw. An error it can't
change, such as a frozen one, goes out as it is.

**D42. In `next dev`, a failure shows the user's file, line and code.** Added in
0.7.0. Next.js turns a bundled path into a file when it prints an Error, but not
for the text a logger was given, nor for an error that prints itself, as Effect's
do. So a route's failure named a file in `.next`, and a typed error in a page
named none. Effect knows the steps: each `Effect.fn` leaves where it was called.
seam gives Next.js a plain Error with those steps, and takes back the text it
prints. A logger gets a cause that holds that text, so any logger shows it, and
the reporters still get the real one. Each line names the function its place is
in, as in a JavaScript stack, where Effect names the one called there. Only under
`NODE_ENV=development`. A test and production see the error as it is. An error
that breaks when it is read prints as before, and is never lost. One that holds
itself prints a mark where it would start over. After an edit, and under webpack,
every frame is called `eval`, so only a name that says something is kept.

**D43. In `next dev`, a typed error says what it holds.** Added in 0.7.0. A tagged
error often has no message, so its fields stand in for one, in the terminal, the
overlay and a dev `error.tsx`. Not in production, where a field can be private. A
thrown value that is not an Error, such as a `Config` error, puts its message in
the Error that wraps it, in production too, since it names a missing variable.

**D44. A message of seam's own says what happened, why and how to fix it, and
links its section.** Added in 0.7.0. The sections are in
`docs/reference/messages.md`. `src/internal/help.ts` lists them, and a test
checks that each exists, that each is used and that no message goes without.

**D45. Input problems are said in words people read.** Added in 0.7.0. Effect
names types and code, such as `Expected a value with a length of at least 8`.
Each of its checks carries an id and its values, so seam says `Must be at least 8
characters`, and `Required` for whatever was left empty. The schema tells a list
from text, since a form sends one value of a list as text. A field is empty only
when what was sent for it is empty: a path that leads into a JSON field's text or
a `Set` says nothing about that. A message written in the schema always wins, and
so does an `expected` the author chose. The fields and their order are Effect's,
but for two problems of one field in the same words, which are said once. `messages` on `Seam.make` replaces the rest: a function of
`{ rule, values, path, message }`, or an Effect that gives one, which runs only
for a wrong input and can read the request. If it fails, that is logged, and the
form gets seam's words.

**D46. `useActionForm(action)` is the way to write a form.** Added in 0.8.0. A
form needs a name, a default, `aria-invalid` and a message on each field, and by
hand a typo in `name` compiles. The hook, from `effect-seam/client`, wraps
`useActionState` and gives plain props: `props` and `key` for the `<form>`,
`field` and `checkbox` for its fields, and `error`, `errors`, `state` and
`pending`. Names come from the input schema. It imports no UI library. The file
starts with `"use client"`, since a server file may import `Form` from the same
entry.

**D47. A failed form is never reset.** Added in 0.8.0. React resets a form once
its action returns, also when it returns a failure, and UI libraries each answer
a reset in their own way. Radix before 1.10.0 went back to the default a field
first had. Base UI 1.10.0 has no answer at all, so it shows one choice and sends
another. The hook's `onSubmit` prevents the default and runs the action in a
transition, and there React resets nothing. So a password and a chosen file stay
too. seam never calls `reset()` itself. After a success `key` changes, which
starts the fields over in every library, and a form that edits something leaves
the key out. After a failure the focus goes to the first `aria-invalid="true"`.
Focus that was lost, to a disabled control or a form that started over, goes back
to the control it was last on. In a new form that is the one that looks the same,
never just the one in its place, since a wrong button could then be pressed. A
person who went on to something else keeps the focus. Each answer moves it once,
and one that came while Next.js kept the page out of sight never does. A
button with a `formAction` of its own is left to React, and so is a form in a
dialog, whose submit React brings to the form around it. What came with the page
is set once more as if typed, since React replaces the text of an untouched field
when its default changes. That covers a field outside the form, tied to it by its
`form` attribute.

**D48. Without JavaScript, the server gives the text back.** Added in 0.8.0. The
form still posts, and only then does a `Failure` carry `values`, which the hook
uses as defaults. Next's client marks its calls with a `next-action` header, so a
form body without it came from no script. The text goes into the page's HTML, so
whatever can't be told is left out: files, names the encoded schema doesn't have,
a field that is redacted or holds something that is, and a field named like a
secret at any level. A schema can be read through layers, and only the lowest has
the form's names. So when a layer above it hides something, nothing goes back. A
class is its own struct, and is looked through. A field that was sent and stays
here is `null`, so a box that was on does not come back off. At most 256 KB goes
back, names included, since React posts the last state again with the next submit,
and Next.js stops a body at 1 MB. A name past the nesting limit is not read. The values are
added after the call was observed, so no log line, span or report holds them. The
state a browser sends is never read. A library's field may need JavaScript to send
anything, as Radix's `Select` does.

**D49. `Form.invalid` blames a field from the app's own code.** Added in 0.8.0.
An action's schema can't use services, so a taken email needed an error class and
a match by hand. `Form.invalid({ email: "Already taken" })` fails with
`InvalidInput`, from any depth. It carries a mark from the symbol registry, which
both module copies share, so neither needs the other's class (D6). The tag alone
would also match an error of the app's own and send its message out, as a review
showed. The type `Form.Invalid` has the mark too, so such an error still has to be
declared. A route answers its usual 400, and `errorResponse` hears `invalidInput`.
Beside a defect it stays a fault. A field the input doesn't have, or an action
without `input`, is a named compile error like D20's. What is in brackets isn't
checked, and names typed `string` are let through. With no message at all it is a
defect.

**D50. One state gives one object of errors.** Added in 0.8.0. Base UI's `<Form
errors>` compares by identity, so a new object on each render brought back an
error the person had just fixed. `fieldErrors` keeps what it read from a state.
The hook's `errors` has a plain type, since Base UI refuses the strict one.

**D51. Bound arguments stay out.** Decided for 0.8.0. Next's guide binds a bare
string, and a value merged into the input could only be an object. A hidden field
does the same job, through the same schema. Neither can be trusted, so the docs
say to check who may touch the row.

## API

Names below are the V1 contract. The Success Criteria define the behavior. V1.1
adds the options in D11 to D13, `Seam.ErrorReporter` in D14 and
`effect-seam/testing` in D15, cache helpers in D16, `Seam.after` in D17, and
`Seam.sse` with the client `Sse` in D18, `Seam.cached`, `Seam.connection`
and `Seam.prerenderClock` in D19, and `ActionResult.ResultOf` and `StateOf`,
which replace `Of`, in D22. V1.3 adds `App.with` in D23, `App.dispose` in D24
and `Seam.cacheControl` in D25.

```ts
// lib/app.ts: one per app
import { Seam } from "effect-seam"
export const App = Seam.make(AppLive)            // options: { key?: string }

// app/jobs/[id]/page.tsx: a page
export default App.page(
  { params: Schema.Struct({ id: JobId }) },
  Effect.fn("JobPage")(function*({ params }) {
    const job = yield* JobRepo.find(params.id).pipe(
      Effect.catchTag("JobNotFound", () => Nav.notFound),
    )
    return <JobCard job={job} />
  }),
)

// app/jobs/layout.tsx: a layout gets children too
export default App.layout(Effect.fn(function*({ children }) {
  const user = yield* Seam.cookie("user")
  return <Shell user={user}>{children}</Shell>
}))

// app/jobs/RecentJobs.tsx: an async server component, V1.1
export const RecentJobs = App.component(Effect.fn(function*(props: { limit: number }) { ... }))

// app/jobs/actions.ts: a server action
"use server"
export const createJob = App.action(
  { input: CreateJob, errors: [QueueFull] },
  Effect.fn("createJob")(function*(input) {
    yield* Seam.setCookie("last-job-type", input.type)
    return yield* JobQueue.offer(input)
  }),
)

// client component
const [state, formAction] = useActionState(createJob, ActionResult.initial)
const errors = ActionResult.fieldErrors(state)  // { type: ["Expected ..."] }

// app/api/jobs/route.ts: a single route handler
export const GET = App.route(Effect.fn(function*(request) {
  return Response.json(yield* JobRepo.list)
}))

// app/api/[...path]/route.ts: a whole HttpApi
export const { GET, POST, PUT, PATCH, DELETE } = App.api(ApiLive)

// anything else: generateMetadata, generateStaticParams, scripts
export const generateMetadata = App.fn({ params: Schema.Struct({ id: JobId }) }, Effect.fn(function*({ params }) { ... }))
await App.run(Effect.log("hi"))

// unit tests: no Next needed
Effect.provide(handlerEffect, Seam.testLayer({ headers: { "x-id": "1" } }))
```

## Tech Stack

- `effect` 4.2.3. Peer range `^4.2.0`.
- `next` 16.5.3. Peer range `^16.5.0` until older 16.x minors are tested.
- `react` 19.3.1. Peer range `^19.2.0`.
- TypeScript 7.0.2, strict.
- Node `>=20.9`, the same floor as Next 16.
- Dev only: `vitest` and `@effect/vitest` 4.2.3. For the forms scenario,
  `playwright-core`, `radix-ui` and `@base-ui/react`.
- No runtime dependencies beyond the peers.

## Commands

```
Install:    npm install
Typecheck:  npm run typecheck        # tsc --noEmit
Unit:       npm test                 # vitest run
E2E:        npm run test:e2e         # node e2e/run.mjs all
Build:      npm run build            # tsc -p tsconfig.build.json, ESM + .d.ts into dist/
Smoke:      npm run test:pack        # npm pack, install the tarball into a clean app, build it
```

## Project Structure

```
src/
  index.ts         server entry: Seam, Nav, ActionResult, Form, types
  client.ts        client entry: useActionForm, ActionResult, Form, Sse
  testing.ts       test entry: SeamTest
  Seam.ts          Seam.make and the Seam namespace
  App.ts           page, layout, component, fn, run, action, route, api, with, dispose
  Nav.ts           Navigation error and constructors
  Request.ts       D4 lazy headers and cookies, CookieWriter, testLayer
  ActionResult.ts  result type and client helpers
  useActionForm.ts D46 + D47 the form hook, client only
  Form.ts, Sse.ts, After.ts, Cache.ts, Cached.ts, CacheControl.ts,
  ErrorReporter.ts, PrerenderClock.ts, SeamTest.ts
  internal/
    runtime.ts     D1 slot, drain, production pinning, dispose
    heldBody.ts    streaming bodies that hold the slot
    call.ts        what every entry shares: guards, request services
    action.ts      D3 App.action
    route.ts       D7 + D13 App.route
    exit.ts        D2 + D7: Exit to Next behavior, digest safety net
    formValues.ts  D48: the text a failed form gets back
    api.ts         D5 HttpApi mount
    host.ts        the only module that imports Next
    body.ts, decode.ts, duration.ts, observe.ts, sendable.ts, sse.ts,
    snapshot.ts, testStore.ts, fakeRequest.ts
test/              unit tests, no Next process
e2e/
  fixture/         Next 16 app on seam, ports the next-effect job pipeline
  run.mjs          harness: every e2e Success Criterion
  pack/            tarball smoke test
skills/effect-seam/ agent skill, symlinked into ~/.claude/skills/effect-seam
SPEC.md  README.md
```

## Code Style

Effect v4 idioms from the `effect` skill: `Effect.fn("Domain.op")` for public
functions, `Context.Service` for services, `Schema.TaggedError` for errors.

```ts
export class Navigation extends Schema.TaggedError<Navigation>()("Navigation", {
  kind: Schema.Literals(["redirect", "permanentRedirect", "notFound", "forbidden", "unauthorized"]),
  url: Schema.optional(Schema.String),
}) {}

export const redirect = (url: string): Effect.Effect<never, Navigation> =>
  Effect.fail(new Navigation({ kind: "redirect", url }))
```

- No `as any` in public types. The one `globalThis` cast in `Runtime.ts` carries a comment.
- Short modules, one concern each, matching the structure above.
- Every public export carries a TSDoc line, because editors and agents read them.

## Testing Strategy

- Unit tests run with `@effect/vitest` and need no Next process. Next modules
  are mocked at the module boundary. They cover:
  - The runtime slot: dispose order, drain and production pinning.
  - Exit mapping for every row of D7 and every spike navigation case.
  - Action call shapes, FormData decoding, declared error encoding and `InvalidInput`.
  - `ActionResult` helpers.
  - The test layer.
- E2E tests drive a real Next fixture app through `fetch`, with no browser. Since
  0.8.0 one scenario, `forms`, drives the installed Chrome through
  `playwright-core`, since a form lives there. Each e2e Success Criterion has a
  scenario.
- A smoke test installs the packed tarball into a clean Next app and builds it.
  That proves the published shape works.
- No coverage percentage target. Every Success Criterion has a test.

## Boundaries

- Always: keep runtime creation lazy. Run unit and e2e tests before each commit.
  Use Effect v4 APIs only. Credit effect-nextjs in the README.
  Write the README in the first person.
- Ask first: adding any runtime dependency. Publishing to npm. Pushing or making
  the repo public. Supporting Next 15, the Pages Router or the edge runtime.
  Changing my next-effect repo.
- Never: copy code from effect-nextjs. Port ideas only and credit them. Never build
  a layer at module load. Never swallow a Next navigation error. Never commit secrets.

## Success Criteria

Runtime:

1. Under `next dev` with Turbopack, editing a service makes the next request
   after compile return the new code. Two seconds later exactly one runtime has
   live fibers. Tested by e2e.
2. Criterion 1 also holds under `next dev --webpack`.
3. A request in flight during an edit finishes on its old runtime. That runtime
   is disposed after it finishes.
4. A route handler request after a page request never runs on a disposed runtime.
5. The production server builds the app layer exactly once across route
   handlers, pages and actions. `next build` builds it at most once per build
   worker, and only to prerender static seam pages. Restated after the T12
   review: a static page must run its Effect to prerender, so "no build" was
   never reachable. Pages that must not build at build time use
   `force-dynamic`, as the README and skill say.

Navigation and failures:

6. `Nav.redirect` from inside an Effect gives a 307 with `Location`.
   `Nav.notFound` gives a 404. Both work when the Effect also handles other
   errors with `catchTag`.
7. Calling Next's own `redirect()` inside `Effect.tryPromise` still redirects,
   through the D2 safety net.
8. A route param that fails its schema gives a 404.
9. An unhandled typed failure in a route handler gives a 500 with no internal
   detail in the body.

Actions:

10. In a production build, a declared action error reaches the client with its
    `_tag` and fields. An undeclared error still shows only a digest.
11. The same action export works when called with data, posted as a form
    without JavaScript, and through the `useActionState` call shape.
12. Invalid form input returns `InvalidInput`, and `fieldErrors` maps it to
    form field names.

Request context:

13. 50 concurrent requests with different headers each read their own header
    inside an Effect that yields and sleeps. Zero wrong reads.
14. A seam page that never reads headers or cookies is rendered static by
    `next build`. A page that reads one is dynamic.
15. `Seam.setCookie` inside a page is a type error. Inside an action it sets the
    cookie on the response.
16. A background fiber started by the layer calls `fetch` after the first
    request has finished, and the server log shows no errors.

API, shape and docs:

17. `App.api` serves a core `HttpApi` and reuses the app services. The layer
    build count stays at one.
18. The packed tarball installs into a clean Next app, which builds and serves
    one seam page. `seam/client` imports into a client component without a
    bundling error.
19. Typecheck is clean under TypeScript 7 strict mode.
20. A seam call adds under 1 ms median per request over a hand-wired
    `runtime.runPromise`. Measured over 200 production requests.
21. The fixture ports next-effect's job pipeline with no `any`, no input casts
    and a decoded request body. The README shows the before and after.
22. The agent skill exists at `skills/effect-seam/SKILL.md` with references. A fresh
    agent given only the skill writes a working page, action and route on the
    first try in the fixture.

V1.3:

23. 50 concurrent requests to a cold production server, half to a page and
    half to a route, each read their own header while the layer builds. Zero
    wrong reads, and the layer builds once.
24. A guarded page without a session redirects, and with one it renders that
    session's user. A guarded route without a session answers 401. Under 20
    concurrent requests with different sessions, each sees its own user. The
    handler of a failed guard never runs.
25. With `NEXT_MANUAL_SIG_HANDLE`, `SIGTERM` calls `App.dispose()` from
    `instrumentation.ts`, and the layer's finalizer runs before the process
    exits.
26. A route that sets `Seam.cacheControl(...)` serves that `Cache-Control`
    header from `next start`.

0.2.2:

27. Under `cacheComponents: true`, a seam page and a GET route that read no
    request data are prerendered, with a tracer in the app layer or without.
    A route that reads a header is dynamic. A page whose component awaits
    `Seam.connection` is a partial prerender that reads the time per
    request, and `Seam.cached` loads once for a page and its metadata.
    `next start` regenerates a traced static route. Tested by e2e.

0.3.0:

28. Under `cacheComponents: true` and `next start`, a layer that a static
    route's regeneration builds first starts a background fiber, and that
    fiber's `fetch` calls keep completing. Tested by e2e.

0.4.0:

29. For a URL with percent-encoded characters, a page, its layout and its
    `generateMetadata` read the same decoded param. Tested by e2e.

0.5.0:

30. A new app, with `cacheComponents` and `partialPrefetching` on, no clock
    layer and an exporting tracer, builds. A page that reads nothing is static,
    also with a log span around it.
    A page that reads `DateTime.now` inside `<Suspense>` shows the time of each
    request. `next build`, `next start` and `next dev` log no errors, prefetches
    included. Tested by e2e.
31. Under `next start`, five loads of a route that calls `HttpClient` with
    `revalidate` make one upstream request. Tested by e2e.
32. Under `next start`, a fiber forked in a route handler, or by a service under
    the handler's timeout, stops when the route ends. Tested by e2e.
33. A layer's worker that dies is logged and reported once, as `"background"`.
    A failure the program handles stays quiet. Unit tests and e2e.
34. Effect's `ErrorReporter` hears a page, an action, a route and an `App.api`
    failure once each, and a navigation never.
35. A service missing from the app layer is a named compile error in an
    `App.api` handler. `Seam.headers` fits a parameter typed `Headers`.
36. The files the Getting started page shows, copied as written into a new app
    and into one without Cache Components, build, show rows and take a form
    post. Tested by e2e.

0.5.2:

37. Under `next start`, a client that disconnects between the two writes of a
    `POST` does not stop the second, also with a cookie between them. The same
    client stops a `GET`. An upload that breaks off while the handler reads it
    is not logged. Tested by e2e.

0.6.0:

38. Under `next start`, one `errorResponse` on the app answers a guard's 401, a
    typed error, a bad param, bad input, a body over the cap and a defect, each
    in the app's shape. A redirect is untouched. Tested by e2e.
39. A defect behind `errorResponse` is logged and reported once. A typed failure
    answered with 404 is neither, and one answered with 500 or more is both. A
    test runs ten kinds of failure against nine kinds of `errorResponse`.
40. A route's own `errorResponse` wins over the app's, and `undefined` falls back
    to it, then to seam. One that throws, or gives no Response that can be sent,
    gives seam's 500, logged and reported.
41. The report of a failed route holds its request and pattern. A GET that reads
    nothing stays static with a reporter and `errorResponse` set. Tested by e2e.
42. An app without `errorResponse` gives every answer it gave in 0.5.2, but for
    one: a route or an `App.api` request that `App.dispose` cuts off while the
    layer builds answers 503.
43. `App.fn(effect)` compiles and runs. `Seam.sse` with `keepAlive: false` sends
    only `data:` frames.

0.6.1:

44. The log line of a failed route names its method and pattern, also for what it
    streams, its `after` work and `App.api`. Since 0.6.1. Unit, and e2e.

0.7.0:

45. In a new app, a page that fails on a schema error, or on an error whose
    message is a getter, says why in the terminal, under `next dev` and
    `next start`. Tested by e2e. `App.ready()` names a missing `Config` variable
    after Next.js wrote to the message. Unit.
46. In a new app under `next dev`, a typed error in a page, a route, `after` work
    and a worker shows the file and line it was made at, and the code. Also after
    an edit, and with webpack. Tested by e2e. Eighteen kinds of failure print in
    full, both in a log line and as what a page throws. Unit.
47. Under `next start`, the fields of a typed error reach neither the message of
    the log line nor the response. Tested by e2e.
48. Each check Effect ships has words in the table of `test/messages.test.ts`, or
    is named there as one that says what it expects. A new one fails the test. Nine
    kinds of field, in seven places, sent under each spelling of a form's names,
    say what is wrong, and `Required` only when empty. Unit.
49. Every `seam:` message links a section that exists.

0.8.0:

50. In Chrome, under `next start` with Turbopack and with webpack, and under `next
    dev`, a form of native fields, one of Radix and one of Base UI keep every field
    after bad input, a declared error and `Form.invalid`: text, textarea, select,
    radio, checkbox, a group of them, switch, password and file. What is sent is
    what is shown. Tested by e2e.
51. A success clears the form with `key`, and keeps it without. What is sent after
    that is still what is shown. A failure focuses the first wrong field, in a
    group too. The focus stays with a person who moved on, and coming back to a
    page moves nothing. Tested by e2e.
52. Without JavaScript the same forms come back filled in, as far as their library
    works without it. The HTML holds no password, redacted value, undeclared field
    or file name. A form sent before JavaScript started keeps its text through the
    next failure, and an edit form through the next success. Tested by e2e.
53. Each rule of D48, every spelling of a nested name, lists and the cap. With
    JavaScript on, a `Failure` carries no values. Unit.
54. `Form.invalid` from a service reaches `fieldErrors` in an action and gives a 400
    in a route, with and without `errorResponse`. It is not logged or reported, and
    another copy of seam may have made it. An error of the app's own with the same
    tag and shape stays a fault. Unit.
55. A misspelled field in `Form.invalid` fails to compile in at most four lines, the
    last one naming it. One in the hook fails too.
56. Data calls, successes and a `useActionState` by hand return what they did in
    0.7.0, but for the `values` of D48.

## Out of Scope (Deferred)

- `proxy.ts`, the former middleware: different runtime constraints. V2.
- A wrapper for `"use cache"`. V2. D16 covers `revalidatePath`,
  `revalidateTag`, `updateTag` and `refresh`.
- Atom hydration bridge from server components to client atoms. V2, and not
  thin. Core has `Hydration.dehydrate` and `hydrate` over an `AtomRegistry`,
  but no React hooks: nothing in `effect/dist` imports `react`. `effect/ui`
  hydrates its own components, not React's. A bridge needs a registry
  provider, hooks and a serializer per atom, so it is a package of its own.
- OpenTelemetry wiring. Core covers it, so V2 adds a recipe.
- A lint rule that flags `catchCause` or `catchDefect` around navigation. V2.
- Pages Router, edge runtime, Next 15. Not planned.

## Risks

- Upstream may ship its v4 branch. seam stays worth keeping only through D1, D2,
  D3 and D4. If upstream covers them, contributing there is the better move.
- seam depends on Next internals seen in 16.5.1: digest-based navigation errors
  and the module loading pattern above. The e2e suite must run on every Next
  minor before the peer range widens.
- The extra layer build per edit under Turbopack dev could be slow for layers
  that open pools. The e2e harness reports build counts.

## Resolved Questions

- Name: keep `seam` as the working name. Rename later with a find and replace.
- Package manager: npm, so the safe-chain guard stays on.
- Repo: no push and no publish without my go.
- A blanket catch on `Navigation`: accepted and documented. No helper in V1.
- Next peer range: start at 16.5.
