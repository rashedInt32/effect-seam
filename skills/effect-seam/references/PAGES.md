# Pages and layouts

## A page

```tsx
// app/jobs/[id]/page.tsx
import { Effect, Schema } from "effect"
import { App } from "@/lib/app"
import { Jobs } from "@/lib/jobs"

export default App.page(
  { params: Schema.Struct({ id: Schema.String }) },
  Effect.fn("JobPage")(function*({ params }) {
    const jobs = yield* Jobs
    const job = yield* jobs.find(params.id)
    return <h1>{job.type}</h1>
  }),
)
```

With no options, pass the handler alone. `params` and `searchParams` are then both `undefined`, and seam never awaits them.

```tsx
export default App.page(Effect.gen(function*() {
  const jobs = yield* Jobs
  const recent = yield* jobs.recent
  return <JobList jobs={recent} />
}))
```

## Params and search params

- Both arrive as strings. The schema decodes from that string form, so `Schema.Int` accepts `"42"` and `Schema.Literals(["open", "closed"])` accepts either word.
- Params are percent-decoded first, so `/files/a%20b` gives `a b`, as `generateMetadata` and routes get. Never call `decodeURIComponent` on them.
- A catch-all segment `[...slug]` decodes with `Schema.Array(Schema.String)`.
- An array query key takes one value or many: `?tag=a` decodes with `Schema.Array(Schema.String)` too.
- A repeated key, `?q=a&q=b`, is a list, so `Schema.String` refuses it and the page is a 404. Use `Schema.Array(Schema.String)` where a key may repeat.
- Mark optional query keys with `Schema.optional`.
- Without a `params` schema, pages and layouts get `params: undefined`. seam awaits params only when a schema asks for them, which keeps a static shell prerenderable.
- A value that fails its schema renders the nearest `not-found`. Bad URLs are a 404, never a crash.
- In dev, seam logs the schema issue as a warning before that 404. Check the server log when a page 404s for no clear reason.
- Declaring `searchParams` makes the page dynamic.

```tsx
export default App.page(
  {
    params: Schema.Struct({ id: Schema.Int }),
    searchParams: Schema.Struct({ tab: Schema.optional(Schema.Literals(["log", "files"])) }),
  },
  Effect.fn("RunPage")(function*({ params, searchParams }) {
    const runs = yield* Runs
    const run = yield* runs.find(params.id)
    return <RunView run={run} tab={searchParams.tab ?? "log"} />
  }),
)
```

## Layouts

`App.layout` takes the same shape. Its options are `params` and `slots`, and the props carry `children`. For parallel routes, list the `@folder` names in `slots`, without the `@`, and each arrives as a `ReactNode` prop: `App.layout({ slots: ["team"] }, ({ children, team }) => ...)`.

```tsx
// app/(signed-in)/layout.tsx
export default SignedIn.layout(Effect.fn("SignedInLayout")(function*({ children }) {
  const user = yield* CurrentUser
  return <Shell user={user}>{children}</Shell>
}))
```

## Guards

A sign-in check in a layout doesn't protect its pages: Next.js doesn't re-run a layout on every navigation, and a layout doesn't stop its pages from rendering. Put the check on an app instead. `App.with(Service, guard)` returns an app whose every page, layout, component, action and route runs `guard` first and provides its value as `Service`:

```tsx
// lib/guards.ts
export class CurrentUser extends Context.Service<CurrentUser, User>()("app/CurrentUser") {}
export const SignedIn = App.with(CurrentUser, Effect.flatMap(Sessions, (sessions) => sessions.current).pipe(
  Effect.catchTag("Unauthenticated", () => Nav.redirect("/login")),
))

// app/(signed-in)/account/page.tsx
export default SignedIn.page(Effect.fn("AccountPage")(function*() {
  const user = yield* CurrentUser
  return <h1>{user.name}</h1>
}))
```

