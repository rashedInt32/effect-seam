# Route handlers

`App.route` returns a handler for `route.ts`. Export it as `GET`, `POST` and so on.

## A route

<<< @/snippets/routes/jobs-route.ts

- `GET` needs no request, so it is a plain Effect.
- `POST` declares a `body` schema. seam decodes the body before the handler runs, and answers 400 when that fails.
- `catchTag` gives the expected failure, `QueueFull`, a deliberate 503.

`Response.json(error)` on a `Schema.TaggedError` sends its fields plus `_tag`, for example `{"_tag":"QueueFull","retryAfterMs":1000}`.

## Options

Pass options first. All four are optional. The handler then takes `(request, { params, searchParams, body })`. Anything you don't declare is `undefined`.

- **`params`** decodes the route segments. A segment that fails its schema answers 404.
- **`searchParams`** decodes the query from strings. A single value fills an array field. A mismatch answers 400.
- **`body`** decodes the request body. JSON decodes as written. A form decodes from strings, like an action input. A mismatch or malformed body answers 400. Any other content type answers 415.
- **`maxBodySize`** caps the body in bytes. The default is 1 MiB. A bigger body answers 413, and seam stops reading at the cap.

<<< @/snippets/routes/job-route.ts

A 400 carries the same shape an action returns for bad input:

```json
{ "_tag": "InvalidInput", "issues": [{ "message": "Expected \"email\" | \"sms\"", "path": ["type"] }] }
```

::: tip Declaring body consumes it
seam reads the request body to decode it. Use the decoded `body`, not `request.json()`. Raise `maxBodySize` on a route that takes file uploads.
:::

## What the client receives

| The handler... | The client gets |
| --- | --- |
| returns a `Response` | that response |
| gets a body or query that fails its schema | 400 with `InvalidInput` |
| gets a body over `maxBodySize` | 413 |
| gets a body that is not JSON or a form | 415 |
| yields `Nav.redirect` | 307 |
| yields `Nav.permanentRedirect` | 308 |
| yields `Nav.notFound` | 404 |
| yields `Nav.forbidden` | 403 |
| yields `Nav.unauthorized` | 401 |
| fails any other way, or dies | 500 with no detail. seam logs the full cause on the server |

A client that disconnects interrupts the Effect. The status is then 499.

::: tip Give every expected failure a status
Anything you don't catch becomes a plain 500. Catch the errors you expect with `catchTag` and pick a status for each.
:::

GET handlers are dynamic by default in Next.js 16.

## Streaming and server-sent events

`Stream.toReadableStreamEffect` turns a Stream into a response body. The body keeps running on the app services after the handler returns.

<<< @/snippets/routes/stream-route.ts

Two details make this correct:

- **The opening comment flushes the headers.** Node sends headers with the first body chunk. Without it, a quiet stream leaves the client waiting.
- **The subscription exists before the first byte.** `jobs.subscribe` subscribes when it runs, and `Stream.unwrap` keeps that subscription for the life of the stream. So no update published after the client sees the headers is lost.

A client that disconnects cancels the body, which interrupts the stream. In `next dev`, a live stream also keeps its runtime alive until it ends, so an edit never cuts it off.

On the browser side, decode each event with the same `JobJson` schema.
