# Next.js, Effect and seam side by side

This page builds one feature three ways:

1. Next.js alone.
2. Next.js with Effect, wired by hand.
3. Next.js with Effect, through seam.

The feature is a job page and a form that submits a job.

- The page sends a visitor without a session to `/login`. It answers 404 for an unknown job.
- The form action checks its input, queues the job, and tells the form when the queue is full.

Every sample on this page compiles.

## 1. Next.js alone

The data layer is plain async functions:

<<< @/snippets/lib/db.ts

The page reads the cookie, then calls `redirect()` or `notFound()`:

<<< @/snippets/compare/next-page.tsx

The action checks each field, then returns a state type you write yourself:

<<< @/snippets/compare/next-actions.ts

This is the simplest of the three, and for many apps it is all you need.

As the app grows, a few things need more care. Each action checks its input by hand, and each form state type must match those checks. Errors are classes you catch with `instanceof`, and the compiler doesn't track which ones a call can throw.

## 2. Next.js and Effect, wired by hand

The services are Effect now. `Jobs` is the same service as in [Getting started](./getting-started#_2-write-a-service).

The runtime lives on `globalThis`, so dev reloads don't build a new one each time:

<<< @/snippets/lib/runtime.ts

The layer builds once and can't see a request. So the session service takes the token as an argument:

<<< @/snippets/lib/token-sessions.ts

The page reads the cookie, runs the Effect, then maps each failure to a Next.js call:

<<< @/snippets/compare/effect-page.tsx

The action needs a second schema for the form's strings, and a state type:

<<< @/snippets/compare/effect-actions.ts

You get typed errors and schemas. You also write and keep this by hand:

- The runtime on `globalThis`. After you edit a service in `next dev`, the old runtime keeps serving until you restart.
- `runtime.runPromise` and `Effect.result` around every handler, then an `if` for each error.
- `redirect()` and `notFound()` outside the Effect, because a catch-all inside it would swallow them.
- The cookie, read in every page and passed down.
- A form schema next to each input schema, and a state type for each form.

## 3. Next.js and Effect, through seam

The runtime is one call:

<<< @/snippets/lib/app.ts

The session service reads the cookie itself. Its type says it needs the request:

<<< @/snippets/lib/sessions.ts

The page is one Effect. Redirect and 404 are typed failures:

<<< @/snippets/compare/seam-page.tsx

The action declares its input and its errors. The result type follows from them:

<<< @/snippets/compare/seam-actions.ts

What seam does here:

- `Seam.make` builds the runtime. In `next dev`, an edit to a service swaps in a new runtime. The old one is disposed once its requests finish.
- `Nav.redirect` and `Nav.notFound` are typed failures. They pass through `catchTag` and need no code after the Effect.
- `input: NewJob` decodes data calls and form posts with one schema. Form strings decode to numbers on their own.
- The form's state type comes from the action. `ActionResult.fieldErrors(state)` keys messages by field, and the keys are typed.
- A service the app layer lacks fails to compile. So does an error the action doesn't list.

The form that reads this action is in [Server actions](./actions#_3-with-useactionstate).

## The three at a glance

| | Next.js alone | Effect by hand | seam |
| --- | --- | --- | --- |
| Runtime | none | `ManagedRuntime` on `globalThis`, stale after a service edit | `Seam.make`, swapped on edit |
| Request data | `cookies()` in each page | read in the page, passed to services | `Seam.cookie` inside a service |
| Form input | checked field by field | a second schema for strings | the action's `input` schema |
| Form state type | written by hand | written by hand | inferred, as `ActionResult.StateOf` |
| Redirect and 404 | `redirect()` and `notFound()` | only outside the Effect | `Nav.redirect` and `Nav.notFound`, anywhere |
| Missing service | not applicable | fails at run time | fails to compile |

## Which one to pick

- If you don't use Effect, plain Next.js is the right choice. It is the simplest of the three.
- If you use Effect in one or two route handlers, hand wiring works well.
- If Effect runs through most of your server code, seam saves you the wiring and keeps the types.
