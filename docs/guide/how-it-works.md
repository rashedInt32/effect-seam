# How it works

seam does four jobs. Once you know them, the rest of the docs are details.

## 1. It owns the runtime

`Seam.make(layer)` registers your layer and returns `App`. It doesn't build anything yet.

- The first request that needs a service builds the layer. `App.ready()` builds it at boot instead.
- In production, that one runtime serves the process until it stops.
- In `next dev`, each edit to a service installs a fresh runtime. New requests use it. The old one finishes its open requests, then disposes, which runs its finalizers.

You never pin a runtime on `globalThis` or call `runPromise`. [The app runtime](./runtime) has the full lifecycle.

## 2. It provides the request

Every handler can read the request with `Seam.header`, `Seam.headers`, `Seam.cookie` and `Seam.cookies`. Nothing is passed through props.

Actions and route handlers can also write cookies with `Seam.setCookie` and `Seam.deleteCookie`. A page can't, because Next.js forbids it while rendering. seam turns that rule into a type error.

| Entry point | App services | Read the request | Write cookies |
| --- | --- | --- | --- |
| page, layout, `App.component`, `App.fn`, `App.run` | yes | yes | no |
| action | yes | yes | yes |
| route handler | yes | yes | yes |
| `App.api` handlers | yes | through `HttpServerRequest` | through the response |

## 3. It decodes input at the edge

Input from the outside world goes through a `Schema` before your code sees it.

- Page and route `params` decode from their string form. A bad value is a 404.
- Page `searchParams` decode the same way.
- Route `searchParams` and `body` decode too. A bad value answers 400 with `InvalidInput`.
- Action `input` decodes from data or `FormData`. A bad value returns `InvalidInput` with up to 100 issues and their field paths, or only the first for input of more than 1,000 values.

Your handler gets typed values only. It never casts.

## 4. It maps failures

An Effect can fail. seam hands each failure to Next.js in the form Next.js expects.

- `Nav.redirect`, `Nav.notFound` and friends become real Next.js navigation.
- Errors you list on an action reach the browser as typed values.
- Anything else goes to the nearest `error.tsx`, or becomes a 500 in a route. Production hides the message behind a digest.

Finalizers run before Next.js navigates, so a redirect never skips cleanup. [Redirects and errors](./errors) has the full table.

## What a handler looks like

A handler is an Effect, or a function from props to an Effect:

```ts
// a plain Effect
App.page(Effect.gen(function*() { /* ... */ }))

// a function from props, with a span name for tracing
App.page(options, Effect.fn("JobPage")(function*({ params }) { /* ... */ }))
```

The compiler checks what the handler needs. A service your layer doesn't provide is a type error. So is a cookie write in a page.