- A guard fails only with a `Nav` navigation: `Nav.redirect("/login")` for pages and actions, `Nav.unauthorized` for routes. Catch any other error, or hide it with `Effect.orDie`. Anything else is a `seam:` type error.
- With Cache Components on, a page that redirected can redirect once more after the visitor signed in and comes back by a link, a Next.js bug (vercel/next.js#92767). There, make the page with `App.page`, read the user, and return the sign-in form in place of the page when there is none. Keep `SignedIn` for its actions and routes.
- It runs before params, the query, a route body or action input are read, and a guard that dies stops the handler.
- `SignedIn.with(check)` chains a second guard, such as an admin check, that can read `CurrentUser`.
- Export every page, layout, action, route and `generateMetadata` of a signed-in section from the guarded app: `SignedIn.fn(...)`, not `App.fn(...)`. Next can render metadata before the page, so an unguarded one can leak a private title. One exported from `App` has no guard, and the types can't tell.
- A guard checks who is calling. The handler still checks that the user may touch the record it asked for.
- A guarded app has no `api`. An `HttpApi` uses its own middleware.
- A guarded app has no `ready` or `dispose`. It shares the base app's runtime, so call them on the base app.

## Components

`App.component` makes an async server component with page semantics. Render it from any server component, like `<RecentJobs limit={5} />`:

```tsx
export const RecentJobs = App.component(
  Effect.fn("RecentJobs")(function*(props: { readonly limit: number }) {
    const jobs = yield* Jobs
    const recent = yield* jobs.recent
    return <ul>{recent.slice(0, props.limit).map((job) => <li key={job.id}>{job.type}</li>)}</ul>
  }),
)
```

A component with no props takes a plain Effect. Wrap it in `<Suspense>` to stream it.

## One load per render

When a page, its layout or its `generateMetadata` need the same record, wrap the lookup in `Seam.cached`:

```tsx
const findJob = Seam.cached((id: string) =>
  Effect.gen(function*() {
    const jobs = yield* Jobs
    return yield* jobs.find(id)
  }).pipe(Effect.catchTag("JobNotFound", () => Nav.notFound))
)

export default App.page({ params: Params }, ({ params }) =>
  Effect.map(findJob(params.id), (job) => <h1>{job.type}</h1>))

export const generateMetadata = App.fn({ params: Params }, ({ params }) =>
  Effect.map(findJob(params.id), (job) => ({ title: job.type })))
```

- Each set of arguments runs once per render. Callers share the result, and a failure too.
- It is React's `cache` underneath, so it memoizes only during a server render. In actions, routes and tests every call runs.
- Arguments match by value for primitives and by identity for objects. Pass ids, not fresh objects.

## Static or dynamic

A page that reads no request data and declares no `searchParams` is static: `next build` prerenders it once. Prerendering runs the Effect, so the app layer builds inside `next build`, and the page shows what the services held at that moment.

For data that changes at runtime, or a layer that needs something only a running server has, wait for a request first:

```tsx
const JobList = App.component(Effect.gen(function*() {
  yield* Seam.connection
  const jobs = yield* Jobs
  const recent = yield* jobs.recent
  return <ul>{recent.map((job) => <li key={job.id}>{job.type}</li>)}</ul>
}))

export default App.page(Effect.sync(() => <Suspense fallback={<p>Loading</p>}><JobList /></Suspense>))
```

- Put the read in an `App.component`, start it with `yield* Seam.connection`, and render it inside `<Suspense>`. The rest of the page still prerenders.
- This works with Cache Components on or off. New apps turn them on, and there `export const dynamic = "force-dynamic"` fails the build.
- A header or a cookie waits for a request by itself. So do `DateTime.now` and `Clock.currentTimeMillis` with Cache Components on. They need the `<Suspense>` too.
- Logs, spans, log spans, metrics, schedules and `HttpClient`'s trace headers never make a page wait. `CircuitBreaker` does, since it reads the time as a program would. Leave `Seam.prerenderClock` out unless a static page needs such a part of Effect: with it, `DateTime.now` on a static page is the time of the build. A page or a GET route that reads no request data stays static, with a tracer or without.
- `next build` fails with "uncached or runtime data" when one of these sits outside `<Suspense>`.

## Metadata and other server exports

`App.fn` wraps any async server export with page semantics. Give it a `params` or `searchParams` schema, and it decodes Next's props like a page: awaited only when declared, a bad param renders `not-found`, and other arguments such as `parent` pass through. Use it for `generateMetadata` and image routes.

```tsx
import type { Metadata } from "next"

export const generateMetadata = App.fn(
  { params: Schema.Struct({ id: Schema.String }) },
  Effect.fn("JobMetadata")(function*({ params }) {
    const jobs = yield* Jobs
    const job = yield* jobs.find(params.id)
    const metadata: Metadata = { title: `Job ${job.id}` }
    return metadata
  }),
)
```

Without options, `App.fn(handler)` passes the raw arguments through, as for `generateStaticParams`.

`generateStaticParams` runs during `next build`, so wrapping it builds the layer there too.

## Failures

A typed failure in a page or layout throws to the nearest `error.tsx`. See [ERRORS.md](ERRORS.md) for what users see and how to recover.
