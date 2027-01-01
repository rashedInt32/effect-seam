---
name: effect-seam
description: |
  Writing Next.js App Router code as Effect v4 programs with seam (`effect-seam`). Use when code imports `effect-seam`, or when wiring Effect into Next.js pages, layouts, server actions, route handlers or an HttpApi.
license: MIT
compatibility: seam 0.7 with Effect 4.2+ (4.x), Next.js 16.5+ (16.x, App Router, Node runtime) and React 19.2+ (19.x).
---

# seam

seam runs every Next.js entry point as an Effect on one app runtime. You write the Effect. seam builds the layer, provides the request, decodes input, and turns each failure into what Next.js expects.

This skill covers the boundary with Next.js. Use the `effect` skill for services, layers, schemas and streams.

## Setup

Done when every entry point imports `App` from one module.

```ts
// lib/notes.ts: a service, as the effect skill describes
import { Context, Effect, Layer, Ref } from "effect"

export class Notes extends Context.Service<Notes, {
  readonly list: Effect.Effect<ReadonlyArray<string>>
  readonly add: (text: string) => Effect.Effect<void>
}>()("app/Notes") {}

export const NotesLive = Layer.effect(
  Notes,
  Effect.gen(function*() {
    const notes = yield* Ref.make<ReadonlyArray<string>>([])
    return Notes.of({
      list: Ref.get(notes),
      add: (text) => Ref.update(notes, (all) => [...all, text]),
    })
  }),
)
```

```ts
// lib/app.ts
import { Seam } from "effect-seam"
import { Layer } from "effect"
import { MailerLive } from "./mailer"
import { NotesLive } from "./notes"

export const App = Seam.make(Layer.mergeAll(NotesLive, MailerLive))
```

The layer is fully provided (`Layer<R, E, never>`). It builds on first use, once per production server. In `next dev`, an edit to a service swaps in a fresh runtime and disposes the old one once idle.

## Entry points

| Next.js file | Export | Handler may use |
| --- | --- | --- |
| `page.tsx` | `export default App.page(...)` | app services, request reads |
| `layout.tsx` | `export default App.layout(...)` | app services, request reads |
| an async server component | `export const Jobs = App.component(...)` | app services, request reads |
| `"use server"` file | `export const x = App.action(...)` | the above, plus cookie writes |
| `route.ts` | `export const GET = App.route(...)` | the above, plus cookie writes |
| `app/api/[...path]/route.ts` | `export const { GET, POST } = App.api(ApiLayer)` | app services |
| `generateMetadata` and other server exports | `App.fn(...)` | app services, request reads |
| scripts, one-off server code | `await App.run(effect)` | app services, request reads |
| any of the above, for signed-in users | `SignedIn.page(...)`, where `SignedIn = App.with(CurrentUser, guard)` | the same, plus `CurrentUser` |

The compiler enforces the last column. A cookie write in a page is a type error, and so is a service the app layer does not provide.

A handler is an Effect, or a function from props to an Effect. `Effect.fn("Name")(function*(props) { ... })` fits directly.

## Defaults

- Keep entry points thin: decode, read the request, call a service, return JSX or a `Response`. Business rules live in services.
- Decode every input where it enters: `params` and `searchParams` options on pages, `input` on actions, `params`, `searchParams` and `body` on routes.
- Model expected failures as `Schema.TaggedError`. List the ones the browser should see in the action's `errors`, and `Effect.orDie` the rest. An unlisted action error doesn't compile.
- Run a promise that rejects only when something is broken, such as a database query, with `Effect.promise`. The rejection is a defect: a page throws the original error, a route answers 500, and nobody unwraps it. Use `Effect.tryPromise` only where you recover. See ERRORS.md.
- When an API answers errors in its own shape, set `errorResponse` once on `Seam.make`, not a `catchTag` per route. See ROUTES.md.
- A type error whose last line starts with `seam:` names the mistake: a service missing from the app layer, a cookie or cache write outside an action or route, or an unlisted action error.
- Guard signed-in pages, actions and routes with a guarded app from `App.with`, never with a check in a layout. See PAGES.md.
- Navigate with `yield* Nav.redirect(url)`, `Nav.notFound`, `Nav.forbidden` or `Nav.unauthorized`. They are typed failures that return `never`.
- A page that reads no request data is prerendered once by `next build`. Read live data, such as service state or database rows, in an `App.component` that starts with `yield* Seam.connection`, inside `<Suspense>`. It works in every app. `export const dynamic = "force-dynamic"` is an error in a new one. See PAGES.md.
- Share a lookup between a page, its layout and `generateMetadata` with `Seam.cached`.
- Name every step with `Effect.fn("Service.method")`. In `next dev` seam prints a failure with the user's file, line and code, and one line for each named step. A plain `Effect.gen` has no name to show.
- A message that starts with `seam:` links its section on the docs page Messages from seam. Read it before changing code.
- Recover with `Effect.catchTag("Tag", ...)`, never with `instanceof`: Next loads an error's class twice in production, so `instanceof` can be false there while unit tests pass. A catch-all recovery re-fails any value where `Nav.isNavigation(error)` holds.
- Read the request with `Seam.header`, `Seam.headers`, `Seam.cookie` and `Seam.cookies`. Write cookies with `Seam.setCookie` and `Seam.deleteCookie`.
- Keep the app layer to services most entry points use. Every page imports it, so a service whose imports reach a client component, as auth and plugin modules often do, ships that component to every page. See RUNTIME.md.
- Start long-lived work (workers, subscriptions, pools) inside the layer with `Effect.forkScoped` or `Effect.acquireRelease`, so a dev reload disposes it. Fork a worker last in its layer: seam reports one that dies as entry `"background"`. In production, finalizers run only through `App.dispose()`, for example from a `SIGTERM` handler in `instrumentation.ts`.
- Write a form with `useActionForm(action)`, never with `useActionState` or `useState` per field: it keeps the text after a failure, and works with plain HTML, shadcn, Radix and Base UI. Blame a field from server code with `return yield* Form.invalid({ email: "Already taken" })`. See ACTIONS.md.
- Client components import from `effect-seam/client`: `useActionForm`, `ActionResult`, `Form` and `Sse`. The main entry is server code.
- A `"use server"` file exports only `App.action(...)` results. Next.js registers every export there as an action, so schemas, errors and programs live in `lib/`.

## Branches

Read every reference that matches the task before writing code:

- Pages, layouts, params, search params, metadata, static or dynamic rendering, guards and sign-in: [references/PAGES.md](references/PAGES.md)
- Server actions, forms, `useActionForm`, `Form.invalid`, field errors: [references/ACTIONS.md](references/ACTIONS.md)
- Route handlers, request bodies, streaming and SSE, `App.api` with HttpApi: [references/ROUTES.md](references/ROUTES.md)
- Redirects, 404, 403, 401, error handling, what users see, tracing and error reports: [references/ERRORS.md](references/ERRORS.md)
- Layer lifecycle, dev reloads, build-time construction, background work, several apps: [references/RUNTIME.md](references/RUNTIME.md)
- Unit tests for code that reads the request, and for pages, actions and routes with `effect-seam/testing`: [references/TESTING.md](references/TESTING.md)

## Next.js itself

Next.js 16 ships its docs in `node_modules/next/dist/docs/`. Read the guide there for file conventions, config and caching.

## Scope of 0.7

seam 0.7 targets the App Router on the Node runtime. The Pages Router and the edge runtime are untested. Cache Components (`cacheComponents: true`), which new apps turn on, are tested in production and in dev: see PAGES.md.
