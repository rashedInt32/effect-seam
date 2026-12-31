# Getting started

This page takes you from a Next.js app to a page and a form that run on Effect. It is four small files. They work in a new `create-next-app` project and in an app you already have.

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

A service is plain Effect. Nothing here knows about Next.js.

<<< @/snippets/start/lib/todos.ts

## 3. Create the app

Call `Seam.make` once, with a layer that provides your services. Every page, action and route imports `App` from this file.

<<< @/snippets/start/lib/app.ts

The layer builds on the first request that needs it. You never call `ManagedRuntime.make` or `runPromise` yourself.

## 4. Write a page and an action

<<< @/snippets/start/app/todos/page.tsx

<<< @/snippets/start/app/todos/actions.ts

Run `npm run dev`, open `/todos`, and add one.

- `yield* Todos` gets the service from your layer. If the layer doesn't provide it, the file doesn't compile.
- `Seam.connection` waits for a real request. Next.js builds the rest of the page ahead of time and fills in the list. [Static or dynamic](./pages#static-or-dynamic) explains when you need it.
- The form works before JavaScript loads. [Server actions](./actions) shows typed errors and messages beside each field.

The rest of these docs use a bigger example, a job queue with a background worker.

## When something fails

If the page's Effect fails or dies, seam throws the error to Next.js, which renders the nearest `error.tsx`:

- In development, you see the real message, in `error.tsx` and in Next's overlay.
- In production, the browser gets a generic message and a `digest`. The full error stays in the server log.
- `Nav.redirect` and `Nav.notFound` navigate instead of failing.

[Redirects and errors](./errors) shows an `error.tsx`, how to catch an error in the page, and what actions and routes return.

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
