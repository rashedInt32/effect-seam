# Route handlers

`App.route` returns a handler for `route.ts`. Export it as `GET`, `POST` and so on.

## A route

<<< @/snippets/routes/jobs-route.ts

- `GET` needs no request, so it is a plain Effect.
- `POST` declares a `body` schema. seam decodes the body before the handler runs, and answers 400 when that fails.
- `catchTag` gives the expected failure, `QueueFull`, a deliberate 503.

`Response.json(error)` on a `Schema.TaggedError` sends its fields plus `_tag`, for example `{"_tag":"QueueFull","retryAfterMs":1000}`.

## Options

Pass options first. All of them are optional. The handler then takes `(request, { params, searchParams, body })`. Anything you don't declare is `undefined`.

- **`params`** decodes the route segments. A segment that fails its schema answers 404.
- **`searchParams`** decodes the query from strings. A single value fills an array field. A mismatch answers 400.
- **`body`** decodes the request body. JSON decodes as written. A form decodes from strings, like an action input. A mismatch or malformed body answers 400. A body with no content type, or any other type, answers 415. An empty body decodes as `undefined`, so the schema decides whether it may be missing.
- **`maxBodySize`** caps the body in bytes. The default is 1 MiB. A bigger body answers 413, and seam stops reading at the cap. A value that isn't a finite number, such as `NaN` from an unset env var, throws when the route is defined. So does a cap without `body`, since seam doesn't read the body then and couldn't check its size.
- **`onDisconnect`** says what happens [when the client leaves](#when-the-client-leaves).
- **`errorResponse`** gives this route [its own error format](#one-error-format-for-the-whole-api).

::: warning Forms from another site answer 403
A browser lets any site post a form to your route without asking you first. So a form body whose `Origin` is another site answers 403, before seam reads it. This is the same check Next.js runs for server actions. JSON is safe, because a browser asks your server before it sends JSON across sites.
:::

<<< @/snippets/routes/job-route.ts

A 400 carries the same shape an action returns for bad input:

```json
{ "_tag": "InvalidInput", "issues": [{ "message": "Must be one of: resize-image, send-email", "path": ["type"] }] }
```

::: tip Declaring body consumes it
seam reads the request body to decode it. Use the decoded `body`, not `request.json()`. Raise `maxBodySize` on a route that takes file uploads.
:::

## What the client receives

| The handler... | The client gets |
| --- | --- |
| returns a `Response` | that response |
| gets a body or query that fails its schema, or a body nested too deep for a recursive one | 400 with `InvalidInput` |
| fails with [`Form.invalid`](./forms#blame-a-field-from-your-own-code) | 400 with `InvalidInput` |
| gets a body over `maxBodySize` | 413 |
| gets a body that is not JSON or a form, or has no content type | 415 |
| gets a form posted from another site | 403 |
| yields `Nav.redirect` | 307, or 303 for a form post |
| yields `Nav.permanentRedirect` | 308, or 303 for a form post |
| yields `Nav.notFound` | 404 |
| yields `Nav.forbidden` | 403 |
| yields `Nav.unauthorized` | 401 |
| fails any other way, or dies | 500 with no detail. seam logs the full cause on the server |
| returns something that is not a `Response`, or one whose body was already read | 500. The logged error says which |
| is called after `App.dispose()` | 503 |

### One error format for the whole API

If your API answers errors in a shape of its own, say it once, where you make the app. `errorResponse` turns any failed route into a `Response`:

<<< @/snippets/routes/error-response.ts

It gets one object:

| Field | Holds |
| --- | --- |
| `reason` | `"unauthorized"`, `"forbidden"`, `"notFound"`, `"invalidInput"`, `"tooLarge"`, `"unsupportedMediaType"`, `"crossSite"`, `"failure"` for a typed error, or `"defect"` |
| `status` | the status from the table above |
| `issues` | what is wrong with the input, for `invalidInput` |
| `error` | what the handler failed or died with |
| `request` | the request |

- **Return `undefined` to leave a failure to seam.** You then get the answer in the table above.
- **A route can have its own.** `App.route({ errorResponse }, handler)` is asked first, then the app's.
- **Guards go through it.** `Nav.unauthorized` in a [guard](./guards) answers in your format, and guarded apps keep the option.
- **It changes what the client sees, not what you hear.** A defect is always logged and reported. A typed error is too when you answer it with 500 or more. Below that, you expected it.
- **Don't send `error` as it is.** Its message can hold a query or a file path. Pick the words yourself.
- If it throws, or returns something that isn't a `Response`, the client gets seam's plain 500, and the log says why.
- Redirects, Next.js's own errors and `App.api` don't go through it. An `HttpApi` declares its errors itself.

### When the client leaves

A visitor can close the tab before the answer is ready. What happens then depends on the method:

- **`GET` and `HEAD` stop.** The Effect is interrupted at its next step and its finalizers run, since nobody waits for the result.
- **Every other method runs to its end,** as a Next.js handler does. A route that saves a vote and then updates a count always does both.

Change it for one route with `onDisconnect`. A `POST` that writes nothing but costs money, such as a call to an AI model, is worth stopping:

```ts
export const POST = App.route({ body: Question, onDisconnect: "interrupt" }, handler)
```

`onDisconnect: "finish"` keeps a `GET` running. A client that leaves while seam reads a declared `body` stops any route, since its handler hasn't started. If your handler reads the body itself, that read fails, and seam doesn't log or report it. A streamed response body ends when its client leaves, whatever the method, and can stop in the middle of an item. When an item makes writes that belong together, wrap them in `Effect.uninterruptible`.

A write that never ends holds its runtime, even after its client has left. Give slow calls an `Effect.timeout`, and give `App.dispose` a `timeout`, or a shutdown can wait for good.

::: tip Give every expected failure a status
Anything you don't catch becomes a plain 500. Catch the errors you expect with `catchTag`, or give them a status in `errorResponse`.
:::

GET handlers are dynamic by default in Next.js 16.

## Caching headers

`Seam.cacheControl` builds a `Cache-Control` value from typed parts:

<<< @/snippets/routes/cached-route.ts

- `visibility` is required: `"public"` for any cache, a CDN included, or `"private"` for the user's browser only. Or pass `{ noStore: true }` alone.
- Ages are Effect durations, like `"1 minute"`, never bare numbers. Effect reads a number as milliseconds and HTTP as seconds.
- `sMaxAge` sets how long a CDN keeps the response. Only public responses take it.
- A negative or infinite age throws when `cacheControl` runs. Build the header at module scope, as above, and a bad age fails when the module loads.

## Streaming and server-sent events

`Seam.sse` answers with server-sent events. Give it a Stream, or an Effect that subscribes and returns one, plus the schema of each value:

<<< @/snippets/routes/stream-route.ts

Each value goes out as one `data:` line with its JSON encoding. The body keeps running on the app services after the handler returns.

- **No lost updates.** `jobs.subscribe` has the type `Effect<Stream<Job>, never, Scope>`. `Seam.sse` runs it before the response starts. So a client that has the headers is already subscribed.
- **A failed subscription is a real answer.** When the Effect fails, `Seam.sse` fails the same way. `Nav.unauthorized` answers 401, and you can catch a typed error to answer 503.
- **Disconnects clean up.** A client that leaves cancels the body. That interrupts the stream and runs its finalizers, which ends the subscription.
- **A dev edit ends the stream.** The browser reconnects to the new code.
- **Later failures end the stream.** The response has already started, so seam logs the failure, reports it as entry `"route"`, and closes the stream. The browser reconnects on its own.
- **Quiet streams stay open.** A comment goes out every 15 seconds, so a proxy doesn't drop the connection at its idle timeout. Pass `{ keepAlive: "30 seconds" }` to change it. With `{ keepAlive: false }` seam sends no comment at all, not even the first, so the browser sees the connection open only with the first event.

In the browser, `Sse.listen` from `effect-seam/client` decodes each event with the same schema:

<<< @/snippets/routes/JobFeed.tsx

It returns a function that closes the connection, so it fits a `useEffect` cleanup. An event that doesn't match the schema is skipped. Pass `onInvalid` to see it, and `onError` to know when the connection drops.

`Sse.listen` stays connected until you close it. The browser reconnects a dropped connection, but gives up when the server answers anything but 200, such as the 503 an instance answers after `App.dispose()`. `Sse.listen` then opens a new one, after 1 second at most, and waits longer after each failed try, up to 30 seconds. The browser hides the status code, so it also keeps trying after a 401. To stop, call the function it returned.

For your own `EventSource`, `Sse.decoder(Job)` turns one event's `data` into an `Option<Job>`.

To build the Stream yourself, write your own body with `Stream.toReadableStreamEffect`. `Seam.sse` adds the framing, the headers and the cleanup. Use it for a format of your own, such as one that ends with `[DONE]`.

Such a body runs only as fast as the client reads. A `ReadableStream` written by hand often runs its whole job at once. To keep a job going when the client is slow, put `Stream.buffer` before it.
