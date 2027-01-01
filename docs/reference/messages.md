# Messages from seam

Each message seam throws or logs says what happened and how to fix it, and links its section here.

A failure of your own code is not on this page. In `next dev`, seam shows those with your file, the line and the code around it. See [Tracing, logs and error reports](../guide/observability#in-next-dev).

## Starting the app

### The app layer could not be built {#layer-failed}

A service in the layer you gave `Seam.make` failed while it started: a missing environment variable, or a database that doesn't answer. The error below the message names it. Every page and route that uses the app fails until the layer builds. seam tries again on the next request.

Build the layer at boot with [`App.ready()`](../guide/runtime#build-at-boot), and a broken app never takes traffic.

### The runtime has no service {#missing-service}

The types check that your layer provides each service. When they pass and a service is still missing, two `Seam.make` calls share one key, so the second app runs on the first one's layer. Give each its own:

```ts
export const Admin = Seam.make(AdminLive, { key: "admin" })
```

### The app was disposed {#disposed}

Something called `App.dispose()`, which is for the end of the process. After it, a route answers 503 and a page fails. Call it only from your [shutdown code](../guide/runtime#graceful-shutdown). In a test, make a new app for each case.

### The dispose timeout must be a duration {#dispose-timeout}

Write it as Effect does: `App.dispose({ timeout: "10 seconds" })`. A bare number is refused, since Effect reads it as milliseconds.

### A response ended because an edit replaced the runtime {#replaced}

Only in `next dev`. You edited a service while a response was still streaming. seam lets it go on for 30 seconds, then ends it so the old code and its connections can close. Load the page again.

## Pages

### The params do not match the schema, so the response is a 404 {#params-404}

A value in the URL failed your `params` or `searchParams` schema. That is a 404 on purpose, since the URL is wrong. If you expected the page, the schema doesn't fit the route. The message shows which value failed. seam logs this only outside production.

## Forms and actions

### An argument was dropped {#bound-argument}

seam reads one value from an action's arguments: the form, or the first argument of a data call. An argument bound with `.bind` would be lost, so seam says so. In a form, send it as a hidden field:

```tsx
<input type="hidden" name="id" value={job.id} />
```

In a data call, pass one object that holds every value.

### A plain form dropped a Failure {#dropped-failure}

`<form action={save}>` throws the action's result away, so nobody sees the error. Read it with `useActionForm`. See [Forms](../guide/forms).

### Fields of a form came back empty {#values-too-big}

Only for a form posted without JavaScript. After a failure seam writes the text back into the page, up to 256 KB in all. The browser sends that text again with the next submit, and Next.js stops a body at 1 MB. The fields named in the message did not fit. Limit long text in the schema, with `Schema.isMaxLength`.

### Form.invalid got no message {#invalid-without-message}

`Form.invalid({})`, or one whose messages are all `undefined`, would fail the form and say nothing. Call it only when something is wrong:

```ts
if (taken) return yield* Form.invalid({ email: "Already taken" })
```

### The action returned a value React can't send {#unsendable-value}

React sends plain data, `Date`, `Map` and `Set` to the browser, and refuses class instances such as `Option` or `DateTime`. Return plain data, or give the action an `output` schema, which encodes the value first. The message names the value and where it is.

### A declared error failed to encode {#error-not-encoded}

The error is in the action's `errors`, but a field holds a value its own schema refuses, so the browser can't get it. The cause names the field. Check what you pass when you create the error.

### A declared error has a field that can hold any value {#open-error-field}

Every field of a declared error reaches the browser. A field such as `cause: Schema.Defect()` can hold a database error, with a host and a user name in it. Put a safe message in the error, or keep the whole error on the server with `Effect.orDie`.

### The messages option failed {#messages-option}

The function or the Effect you gave [`messages`](../guide/actions#words-for-every-form) threw, so the visitor read seam's own words. The cause is below the message.

## Routes

### The route returned something that is not a Response {#not-a-response}

A route's handler must succeed with a `Response`. For data, use `Response.json(value)`. If the message names `errorResponse`, that function returned something else, often a promise. It must return the `Response` itself.

### The Response was already read {#used-response}

A body can be sent once. This happens when one `Response` is shared between requests, as with `Effect.succeed(new Response("ok"))`, which builds it a single time. Build it on each call:

```ts
export const GET = App.route(Effect.sync(() => new Response("ok")))
```

### The Response has no status {#no-status}

`Response.error()` stands for a failed network call and has the status 0, which no server can send. Return a `Response` with a status of its own.

### maxBodySize must be a finite number {#max-body-size}

Often this is `Number(process.env.MAX_BODY)` with the variable unset, which gives `NaN`. Any size is smaller than nothing at all, so the cap would be off. Set the variable, or give a default.

### maxBodySize needs a body schema {#body-cap-without-body}

seam checks the size while it reads the body, and it reads the body only for a `body` schema. Without one your handler reads it, and nothing would check. Add `body`, or check the size in your handler.

### cacheControl got a value it can't use {#cache-control}

Ages are Effect durations, zero or more, such as `"1 minute"`. A bare number is refused, since Effect counts milliseconds and HTTP counts seconds. `visibility` is required, so that nobody caches a private page by accident. See [Caching headers](../guide/routes#caching-headers).

### keepAlive must be a duration {#keep-alive}

`Seam.sse` takes `keepAlive: "15 seconds"`, or `false` for none.

## Work after the response

### Seam.after work in a page can't read the request {#after-request}

Next.js forgets a page's request once the page is sent. Read what you need first, and use it in the work:

```ts
const user = yield* Seam.cookie("user")
yield* Seam.after(track("viewed", { user }))
```

### Seam.after work can't change the response {#after-response}

The response is already sent, so a cookie or a `refresh` would reach nobody. Do it in the action or the route itself.

### The ErrorReporter took too long {#slow-reporter}

seam waits up to 5 seconds for your `Seam.ErrorReporter`, so a report survives a host that freezes after the response. Yours took longer, and the visitor waited with it. Start slow work with `Effect.forkDetach`.
