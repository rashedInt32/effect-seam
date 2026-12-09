# The app runtime

## One runtime per app

`Seam.make(layer)` registers the layer and returns `App`. Call it once, at module scope, in the module every entry point imports. seam owns the runtime, so app code never calls `ManagedRuntime.make`, `Effect.runPromise` or `Effect.runFork` at module scope, and never stores a runtime on `globalThis`.

- The layer builds lazily, on the first request that needs it.
- Production: the first module evaluation wins, and one runtime serves the process until shutdown.
- `next dev`: each re-evaluation of the module after an edit installs a fresh runtime. New requests use it. The old runtime is disposed once its last in-flight request finishes, which runs its finalizers.
- Turbopack dev keeps two module graphs, so an edit to a service can build the layer twice. Webpack builds it once. Keep construction cheap and idempotent.
- The first request in each module graph also installs a runtime, so in-memory state can reset once after `next dev` starts, with no edit. Keep state you care about outside the process.
- A page-only edit keeps the existing runtime.
- An edit that touches only the `App.api` routes module keeps the runtime and builds a fresh API handler. The old handler is disposed when the new one first serves any path of the same route, once its own requests finish.
- A layer build that fails, say because the database is briefly down, fails that request. The next request builds the layer again, in production too.
- A streaming response holds its runtime until the body ends, so a reload never cuts a live stream.

## Build-time construction

`next build` prerenders static pages, which runs their Effects and builds the layer inside the build workers. `generateStaticParams` and static metadata do the same. When the layer needs runtime-only resources, mark those pages `export const dynamic = "force-dynamic"`, or read request data in them.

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

The worker is interrupted when the runtime is disposed, on a dev reload or at shutdown. Handlers hand work to such services, for example by offering to the queue, rather than forking fibers of their own. A handler's fibers end with its request.

Connections and pools use `Effect.acquireRelease` in the layer, so disposal closes them.

## Request data in services

The layer is built once and shared, so it cannot capture a request. A service method that needs the request declares it in its requirements, and the handler that calls it provides it:

```ts
readonly current: Effect.Effect<User, Unauthenticated, RequestContext>
```

`Seam.header`, `Seam.cookie` and friends already have that requirement. Any seam handler provides `RequestContext`, and actions and routes also provide `CookieWriter`.

## Several apps in one process

Give each one a key: `Seam.make(AdminLive, { key: "admin" })`. One app needs none.
