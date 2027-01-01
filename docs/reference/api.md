# API

seam has three entry points.

```ts
// server code: pages, layouts, actions, routes, lib/
import { ActionResult, Form, Nav, Seam } from "effect-seam"

// client components
import { ActionResult, Form, Sse } from "effect-seam/client"

// unit tests
import { SeamTest } from "effect-seam/testing"
```

## Seam

### `Seam.make(layer, options?)`

Creates the app from a fully provided layer, `Layer<R, E, never>`. Returns `App`. Call it once, at module scope.

| Option | Default | Use |
| --- | --- | --- |
| `key` | `"app"` | Only when one process runs more than one seam app |
| `errorResponse` | seam's own answers | `(error: Seam.RouteError) => Response \| undefined`, for every route that fails. See [One error format](../guide/routes#one-error-format-for-the-whole-api) |
| `messages` | seam's English | your words for wrong input: `(problem: Seam.InputProblem) => string \| undefined`, or an Effect that gives such a function. See [Words for every form](../guide/actions#words-for-every-form) |

### Reading the request

All need `RequestContext`, which every seam handler provides except `App.api`. Its handlers read the request through Effect's `HttpServerRequest`.

| Name | Type |
| --- | --- |
| `Seam.header(name)` | `Effect<string \| undefined, never, RequestContext>` |
| `Seam.headers` | `Effect<ReadonlyHeaders, never, RequestContext>` |
| `Seam.cookie(name)` | `Effect<string \| undefined, never, RequestContext>` |
| `Seam.cookies` | `Effect<ReadonlyArray<{ name, value }>, never, RequestContext>` |

### Writing cookies

Both need `CookieWriter`, which only actions and route handlers provide.

| Name | Type |
| --- | --- |
| `Seam.setCookie(name, value, options?)` | `Effect<void, never, CookieWriter>` |
| `Seam.deleteCookie(name, options?)` | `Effect<void, never, CookieWriter>` |

`setCookie` options: `path`, `domain`, `maxAge`, `expires`, `httpOnly`, `secure`, `sameSite`, `priority`, `partitioned`.

`deleteCookie` options: `path`, `domain`. Pass the ones the cookie was set with.

### Refreshing cached data

| Name | Type |
| --- | --- |
| `Seam.revalidatePath(path, type?)` | `Effect<void, never, CacheWriter>` |
| `Seam.revalidateTag(tag, profile = "max")` | `Effect<void, never, CacheWriter>` |
| `Seam.updateTag(tag)` | `Effect<void, never, ActionResponse>` |
| `Seam.refresh` | `Effect<void, never, ActionResponse>` |

Actions provide both services. Routes provide `CacheWriter` only. Pages provide neither.

### Rendering

| Name | Type |
| --- | --- |
| `Seam.cached(f)` | `(...args) => Effect<A, E, R>`, the same as `f` |
| `Seam.connection` | `Effect<void, never, RequestContext>` |
| `Seam.prerenderClock` | `Layer<never>` |

