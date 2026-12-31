# The app runtime

## One runtime per app

`Seam.make(layer)` registers the layer and returns `App`. Call it once, at module scope, in the module every entry point imports. seam owns the runtime, so app code never calls `ManagedRuntime.make`, `Effect.runPromise` or `Effect.runFork` at module scope, and never stores a runtime on `globalThis`.

- The layer builds lazily, on the first request that needs it. `await App.ready()` in `register` in `instrumentation.ts` builds it at boot, and rejects with the layer's error. The build runs outside the request either way, so a fiber the layer forks never sees one request's headers or cache scope.
- Production: the first module evaluation wins, and one runtime serves the process until shutdown.
- `next dev`: each re-evaluation of the module after an edit installs a fresh runtime. New requests use it. The old runtime is disposed once its last in-flight request finishes, which runs its finalizers.
- Turbopack dev keeps two module graphs, so an edit to a service can build the layer twice. Webpack builds it once. Keep construction cheap and idempotent.
- The first request in each module graph also installs a runtime, so in-memory state can reset once after `next dev` starts, with no edit. Keep state you care about outside the process.
- A page-only edit keeps the existing runtime.
- An edit that touches only the `App.api` routes module keeps the runtime and builds a fresh API handler. The old handler is disposed when the new one first serves any path of the same route, once its own requests finish.
- A layer build that fails, say because the database is briefly down, fails that request. The next request builds the layer again, in production too.
- A streaming response holds its runtime until the body ends, so neither a reload nor `App.dispose()` cuts a live stream. An event stream is the exception: a reload or `App.dispose()` closes it, and the client reconnects. Use `Sse.listen` for that: a bare `EventSource` gives up for good when it reaches a 503. In dev, any other body still open 30 seconds after a reload ends with an error. So does one still open when a dispose timeout passes.

## What belongs in the app layer

Every page imports the app module, and so everything its services import. When those files reach a client component, Turbopack sends its code to the browser on every page. A dynamic `import()` in the service doesn't help. Import the library's server-only entry, or keep the service out of `Seam.make` and provide its layer where it is used with `Effect.provide`, which builds it on each call.

## Build-time construction

`next build` prerenders static pages, which runs their Effects and builds the layer inside the build workers. `generateStaticParams` and static metadata do the same. When the layer needs something that exists only at runtime, start the component that uses it with `yield* Seam.connection`. See PAGES.md.

## Background work

Start it inside the layer, scoped to the runtime:

```ts
export const JobsLive = Layer.effect(
  Jobs,
  Effect.gen(function*() {
    const queue = yield* Queue.dropping<Job>(100)
    const pubsub = yield* PubSub.unbounded<Job>()

    yield* Effect.gen(function*() {
      const job = yield* Queue.take(queue)
      yield* process(job, pubsub)
    }).pipe(Effect.forever, Effect.forkScoped)

    return Jobs.of({ /* ... */ })
  }),
)
```

The worker is interrupted when the runtime is disposed on a dev reload. In production the runtime lives until the process exits, and finalizers don't run at exit unless the app calls `App.dispose()`. Under `NEXT_MANUAL_SIG_HANDLE`, a `SIGTERM` handler registered in `instrumentation.ts` calls it, then exits. Pass `{ timeout: "10 seconds" }` so a call that never ends, such as a long poll, cannot hold shutdown: work still open then is interrupted, `Seam.after` tasks included. After `App.dispose()` a route answers 503, and a page or an action fails. Handlers hand work to such services, for example by offering to the queue, rather than forking fibers of their own. A handler's fibers end with its request.

A worker that dies is logged and goes to `Seam.ErrorReporter` as entry `"background"`. seam does not restart it: use `Effect.retry` with a `Schedule`, or catch each job's failure inside the loop. Fork it with `Effect.forkScoped`, last in the layer. seam can't report one started with `Effect.forkDetach` or in a `FiberSet`, one that dies before its own layer has finished building, or a fiber that a worker forked.

Connections and pools use `Effect.acquireRelease` in the layer, so a dev reload closes them.

## Work after the response

`Seam.after` runs an Effect once the response is sent, with the caller's services. Use it for analytics and audit logs that should not slow the response:

```ts
export const submitJob = App.action({ input: NewJob, errors: [QueueFull] }, (input) =>
  Effect.gen(function*() {
    const jobs = yield* Jobs
    const analytics = yield* Analytics
    const job = yield* jobs.submit(input)
    yield* Seam.after(analytics.track("job-submitted", job.id))
    return job
  }))
```

- It works in every entry point, and runs even when the request fails or redirects.
- Read headers and cookies before `Seam.after`, and pass the values in. Next.js forbids reading them inside an `after` task in a page.
- A failure in the task is logged and reported to `Seam.ErrorReporter` as entry `"after"`. The user never sees it.
- A dev reload waits for the task before disposing the runtime.
- `SeamTest` runs the tasks before it returns. `Seam.testLayer` runs them at once.

## Request data in services

The layer is built once and shared, so it cannot capture a request. A service method that needs the request declares it in its requirements, and the handler that calls it provides it:

```ts
readonly current: Effect.Effect<User, Unauthenticated, RequestContext>
```

`Seam.header`, `Seam.cookie` and friends already have that requirement. Every seam handler but `App.api` provides `RequestContext`, and actions and routes also provide `CookieWriter`. `App.api` handlers read the request through `HttpServerRequest`.

Never read the request inside a shared `RequestResolver`. Effect batches `Effect.request` calls from different requests, and the batch runs with the first caller's context, so every user in the batch would see one user's headers. Read the request in the handler and put what the lookup needs, such as the user id, on the request. For a caller's service, list it in the request's requirements and read it from `entry.context`. `RequestResolver.makeGrouped` keeps users in separate batches.

## Several apps in one process

Give each one a key: `Seam.make(AdminLive, { key: "admin" })`. One app needs none. Two apps that share a key share one runtime. A defect starting `seam: the runtime for the key "..." has no` means exactly that, since the types already checked each app's layer.
