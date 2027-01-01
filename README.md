# seam

Write Next.js App Router pages, layouts, server actions and route handlers as Effect v4 programs.

**Docs:** [effect-seam.pages.dev](https://effect-seam.pages.dev)

```tsx
// app/jobs/[id]/page.tsx
export default App.page(
  { params: Schema.Struct({ id: Schema.String }) },
  Effect.fn("JobPage")(function*({ params }) {
    const jobs = yield* Jobs
    const job = yield* jobs.find(params.id)
    return <JobView job={job} />
  }),
)
```

## Why I built it

I write the server side of my Next.js apps with Effect. Every app grew the same hand wiring:

- a `ManagedRuntime` pinned on `globalThis`, typed `any`, so hot reload would not leak it,
- `runtime.runPromise` at the top of every handler,
- request bodies cast to a type instead of decoded,
- a broad `catchAll` that quietly swallowed `redirect()`.

I wanted to write that wiring once, so I wrote seam. It owns the runtime, provides the request, decodes input at the boundary, and turns each failure into what Next.js expects.

## Install

```sh
npm install effect-seam effect next react react-dom
```

Peers: `effect` 4.2 or a later 4.x, `next` 16.5 or a later 16.x, `react` 19.2 or a later 19.x.

## Quick start

Create the app once, from your layer:

```ts
// lib/app.ts
import { Seam } from "effect-seam"
import { Layer } from "effect"
import { JobsLive } from "./jobs"

export const App = Seam.make(Layer.mergeAll(JobsLive))
```

Then every entry point is one call:

| Next.js file | Export |
| --- | --- |
| `page.tsx` | `export default App.page(...)` |
| `layout.tsx` | `export default App.layout(...)` |
| an async server component | `export const Jobs = App.component(...)` |
| `"use server"` file | `export const submitJob = App.action(...)` |
| `route.ts` | `export const POST = App.route(...)` |
| `app/api/[...path]/route.ts` | `export const { GET, POST } = App.api(ApiRoutes)` |
| `generateMetadata` and friends | `export const generateMetadata = App.fn(...)` |

An action with decoded input and a typed error:

```ts
// app/jobs/actions.ts
"use server"

import { Effect } from "effect"
import { App } from "@/lib/app"
import { Jobs } from "@/lib/jobs"
import { NewJob, QueueFull } from "@/lib/jobs/schema"

export const submitJob = App.action(
  { input: NewJob, errors: [QueueFull] },
  Effect.fn("submitJob")(function*(input) {
    const jobs = yield* Jobs
    return yield* jobs.submit(input.type)
  }),
)
```

When only your code can tell that a field is wrong, `return yield* Form.invalid({ type: "No workers for this type today" })` puts a message on it.

The same export works as `submitJob(data)`, as `<form action={submitJob}>`, and with `useActionForm`:

```tsx
"use client"

import { ActionResult, useActionForm } from "effect-seam/client"
import { submitJob } from "./actions"

export function JobForm() {
  const form = useActionForm(submitJob)
  return (
    <form key={form.key} {...form.props}>
      <input {...form.field("type")} />
      <p>{form.error("type")}</p>
      {ActionResult.isFailure(form.state) && form.state.error._tag === "QueueFull" && <p>Busy, try again shortly.</p>}
      <button type="submit" disabled={form.pending}>Add job</button>
    </form>
  )
}
```

React clears a form when its action fails. This one keeps what people typed, in plain HTML, shadcn, Radix and Base UI fields. Plain HTML forms also work without JavaScript, and come back filled in. See [Forms](https://effect-seam.pages.dev/guide/forms).

## Before and after

This is the job queue from my `next-effect` app. Before seam, the runtime lived on `globalThis`:

```ts
// lib/runtime.ts
const g = globalThis as unknown as { __jobRuntime?: ManagedRuntime.ManagedRuntime<any, any> }
export const runtime = (g.__jobRuntime ??= ManagedRuntime.make(AppLayer))
```

and each route ran its own program on it, trusting the body:

```ts
// app/api/jobs/route.ts
export async function POST(req: NextRequest) {
  const body = await req.json()
  const program = Effect.gen(function*() {
    const jobPubSub = yield* JobPubSub
    const jobQueue = yield* JobQueue
    const job = new Job({ id: crypto.randomUUID(), type: body.type as Type, status: "queued", createdAt: new Date() })
    yield* jobPubSub.publish(job)
    yield* jobQueue.offer(job)
    return job
  })
  const job = await runtime.runPromise(program)
  return NextResponse.json(job)
}
```

With seam, `lib/app.ts` is the `Seam.make` call above. The route declares its body schema and gives each failure a status:

```ts
// app/api/jobs/route.ts
export const POST = App.route({ body: NewJob }, (_request, { body }) =>
  Effect.gen(function*() {
    const jobs = yield* Jobs
    return yield* jobs.submit(body.type).pipe(
      Effect.map((job) => Response.json(job, { status: 201 })),
      Effect.catchTag("QueueFull", (error) => Effect.succeed(Response.json(error, { status: 503 }))),
    )
  }))
```

What changed:

- The runtime has real types. A service missing from the layer is a compile error.
- Editing a service in `next dev` takes effect on the next request. The old runtime and its worker are disposed once idle.
- An unknown job type is a 400 with the schema issue, not a job with a bad type. A body over 1 MiB is a 413.
- A full queue is a 503 with a typed body, not unbounded growth.
- The page submits through a typed action and reads updates from a server-sent event stream on the same services.

The full port is in [`e2e/fixture`](https://github.com/rashedInt32/effect-seam/tree/main/e2e/fixture) on GitHub, with checks for every path.

## What seam handles

- **One runtime.** Built lazily, once per production server. In dev, the latest module evaluation wins and old runtimes drain before disposal.
- **The request.** `Seam.header`, `Seam.cookie` and friends work in any handler, with no props to thread. `Seam.setCookie` works in actions and routes, and the compiler rejects it in pages.
- **One load per render.** `Seam.cached` shares a lookup between a page, its layout and `generateMetadata`, like React's `cache`.
- **Work after the response.** `yield* Seam.after(effect)` runs analytics or audit logging once the response is sent, on the same services. Its failures are logged and reported, never shown.
- **Cache invalidation.** `Seam.revalidatePath` and `Seam.revalidateTag` work in actions and routes. `Seam.updateTag` and `Seam.refresh` work in actions only. The compiler enforces both.
- **Decoded input.** `params` and `searchParams` on pages, `input` on actions, `body` and `searchParams` on routes. A bad URL is a 404. Bad action input returns `InvalidInput` with up to 100 issues and their field paths. A bad route body or query answers 400 with the same `InvalidInput`.
- **Form messages people understand.** `Required`, `Must be at least 8 characters`, `Must be one of: free, pro`. Your own message always wins, and `messages` on `Seam.make` changes them all, for another language too.
- **Errors that show the place.** In `next dev`, any failure prints your file, the line, the code and the Effects that led there. seam's own messages link a page that explains them.
- **Typed action results.** Declared errors reach the browser as typed values. An undeclared error doesn't compile: list it, or hide it with `Effect.orDie`. Defects stay hidden behind Next's digest.
- **Type errors that name the mistake.** A missing service, a cookie write in a page or an unlisted action error ends in one line that says so, such as `seam: the app layer does not provide`.
- **Navigation as values.** `yield* Nav.redirect(url)`, `Nav.notFound`, `Nav.forbidden`, `Nav.unauthorized`. Finalizers run before Next.js navigates, and Next's own `redirect()` still works inside `Effect.tryPromise`.
- **Route failures.** Navigation becomes 307, 308, 404, 403 or 401. Other failures become a 500, logged with the full cause through your app's logger. A client that leaves stops a `GET`. A `POST` and the other writes run to their end, so none stops halfway.
- **One error format.** `Seam.make(AppLive, { errorResponse })` turns every failed route into your API's own `Response`: a guard's 401, a typed error, bad input, a crash. Faults are still logged and reported.
- **Tracing and error reports.** With a tracer in your layer, each entry point runs in a span, and routes and actions join the caller's `traceparent`. Logs carry `seam.entry`, and a failed route is logged by name: `seam: route failed: POST /api/jobs/[id]`. `Seam.ErrorReporter` gets each failure nobody handled, with the request and route pattern for a route, and so does Effect's own `ErrorReporter`.
- **Workers that die.** A queue worker you start in the layer with `Effect.forkScoped` is logged and reported when it dies.
- **New Next.js apps.** `create-next-app` turns Cache Components on. Effect's logs, spans and `HttpClient` work there with no setup, and `DateTime.now` is the time of the request.
- **HttpApi.** `App.api` serves an Effect `HttpApi` from a catch-all route, on the same services. Client components call it through Effect's `HttpApiClient`, from the same definition.
- **Server-sent events.** `Seam.sse(jobs.subscribe, Job)` streams one JSON event per value. `Sse.listen` from `effect-seam/client` decodes them in the browser with the same schema.
- **Guards.** `App.with(CurrentUser, guard)` returns an app whose every page, layout, action and route runs the guard first. It provides the signed-in user or redirects, before any input is read.
- **Caching headers.** `Seam.cacheControl({ visibility: "public", maxAge: "1 minute" })` builds a `Cache-Control` value. Visibility is required, and ages are Effect durations, never bare numbers.
- **Boot and shutdown.** `App.ready()` builds the layer at boot, so a service that can't start fails the server, not the first request. `App.dispose({ timeout: "10 seconds" })` waits for open work, up to the timeout, then runs your layer's finalizers. Call `dispose` from a signal handler in `instrumentation.ts` under `NEXT_MANUAL_SIG_HANDLE`.
- **Tests without Next.** `Seam.testLayer` stands in for the request in service tests. `SeamTest` from `effect-seam/testing` calls a page, action or route export with a fake request and returns navigation as a value.

## Things to know

- **Static pages build the layer during `next build`.** A page that reads no request data is prerendered, which runs its Effect. If it needs something that exists only at runtime, such as a database, read it in an `App.component` that starts with `yield* Seam.connection`, inside `<Suspense>`.
- **`Nav.forbidden` and `Nav.unauthorized`** need `experimental: { authInterrupts: true }` in `next.config`.
- **Recover with `catchTag`.** A catch-all `Effect.catch` also catches navigation. Re-fail values where `Nav.isNavigation(error)` holds.
- **`"use server"` files export only actions.** Next.js registers every export there as an action, so keep schemas and programs in `lib/`.
- **Form fields browsers send in their own way.** Use `Form.File` for files, not `Schema.File`. Use `Form.Checkbox` for checkboxes and `Form.Optional(schema)` for fields the user may leave empty.
- **Client components import `effect-seam/client`.** The main entry is server code.
- **Two apps in one process** each need a key: `Seam.make(AdminLive, { key: "admin" })`.

## Testing

Test the programs your entry points call. `Seam.testLayer` stands in for the request, and vitest needs no extra config:

```ts
it.effect("greets the caller", () =>
  Effect.gen(function*() {
    expect(yield* greeting).toBe("hello ada")
  }).pipe(Effect.provide(Seam.testLayer({ headers: { "x-who": "ada" } }))))
```

## For coding agents

The package ships an agent skill, shaped like the `effect` skill, in `skills/effect-seam`. Link it into your agent's skills folder:

```sh
mkdir -p .claude/skills
ln -s ../../node_modules/effect-seam/skills/effect-seam .claude/skills/effect-seam
```

## Status

seam 0.8 targets the App Router on the Node runtime. I test it with Next.js 16.5.3, React 19.3.1, Effect 4.2.3 and TypeScript 7.0.2, under Turbopack and webpack, in dev and production. One test app is set up as `create-next-app` does it, another check follows the Getting started page word for word, and a third fills in forms in Chrome. The Pages Router and the edge runtime are untested.

In a production build, seam adds about 0.03 ms per request over a hand-wired `runtime.runPromise`.

## Development

```sh
npm run typecheck   # tsc, strict
npm test            # unit tests
npm run test:e2e    # real next dev, next dev --webpack, next build + next start. The forms part needs Chrome
npm run test:pack   # packs seam, installs it into a clean app, builds, benchmarks
npm run build       # dist/
npm run docs:dev    # the docs site, after npm install --prefix docs
```

## Credits

[`@mcrovero/effect-nextjs`](https://github.com/mcrovero/effect-nextjs) showed what an Effect adapter for Next.js can look like on Effect 3. seam is a separate design for Effect 4 and shares no code with it.

## Other options

Two other libraries bring Effect 4 to Next.js, each with its own focus:

- [`@prb/effect-next`](https://github.com/PaulRBerg/prb-effect/tree/main/next) wraps route handlers and server actions, and adds middleware, caching helpers and client hooks.
- [`rpc-effect`](https://github.com/rpc-effect/rpc-effect) gives you tRPC-style calls on Effect RPC, with TanStack Query.

## License

MIT
