# Next.js, Effect and seam side by side

This page builds one job page three ways. Each version is a single file you can read top to bottom.

The page reads a job id from the URL, loads the job, and answers 404 when the job doesn't exist. Comments mark the parts that would live in their own file in a real app. The highlighted lines are where the three versions differ.

::: code-group

<<< @/snippets/compare/job-next.tsx{11-14} [Next.js]

<<< @/snippets/compare/job-effect.tsx{36-39,45-51} [Next.js + Effect]

<<< @/snippets/compare/job-seam.tsx{36,39-45} [seam]

:::

All three compile, and a test checks that they render the same page and the same 404.

## What each one asks of you

**Next.js alone** is the shortest. For a page like this, it is all you need.

**Next.js and Effect, wired by hand** gives you a typed service and a typed `JobNotFound`. You also look after:

- the runtime on `globalThis`. After you edit a service in `next dev`, it keeps running the old code until you restart.
- `runtime.runPromise` in every page, and a check on each result.
- `notFound()` and `redirect()` outside the Effect, because they work by throwing.

**seam** keeps the typed service and error, and takes care of the rest:

- `Seam.make` owns the runtime. After a service edit, the next request runs the new code, and the old runtime finishes its open requests first.
- `params` decode through a schema. With a stricter schema, such as a number, a bad id is a 404 with no extra code.
- `Nav.notFound` works inside the Effect, so the page reads as one program.

## At a glance

| | Next.js | Next.js + Effect | seam |
| --- | --- | --- | --- |
| Runtime | none | `ManagedRuntime` on `globalThis` | `Seam.make` |
| After a service edit in dev | new code | old code until restart | new code |
| Route params | `await props.params` | `await props.params` | decoded by a schema |
| Unknown job | `notFound()` | `notFound()`, after the Effect | `Nav.notFound`, inside the Effect |

## Which one to pick

- If you don't use Effect, plain Next.js is the right choice. It is the simplest of the three.
- If you use Effect in one or two route handlers, hand wiring works well.
- If Effect runs through most of your server code, seam saves you the wiring and keeps the types.

Forms and server actions have their own page: [Server actions](./actions).
