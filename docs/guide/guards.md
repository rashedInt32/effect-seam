# Guards and sign-in

A guard runs before every page, layout, action, route and `App.fn` export of an app, and either provides a service, such as the signed-in user, or navigates away. In a signed-in section, export `generateMetadata` from the guarded app too. Next can render metadata before the page, so an unguarded one could put a private title in the head.

## Why not check in the layout

A layout looks like the natural place for a sign-in check, but Next.js doesn't re-run a layout on every navigation, and a layout doesn't stop its pages from rendering. Next's [authentication guide](https://nextjs.org/docs/app/guides/authentication#layouts-and-auth-checks) asks for the check close to the data instead: in each page, action and route.

A guard makes that one word per file.

## Define the guards

`App.with(Service, effect)` returns a guarded app. Every entry of that app runs `effect` first, then gives its value to the handler as `Service`:

<<< @/snippets/lib/guards.ts

The guards build on the `Sessions` service from [Headers and cookies](./request#request-data-in-services).

## Use them

Export each signed-in page from `SignedIn` instead of `App`:

<<< @/snippets/guards/account-page.tsx

Actions work the same way. A signed-out visitor goes to `/login`, and the action body never runs. Route handlers use `SignedInApi`, so a caller without a session gets 401, in [your API's error format](./routes#one-error-format-for-the-whole-api) if you set one:

<<< @/snippets/guards/me-route.ts

::: warning A page's redirect can come back with Cache Components
New Next.js apps turn Cache Components on, and Next.js 16 then keeps a page you leave. If that page redirected, it can send a visitor to `/login` once more after they signed in, when they come back by a link. A second click works. It is [a bug in Next.js](https://github.com/vercel/next.js/issues/92767), with or without seam. Actions and routes are fine.

Until it is fixed, show the sign-in in place of the page:

```tsx
export default App.page(Effect.gen(function*() {
  const user = yield* viewer
  return user === undefined ? <SignIn /> : <PostForm />
}))
```

Visitors also land where they wanted to go. Here `viewer` is an Effect of your own that gives the user or `undefined`. Such a page guards itself, so check in each action and route behind it too.
:::

`Admin` chains a second guard after the first. It runs only once `SignedIn` has found a user, so it can read `CurrentUser`. A signed-in user who isn't an admin gets a 403.

## How a guard behaves

- It runs before anything reads input: params, the query, the route body, the action input. A signed-out caller gets the redirect or the 401, never `InvalidInput`, 413 or 415.
- It may fail only with a `Nav` navigation. Any other error is a compile error that starts with `seam:`, so catch it, as `SignedIn` does with `Unauthenticated`, or hide it with `Effect.orDie`.
- It fails closed. If the session store is down and the guard dies, the handler doesn't run, and the request fails like any defect.
- A blanket `catchCause` in the handler can't swallow it, because the guard runs outside the handler.
- It runs on every call, and nothing carries over between requests. A page, its layout and its components each run it, so wrap a costly lookup in [`Seam.cached`](./pages#one-load-per-render).
- It can read the request and the app's services. It can't write cookies, because pages can't.
- A guarded app has no `api`. An `HttpApi` has its own middleware.
- A guarded app has no `ready` or `dispose`. It shares the base app's runtime, so call `App.ready()` and `App.dispose()`.

## Keep in mind

- A page exported from `App` instead of `SignedIn` has no guard, and the types can't tell. Keep each section's pages on its guarded app.
- A guard answers who is calling. Whether that user may touch a given record is still the handler's check, for example that a job belongs to `user.id`.
