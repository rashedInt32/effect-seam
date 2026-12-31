# The app runtime

## One runtime per app

`Seam.make(layer)` registers the layer and returns `App`. Call it once, at module scope, in the module every entry point imports.

seam owns the runtime. Your app code never calls `ManagedRuntime.make`, `Effect.runPromise` or `Effect.runFork` at module scope. It never stores a runtime on `globalThis`.

The layer must be fully provided: `Layer<R, E, never>`.

## What belongs in the app layer

Keep it to what most entry points use. Every page imports your app module, and through it everything your services import. If one of those files reaches a client component, Turbopack sends that component's code to the browser on every page. I measured it in a new app: one service whose imports reached a 40 KB client component added 40 KB to pages that never used it.

This happens with auth and plugin modules, which often hold their own buttons and forms. Two ways out:

- Import the server part only, if the library has a separate entry for it.
- Keep the service out of `Seam.make`, and provide its layer where you use it, with `Effect.provide`. That layer then builds on each call, so do this for services that are cheap to build.

A dynamic `import()` inside the service doesn't help. Next.js still finds the component.

## Lifecycle

### In production

- The layer builds on the first request that needs it, or at boot with [`App.ready()`](#build-at-boot).
- One runtime serves the process until it exits.
- On `SIGTERM`, `next start` waits for open requests, then exits. Layer finalizers don't run then, unless you set up a [graceful shutdown](#graceful-shutdown).
- If the build fails, say because the database is briefly down, that request fails. The next request builds again.

### In `next dev`

- Each edit to a service evaluates your app module again and installs a fresh runtime.
- New requests use the new runtime.
- The old one finishes its open requests, then disposes. That runs its finalizers, so workers stop and pools close.
- A streaming response holds its runtime until the body ends. An edit doesn't cut a live stream for 30 seconds. After that the stream ends with an error, so a body that never ends can't keep the old code and its services alive.
- An event stream from `Seam.sse` never ends, so an edit closes it instead. The browser's `EventSource` reconnects to the new code.
- A page-only edit keeps the existing runtime.
- An edit to only the [`App.api`](./http-api) routes module keeps the runtime and builds a fresh API handler.

Two quirks are worth knowing:

- **Turbopack can build the layer twice after an edit.** It keeps two module graphs. Webpack builds once. Keep layer construction cheap and safe to repeat.
- **In-memory state can reset once after `next dev` starts,** even with no edit. The first request in each module graph installs a runtime. Keep state you care about outside the process.

## Build time

`next build` prerenders static pages. That runs their Effects and builds the layer inside the build workers. `generateStaticParams` and static metadata do the same.

If your layer needs something that exists only at runtime, such as a database, wait for a request before you use it: start the component that does with `yield* Seam.connection`. See [Static or dynamic](./pages#static-or-dynamic).

## Background work

Start long-lived work inside the layer, scoped to the runtime. The `Jobs` service does this with its worker:

```ts
yield* Effect.gen(function*() {
  const job = yield* Queue.take(queue)
  yield* save({ ...job, status: "processing" })
  yield* Effect.sleep("1 second")
  yield* save({ ...job, status: "done" })
}).pipe(Effect.forever, Effect.forkScoped)
```

- `Effect.forkScoped` ties the worker to the runtime. A dev reload interrupts it.
- Open connections and pools with `Effect.acquireRelease` in the layer, so a dev reload closes them.
- Handlers hand work to such services, for example by offering to a queue. They don't fork fibers of their own. A handler's fibers end with its request.

### When a worker dies

Nobody waits for a worker, so without help its queue would stop in silence. seam logs the failure and sends it to [`Seam.ErrorReporter`](./observability#failures-nobody-handled) as entry `"background"`. It doesn't restart the worker. Do that in the worker, with `Effect.retry` and a `Schedule`, or catch the failure of each job inside the loop.

Fork workers with `Effect.forkScoped`, as the last step of the layer. That is how seam knows them. It can't report a worker that:

- starts another way, such as with `Effect.forkDetach` or in a `FiberSet`,
- dies before its own layer has finished building,
- was forked by another worker. Join those in the worker.

## Work after the response

`Seam.after` runs an Effect once the response is sent. Use it for analytics and audit logs that should not slow the user down:

```ts
const job = yield* jobs.submit(input)
yield* Seam.after(analytics.track("job-submitted", job.id))
```

- It works in every entry point. The task gets the same services as the caller.
- It runs even when the request fails or redirects.
- Read headers and cookies first, and pass the values in. Next.js forbids reading them inside an `after` task in a page.
- A failure in the task is logged and sent to `Seam.ErrorReporter` as entry `"after"`. The user never sees it.
- A dev reload waits for running tasks before it disposes the runtime.

It wraps Next.js's `after`, so it only works inside a request.

## Build at boot

`App.ready()` builds the layer now and resolves once it is built. Call it from `register` in `instrumentation.ts`:

```ts
const { App } = await import("@/lib/app")
await App.ready()
```

- The server fails at boot when a service cannot start, not on the first request.
- The first request does not wait for the build.
- It rejects with the layer's error. The next call builds again.

Without it nothing changes: the first request builds the layer. Either way the build runs outside that request, so a background fiber in your layer never sees one request's headers, cookies or cache scope.

## Graceful shutdown

`next start` handles `SIGTERM` itself. It waits for open requests and exits, and your layer's finalizers never run. To run them, take over the signals: set `NEXT_MANUAL_SIG_HANDLE` in the start script, and call `App.dispose()` from `instrumentation.ts`.

```json
"start": "NEXT_MANUAL_SIG_HANDLE=true next start"
```

Set it in the script itself. Next.js reads it before it loads your env files.

<<< @/snippets/runtime/instrumentation.ts

`App.dispose()`:

- refuses calls that start after it. A page or an action fails, and a route answers 503.
- ends open `Seam.sse` streams, which never end on their own. `Sse.listen` [connects again](/guide/routes#streaming-and-server-sent-events), to another instance once this one is out of rotation.
- waits for open calls, streaming bodies and `Seam.after` tasks. In dev it also waits for runtimes that earlier edits left draining.
- runs the layer's finalizers, then resolves.

Pass a `timeout`, an Effect duration such as `"10 seconds"`. Work still open when it passes is interrupted, and the finalizers run then. That includes `Seam.after` tasks. A route or an `App.api` request cut off this way answers 503, and a streaming body ends with an error. Without one, a call that never ends keeps it waiting until the orchestrator kills the process. Keep the timeout under the orchestrator's grace period.

With manual handling, Next.js keeps taking requests after `SIGTERM`, and the ones that arrive during the wait fail or get a 503. Stop routing traffic to the instance before you send the signal, for example with a readiness check. seam waits only for its own work. A response that runs no seam code, such as a static file, can be cut off at exit.

## Several apps in one process

One app needs no key. Two apps each need their own:

```ts
export const App = Seam.make(AppLive)
export const Admin = Seam.make(AdminLive, { key: "admin" })
```

Two apps with the same key share one runtime, so one of them loses its services. The types can't see this. At run time the error starts with `seam: the runtime for the key "app" has no`, and names the missing service.
