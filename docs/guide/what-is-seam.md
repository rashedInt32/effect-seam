# What is seam?

seam is a small adapter between Effect v4 and the Next.js App Router.

You write each page, layout, server action and route handler as an Effect. seam runs it on one app runtime, built from your layer. It hands Next.js back exactly what Next.js expects: JSX, a `Response`, a redirect, or a 404.

## Who it is for

seam is for you if you already use Effect, or plan to, on the server side of a Next.js app.

If you don't use Effect, seam adds nothing. Plain Next.js is simpler.

## What you get when you install it

- One package, `effect-seam`. It has no dependencies of its own.
- `effect`, `next` and `react` are peers. You already have them.
- It drops into an existing Next.js 16 app. You don't need a new project or a custom server.
- You adopt it one file at a time. A seam page and a plain page can sit side by side.

## What it does for you

Every app that mixes Effect and Next.js grows the same hand wiring. seam replaces it.

| Without seam | With seam |
| --- | --- |
| A `ManagedRuntime` pinned on `globalThis`, typed `any` | `Seam.make(layer)`, fully typed |
| `runtime.runPromise(...)` in every handler | `App.page(...)`, `App.action(...)`, `App.route(...)` |
| `await req.json()` cast to a type | Input decoded with your `Schema` |
| A broad `catch` that swallows `redirect()` | `yield* Nav.redirect(url)` as a typed failure |
| `headers()` and `cookies()` threaded through props | `yield* Seam.header("x-id")` anywhere |
| Old runtimes leaking on every dev edit | Old runtimes drain, then dispose |

[Side by side](./side-by-side) builds one feature three ways: Next.js alone, Effect wired by hand, and seam.

## What it does not do

- It is not a router. Next.js still owns files, routing, caching and rendering.
- It is not a framework. Services, layers and schemas are plain Effect.
- It does not touch the browser, except for a small client entry for action results.

Ready? Go to [Getting started](./getting-started).
