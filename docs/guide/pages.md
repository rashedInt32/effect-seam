# Pages and layouts

## A page

`App.page` returns the default export for `page.tsx`. Give it options first if you want decoded params.

<<< @/snippets/pages/job-page.tsx

- `params` arrives decoded. `params.id` is a `string` because the schema says so.
- `jobs.find` can fail with `JobNotFound`. `catchTag` turns that into a 404.
- `generateMetadata` uses `App.fn`. More on that [below](#metadata-and-other-server-exports).

A page with no options takes the handler alone:

<<< @/snippets/pages/jobs-page.tsx

With no options, `params` and `searchParams` are both `undefined`, and seam never awaits them.

## Params and search params

Next.js gives you strings. Your schema decodes from that string form.

- `Schema.Int` accepts `"42"` and gives you `42`.
- `Schema.Literals(["open", "closed"])` accepts either word.
- Params are percent-decoded first, so `/files/a%20b` gives you `a b`. Next.js itself passes a page and a layout `a%20b`, and passes `generateMetadata` and routes `a b`. Don't call `decodeURIComponent` on them yourself.
- A catch-all segment `[...slug]` decodes with `Schema.Array(Schema.String)`.
- An array query key takes one value or many. `?tag=a` and `?tag=a&tag=b` both decode with `Schema.Array(Schema.String)`.
- Mark optional query keys with `Schema.optional`.
- Without a `params` schema, the handler gets `params: undefined`. seam never awaits params it wasn't asked for, so the page can still prerender.
- A value that fails its schema renders the nearest `not-found.tsx`. A bad URL is a 404, never a crash.
- In dev, seam logs the schema issue as a warning before the 404. A schema that doesn't fit the route shows up there.

<<< @/snippets/pages/search-page.tsx

Declaring `searchParams` makes the page dynamic.

## Layouts

`App.layout` has the same shape. Its options are `params` and `slots`, and the props carry `children`.

<<< @/snippets/pages/app-layout.tsx

The layout runs behind the `SignedIn` guard, so it always has a user. Its pages need the guard too. Next.js doesn't re-run a layout on every navigation, and a layout doesn't stop its pages from rendering. So export each page under `(signed-in)` from `SignedIn` as well. [Guards and sign-in](./guards) shows how.

### Parallel routes

A layout with `@team` and `@analytics` folders gets each slot as a prop. List the slot names in `slots`:

<<< @/snippets/pages/dashboard-layout.tsx

Each slot is typed as a `ReactNode`. A slot you don't list never reaches the handler.

## Components

`App.component` makes an async server component. It runs with the same services and request reads as a page. Render it from any server component:

<<< @/snippets/pages/recent-jobs.tsx

- The handler takes the component's props. A component with no props takes a plain Effect.
- `Nav.notFound` and the other `Nav` values work as they do in a page.
- Wrap it in `<Suspense>` to stream it after the rest of the page.

## Sharing a load across the render

A page and its `generateMetadata` often need the same record. `Seam.cached` runs each lookup once per request, and every caller in the render shares the result:

<<< @/snippets/pages/cached-job.tsx

- It works across pages, layouts, `App.component` and `App.fn` in one render. A failure, such as `Nav.notFound`, is shared too.
- It is built on React's `cache`. In actions, route handlers and tests, each call runs.
- Arguments match like React's: strings and numbers by value, objects by identity.

## Static or dynamic

A page that reads no request data and declares no `searchParams` is static. `next build` prerenders it once.

Prerendering runs the Effect. So the app layer builds inside `next build`, and the page shows what the services held at that moment.

Add `export const dynamic = "force-dynamic"` when either is true:

- the page shows data that changes at runtime, such as service state or database rows,
- the layer needs something that exists only at runtime, such as a database connection or a secret.

A page that reads a header or a cookie is dynamic already.

### With Cache Components

Under `cacheComponents: true` in `next.config`, Next.js doesn't allow `export const dynamic`. Two changes make seam work there:

1. **Merge `Seam.prerenderClock` into the app layer.** Effect reads the time for every span and log line. Next.js fails a prerender that reads `Date.now()`, so a page using `Effect.fn("name")` or `Effect.log` would fail `next build`.
2. **Start dynamic work with `yield* Seam.connection`.** It waits for a real request, like Next's `connection()`. Put it in a component inside `<Suspense>`, so the rest of the page still prerenders.

```ts
export const App = Seam.make(Layer.mergeAll(AppLive, Seam.prerenderClock))
```

<<< @/snippets/pages/live-clock.tsx

With `Seam.prerenderClock`, Next.js no longer flags your own reads of the time either. Read the time after `Seam.connection` when it must be fresh.

## Metadata and other server exports

`App.fn` wraps any async server export, such as `generateMetadata`, an image route or `generateStaticParams`.

Give it a `params` schema, and it decodes the props Next.js passes, like a page does:

```tsx
export const generateMetadata = App.fn(
  { params: Schema.Struct({ id: Schema.String }) },
  Effect.fn("JobMetadata")(function*({ params }) {
    const metadata: Metadata = { title: `Job ${params.id}` }
    return metadata
  }),
)
```

- `searchParams` works too. Each is awaited only when you declare it.
- A param that fails its schema renders `not-found`.
- Other arguments pass through, such as `generateMetadata`'s `parent`.

Without options, `App.fn` passes the raw arguments through. Use that for `generateStaticParams` and any other export.

`generateStaticParams` runs during `next build`, so wrapping it builds the layer there too.

## When a page fails

- `Nav.*` navigates: redirect, 404, 403 or 401.
- Any other failure throws to the nearest `error.tsx`.

See [Redirects and errors](./errors) for what users see and how to recover.
