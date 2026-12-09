# Pages and layouts

## A page

`App.page` returns the default export for `page.tsx`. Give it options first if you want decoded params.

<<< @/snippets/pages/job-page.tsx

- `params` arrives decoded. `params.id` is a `string` because the schema says so.
- `jobs.find` can fail with `JobNotFound`. `catchTag` turns that into a 404.
- `generateMetadata` uses `App.fn`. More on that [below](#metadata-and-other-server-exports).

A page with no options takes the handler alone:

<<< @/snippets/pages/jobs-page.tsx

With no options, `params` is the raw record from Next.js and `searchParams` is `undefined`.

## Params and search params

Next.js gives you strings. Your schema decodes from that string form.

- `Schema.Int` accepts `"42"` and gives you `42`.
- `Schema.Literals(["open", "closed"])` accepts either word.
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

This layout guards every page under `app/(signed-in)/`. A visitor without a session goes to `/login`.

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

## Static or dynamic

A page that reads no request data and declares no `searchParams` is static. `next build` prerenders it once.

Prerendering runs the Effect. So the app layer builds inside `next build`, and the page shows what the services held at that moment.

Add `export const dynamic = "force-dynamic"` when either is true:

- the page shows data that changes at runtime, such as service state or database rows,
- the layer needs something that exists only at runtime, such as a database connection or a secret.

A page that reads a header or a cookie is dynamic already.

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