`Seam.cached` runs each set of arguments once per React server render. Elsewhere it runs every call. `Seam.connection` waits for a real request, like Next's `connection()`. `Seam.prerenderClock` is a clock that never waits for a request. You rarely need it since 0.5: seam's own clock works under Cache Components. See [The time](../guide/pages#the-time).

### Server-sent events

| Name | Type |
| --- | --- |
| `Seam.sse(events, schema, options?)` | `Effect<Response, E, R>` |

`events` is a `Stream`, or an `Effect` that subscribes and returns one, such as `jobs.subscribe` with `Scope` in its requirements. `E` is that Effect's error, and `never` for a plain `Stream`. Each value goes out as one JSON `data:` frame. `options.headers` adds response headers. `options.keepAlive` is how often a comment frame keeps a quiet connection open: an Effect duration, `"15 seconds"` by default, or `false` for no comment at all. Decode the frames with `Sse` from `effect-seam/client`.

### Caching headers

| Name | Type |
| --- | --- |
| `Seam.cacheControl(options)` | `string`, a `Cache-Control` value |

`options` is `{ noStore: true }`, or a `visibility` of `"public"` or `"private"` with optional ages and flags. Ages are `maxAge`, `staleWhileRevalidate`, `staleIfError`, and on public responses `sMaxAge`. Flags are `noCache`, `mustRevalidate` and `immutable`. Ages are Effect durations such as `"1 minute"`, rounded down to seconds. A negative or infinite age throws.

### Work after the response

| Name | Type |
| --- | --- |
| `Seam.after(effect)` | `Effect<void, never, RequestContext \| R>` |

It works in every entry point. The task runs once the response is sent. Its failures go to `Seam.ErrorReporter` as entry `"after"`.

### Services

- `Seam.RequestContext` reads the request, waits for it with `connection`, and schedules `Seam.after` tasks.
- `Seam.CookieWriter` writes response cookies.
- `Seam.CacheWriter` invalidates cached data. Actions and routes provide it.
- `Seam.ActionResponse` shapes an action's response, for `updateTag` and `refresh`. Only actions provide it.
- `Seam.ErrorReporter` receives each failure nobody handled, as `{ entry, cause }`, plus `request` and `route` for a route and `App.api`. Provide it in the app layer. The default does nothing. Effect's own `ErrorReporter` hears them too.

Name them in a service method's requirements when that method needs the request.

### `Seam.testLayer(init?)`

A `Layer<RequestContext | CookieWriter | CacheWriter | ActionResponse>` built from plain values, for unit tests. The cache services do nothing. `Seam.after` runs its task at once. `init` takes `headers` and `cookies`. `SeamTest.testLayer` from `effect-seam/testing` is the same layer.

## App

`App<R>` is what `Seam.make` returns. `R` is what your layer provides.

| Method | Returns | Handler may use |
| --- | --- | --- |
| `App.page(options?, handler)` | default export for `page.tsx` | `R`, `RequestContext` |
| `App.layout(options?, handler)` | default export for `layout.tsx` | `R`, `RequestContext` |
| `App.action(options?, handler)` | a server action | `R`, `RequestContext`, `CookieWriter`, `CacheWriter`, `ActionResponse` |
| `App.route(options?, handler)` | a `GET`, `POST`... export | `R`, `RequestContext`, `CookieWriter`, `CacheWriter` |
| `App.api(routesLayer)` | `{ GET, POST, PUT, PATCH, DELETE, HEAD, OPTIONS }` | `R` |
| `App.component(handler)` | an async server component | `R`, `RequestContext` |
| `App.fn(handler)` | an async function with the same arguments. A plain Effect takes none | `R`, `RequestContext` |
| `App.fn(options, handler)` | the same, with `params` and `searchParams` decoded from the first argument | `R`, `RequestContext` |
| `App.run(effect)` | `Promise<A>` | `R`, `RequestContext` |
| `App.ready()` | `Promise<void>`, once the layer is built. Rejects with the layer's error | |
| `App.dispose({ timeout? })` | `Promise<void>`, once open work ended, or the timeout passed, and the layer's finalizers ran. Later calls fail, and a route answers 503 | |
| `App.with(Service, guard)` | a `GuardedApp<R \| Service>`: every entry runs `guard` first and gets its value as `Service` | `R`, `RequestContext` |
| `App.with(check)` | a `GuardedApp<R>`: every entry runs `check` first | `R`, `RequestContext` |
| `App.key` | the registry key | |

A handler is an Effect, or a function from props to an Effect.

A guard passed to `App.with` may fail only with a `Nav` navigation, and runs before any input is read. A `GuardedApp` has every `App` method except `api`, `ready` and `dispose`, and chains with its own `with`. See [Guards and sign-in](../guide/guards).

### Page options

| Option | Decodes |
| --- | --- |
| `params` | route segments. A failure is a 404. Without it, `params` is `undefined` |
| `searchParams` | the query string. A failure is a 404. Makes the page dynamic |

Props: `{ params, searchParams }`. Layouts take `params` and `slots`, and get `{ params, children }` plus one prop per slot.

### Action options

| Option | Does |
| --- | --- |
| `input` | decodes the argument, from data or `FormData`. A failure returns `InvalidInput` |
| `errors` | the `Schema.TaggedError` classes the browser gets as values |
| `output` | encodes the success value before it reaches the browser |

The action resolves to `ActionResult<A, E>`. Undeclared failures throw.

### Route options

| Option | Does |
| --- | --- |
| `params` | decodes route segments. A failure answers 404 |
| `searchParams` | decodes the query from strings. A failure answers 400 |
| `body` | decodes a JSON or form body. A failure answers 400, a missing or other content type 415, a form from another site 403. An empty body decodes as `undefined` |
| `maxBodySize` | caps the body in bytes, default 1 MiB. Over it answers 413. Must be a finite number, zero or more. Needs `body`, else the route throws when defined |
| `errorResponse` | the `Response` when this route fails, asked before the app's. `undefined` leaves it to that one, then to seam |
| `onDisconnect` | what a client that leaves does to the handler: `"interrupt"` stops it, `"finish"` lets it end. By default a `GET` and a `HEAD` stop, and every other method finishes |

The handler is an Effect, or `(request, { params, searchParams, body }) => Effect`, and it returns a `Response`. A 400 body is `{ _tag: "InvalidInput", issues }`.

## SeamTest

From `effect-seam/testing`, for unit tests. Each call takes a fake request: `headers` and `cookies`.

| Call | Resolves to |
| --- | --- |
| `SeamTest.page(Page, { params?, searchParams?, headers?, cookies? })` | `{ _tag: "Rendered", node }` or `{ _tag: "Navigated", navigation }` |
| `SeamTest.layout(Layout, { params?, children?, slots?, headers?, cookies? })` | the same |
| `SeamTest.component(Component, props, { headers?, cookies? })` | the same |
| `SeamTest.fn(fn, args, { headers?, cookies? })` | `{ _tag: "Returned", value }` or `Navigated` |
| `SeamTest.action(action, input?, { headers?, cookies? })` | `{ _tag: "Result", result }` or `Navigated`, with `cookies` and `cache` |
| `SeamTest.route(handler, requestOrUrl, { params?, headers?, cookies? })` | `{ response, cookies, cache }` |

A failure nobody handled rejects. `cache` lists the cache calls made, in order. `Seam.after` tasks run before the call resolves, with Next's limits: no cookie writes or `refresh`, and no request reads after a page.

## Nav

| Name | Type | Result |
| --- | --- | --- |
| `Nav.redirect(url, { replace? })` | `Effect<never, Navigation>` | 307 |
| `Nav.permanentRedirect(url, { replace? })` | `Effect<never, Navigation>` | 308 |
| `Nav.notFound` | `Effect<never, Navigation>` | 404 |
| `Nav.forbidden` | `Effect<never, Navigation>` | 403 |
| `Nav.unauthorized` | `Effect<never, Navigation>` | 401 |
| `Nav.isNavigation(u)` | `u is Navigation` | |

`Nav.forbidden` and `Nav.unauthorized` need `experimental: { authInterrupts: true }` in `next.config`.

## useActionForm

Import from `effect-seam/client` in client components. See [Forms](../guide/forms).

`useActionForm(action)` returns:

| Name | What |
| --- | --- |
| `props` | `action`, `onSubmit` and `ref`, for the `<form>` |
| `key` | another one after each success. On the `<form>` it clears the fields |
| `field(name, default?)` | `name`, `defaultValue` and `aria-invalid`. The default is a string, a number, or a list for a select of many |
| `checkbox(name, { value?, checked? })` | `name`, `value`, `defaultChecked` and `aria-invalid` |
| `error(name)` | the field's first message, or `undefined`. `""` is the whole form |
| `errors` | every message by field name, as `Record<string, string[]>` |
| `state` | the action's result, or `Idle` |
| `pending` | `true` while the action runs |

Types: `ActionForm<A, E>` is what the hook returns. `FieldName<E>` names a field of the action's input, or a path under one.

## ActionResult

Import from `effect-seam/client` in client components.

| Name | What |
| --- | --- |
| `ActionResult.initial` | the `Idle` state, for `useActionState` |
| `ActionResult.isSuccess(state)` | narrows to `{ _tag: "Success", value }` |
| `ActionResult.isFailure(state)` | narrows to `{ _tag: "Failure", error }` |
| `ActionResult.isIdle(state)` | narrows to `{ _tag: "Idle" }` |
| `ActionResult.isInvalidInput(error)` | narrows an error to `InvalidInput` |
| `ActionResult.fieldErrors(state)` | messages keyed by form field name, typed from the input. Form-level issues use `""` |
| `ActionResult.match(state, { onIdle, onSuccess, onFailure })` | folds a state into one value |
| `ActionResult.success(value)`, `ActionResult.failure(error)` | build a result, for component test fixtures |
| `ActionResult.FormValues` | the type of a failure's `values`: what was typed, only for a form posted without JavaScript |
| `ActionResult.ResultOf<typeof action>` | what a data call resolves to: `Success` or `Failure` |
| `ActionResult.StateOf<typeof action>` | the `useActionState` state: the result, or `Idle` |

`InvalidInput` is `{ _tag: "InvalidInput", issues }`. Each issue is `{ path, message }`. Its type parameter names the input's fields, which types the keys of `fieldErrors`.

## Sse

Import from `effect-seam/client` in client components.

| Name | What |
| --- | --- |
| `Sse.listen(url, schema, onEvent, options?)` | opens an `EventSource` and calls `onEvent` with each decoded value. Returns a function that closes it |
| `Sse.decoder(schema)` | turns one event's `data` into an `Option` of the schema's type |

`listen` options: `onInvalid(data)` for an event that doesn't decode, `onError(event)` for a dropped connection, and `withCredentials`.

## Form

| Name | What |
| --- | --- |
| `Form.File` | a schema for a `File` field in form data. Use it instead of `Schema.File`. A file input with no file chosen fails |
| `Form.Checkbox` | a checkbox: `true` when posted, `false` when missing |
| `Form.Optional(schema)` | a field the user may leave empty: missing, `""` or an untouched file input decode to `undefined` |
| `Form.invalid(messages)` | an Effect that fails with your own messages, by field name. See [Blame a field](../guide/forms#blame-a-field-from-your-own-code) |
| `Form.Invalid<Field>` | the error type of such an Effect, for a service's signature |
