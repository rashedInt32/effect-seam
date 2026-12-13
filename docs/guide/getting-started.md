# Getting started

This page takes you from an existing Next.js app to a working seam page in four steps.

## 1. Install

```sh
npm install effect-seam effect
```

You need:

- Node.js 20.9 or later
- `effect` 4.2 or a later 4.x
- `next` 16.5 or a later 16.x, with the App Router
- `react` 19.2 or a later 19.x

## 2. Write a service

Services are plain Effect. The examples in these docs use one small app: a job queue.

First the data. Schemas and errors live in their own file, so client components can import them too:

<<< @/snippets/lib/jobs/schema.ts

Then the service. It keeps jobs in memory and runs a worker in the background. Skim it for now. Later pages come back to it.

<<< @/snippets/lib/jobs/index.ts

## 3. Create the app

Call `Seam.make` once, with a layer that provides every service. Put it in a module that every entry point imports.

<<< @/snippets/lib/app.ts

`SessionsLive` is a small session service. [Headers and cookies](./request#request-data-in-services) shows it.

The layer builds lazily, on the first request that needs it. You never call `ManagedRuntime.make` or `runPromise` yourself.

## 4. Write a page

<<< @/snippets/pages/jobs-page.tsx

Run `next dev` and open `/jobs`. That's it. The page is an Effect, and `Jobs` comes from your layer.

## When something fails

If the page's Effect fails or dies, seam throws the error to Next.js, which renders the nearest `error.tsx`:

<<< @/snippets/pages/jobs-error.tsx

- In development, you see the real message, in `error.tsx` and in Next's overlay.
- In production, the browser gets a generic message and a `digest`. The full error stays in the server log.
- `Nav.redirect` and `Nav.notFound` navigate instead of failing.

[Redirects and errors](./errors) shows how to catch an error in the page, and what actions and routes return.

## Every entry point is one call

| Next.js file | What you export |
| --- | --- |
| `page.tsx` | `export default App.page(...)` |
| `layout.tsx` | `export default App.layout(...)` |
| an async server component | `export const Jobs = App.component(...)` |
| a `"use server"` file | `export const save = App.action(...)` |
| `route.ts` | `export const POST = App.route(...)` |
| `app/api/[...path]/route.ts` | `export const { GET, POST } = App.api(ApiRoutes)` |
| `generateMetadata` and friends | `export const generateMetadata = App.fn(...)` |
| scripts and one-off server code | `await App.run(effect)` |

A handler is an Effect, or a function from props to an Effect. `Effect.fn("Name")(function*(props) { ... })` fits directly.

## Optional: next.config

`Nav.forbidden` and `Nav.unauthorized` need one Next.js flag. Skip this if you don't use them.

```js
// next.config.mjs
export default { experimental: { authInterrupts: true } }
```

## Next steps

- [How it works](./how-it-works) explains the model in five minutes.
- [Server actions](./actions) shows typed forms.
- [Coding agents](./agent-skill) sets up the skill for Claude Code and similar tools.
