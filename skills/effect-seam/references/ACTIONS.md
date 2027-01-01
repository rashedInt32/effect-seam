# Server actions

## Define

Schemas and errors live in a plain module, so client components can import them too.

```ts
// lib/jobs/schema.ts
import { Schema } from "effect"

export const NewJob = Schema.Struct({
  type: Schema.Literals(["resize-image", "send-email"]),
  priority: Schema.Int,
  note: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(80)),
})

export class QueueFull extends Schema.TaggedError<QueueFull>()("QueueFull", {
  retryAfterMs: Schema.Number,
}) {}
```

The `"use server"` file exports only actions.

```ts
// app/jobs/actions.ts
"use server"

import { Effect } from "effect"
import { App } from "@/lib/app"
import { Jobs } from "@/lib/jobs"
import { NewJob, QueueFull } from "@/lib/jobs/schema"

export const submitJob = App.action(
  { input: NewJob, errors: [QueueFull] },
  Effect.fn("submitJob")(function*(input) {
    const jobs = yield* Jobs
    const job = yield* jobs.submit(input)
    return { id: job.id }
  }),
)
```

Options, all optional:

- `input` decodes the argument. A `FormData` goes through `Schema.fromFormData`, so fields decode from strings (`Schema.Int` accepts `"3"`) and nested fields use bracket names (`address[zip]`). An array field accepts a single value, so one checked box still decodes into an array. A mismatch returns `InvalidInput` listing up to 100 issues, or only the first issue when the input holds more than 1,000 values. A form field name nested more than 32 levels deep is refused before decoding.
- `Form` (from `effect-seam/client` or the main entry) has schemas for fields browsers send in their own way:
  - `Form.File` for a file field, not `Schema.File`. It rejects a file input with no file chosen.
  - `Form.Checkbox` for a checkbox: `true` when posted, `false` when the field is missing.
  - `Form.Optional(schema)` for a field the user may leave empty: a missing field or `""` gives `undefined`, and so does an untouched file input under `Form.Optional(Form.File)`.
  - Example: `Schema.Struct({ age: Form.Optional(Schema.Int), newsletter: Form.Checkbox, avatar: Form.Optional(Form.File) })`.
- `errors` lists the `Schema.TaggedError` classes the browser receives as typed values.
- `output` encodes the success value before it crosses to the browser. Plain data needs none. Use it when the value holds class instances such as `Option` or `DateTime`, which React cannot serialize. The browser then sees the encoded form. In dev, an action that returns one without `output` fails with an error starting `seam: the action returned`, which names the value and its path.

An action with no input: `App.action(Effect.gen(function*() { ... }))`.

## Call it

One export serves three call shapes. Client components import helpers from `effect-seam/client`.

With data, from an event handler:

```tsx
"use client"

import { ActionResult } from "effect-seam/client"
import { submitJob } from "./actions"

export function QuickSubmit() {
  const onClick = async () => {
    const result = await submitJob({ type: "send-email", priority: 1, note: "weekly digest" })
    if (ActionResult.isSuccess(result)) console.log("queued", result.value.id)
    else if (result.error._tag === "QueueFull") console.log("busy, retry in", result.error.retryAfterMs)
  }
  return <button type="button" onClick={onClick}>Send</button>
}
```

As a plain form action. It works without JavaScript, and the result is dropped: on success it does whatever the action does (often `Nav.redirect`), and on a declared error or `InvalidInput` the page re-renders with no message. In dev, seam warns `seam: a plain <form action> dropped a Failure`. Use `useActionForm` to show errors.

```tsx
<form action={submitJob}>...</form>
```

With `useActionForm`, the way to write a form:

```tsx
"use client"

import { ActionResult, useActionForm } from "effect-seam/client"
import { submitJob } from "./actions"

export function JobForm() {
  const form = useActionForm(submitJob)
  return (
    <form key={form.key} {...form.props}>
      <select {...form.field("type", "resize-image")}>
        <option value="resize-image">Resize</option>
        <option value="send-email">Email</option>
      </select>
      <input {...form.field("priority", 1)} />
      <p>{form.error("priority")}</p>
      <input {...form.field("note")} />
      <p>{form.error("note")}</p>
      {ActionResult.isFailure(form.state) && form.state.error._tag === "QueueFull" && <p>Busy, try again shortly.</p>}
      <button type="submit" disabled={form.pending}>Add job</button>
    </form>
  )
}
```

- React clears a form once its action returns, also on a failure. The hook prevents that, so every field keeps its text, a password and a file too. Don't add state per field.
- `form.field(name, default?)` is for an input, a textarea, a select and a radio group. `form.checkbox(name, { value?, checked? })` is for a checkbox, a switch, one box of a group, and a plain radio. Both give `name`, the default and `aria-invalid`. A file input takes only its `name`.
- `form.error(name)` is the field's first message. `form.error("")` is the whole form's. Names are typed from the input schema, and a nested one is `"address[zip]"`.
- `key={form.key}` clears the form after a success. Leave it out of a form that edits something. There, with Cache Components on, give the component that holds the form a key of its data instead, such as `<EditPost key={post.updatedAt} post={post} />`: Next.js keeps a page you leave, and its fields ignore new defaults. Never call `form.reset()`: Base UI then shows one choice and sends another.
- shadcn: `<Input {...form.field("email")} />`, `<Checkbox {...form.checkbox("news")} />`, `<Select {...form.field("plan", "free")}>`. Put `aria-invalid={!!form.error("plan")}` on the `SelectTrigger`, `data-invalid={!!form.error("email")}` on the `Field`, and the message in `<FieldError>{form.error("email")}</FieldError>`. Base UI's own form is `<Form key={form.key} {...form.props} errors={form.errors}>`.
- Before JavaScript loads, and without it, a form of plain HTML fields posts and comes back filled in. Radix's and shadcn's `Select` sends nothing then, so use a plain `<select>` or `NativeSelect` where that matters. Files, undeclared fields, redacted fields and fields named like a secret stay out. Declare private fields as `Schema.RedactedFromValue(...)`, and open them in the action with `Redacted.value(...)` before you call a service. In production a service may run on another loaded copy of Effect, which can't open them.

### Blame a field from server code

What a schema can't know, such as a taken email, is `Form.invalid`. It reaches `form.error` and needs no entry in `errors`:

```ts
if (yield* members.has(input.email)) return yield* Form.invalid({ email: "Already taken" })
```

It works from any service. Keys are field names, `"address[zip]"` for a nested one and `""` for the whole form. A field the input doesn't have doesn't compile. Type a service that does this as `Effect.Effect<void, Form.Invalid<"email">>`. In a route it answers 400 with `InvalidInput`.

### More about results

- React's `useActionState(submitJob, ActionResult.initial)` works too, when something needs the bare state.
- `fieldErrors(state)` keys issues by form field name (`"title"`, `"address[zip]"`, `"tags[0]"`). Form-level issues use the key `""`. The keys are typed from the input schema's fields, so a misspelled name is a type error.
- seam's messages are written for people: `Required`, `Must be at least 8 characters`, `Must be one of: free, pro`. Write your own only for a pattern, a filter of your own, or different words. `messages` on `Seam.make` replaces them for the whole app: a function `({ rule, values, path, message }) => string | undefined`, or an Effect that gives one, such as for the visitor's language.
- A missing key, a wrong type and a failed check take their messages from different annotations. For one message per field, set all three: `Schema.String.annotate({ message }).check(Schema.makeFilter((v) => v.length > 0 || message)).annotateKey({ messageMissingKey: message })`. Wrap an optional field in `Schema.optionalKey`, since `Schema.optional` loses the messages inside it.
- `ActionResult.match(state, { onIdle, onSuccess, onFailure })` folds a state into one value.
- Never bind arguments with `.bind`. seam reads the form, or the first argument of a data call, drops the rest, and warns in dev. Send the value as a hidden field.
- `ActionResult.ResultOf<typeof submitJob>` names a data call's result. `ActionResult.StateOf<typeof submitJob>` adds `Idle`, for `useActionState`.

## What the browser receives

- Success: `{ _tag: "Success", value }`.
- A declared error, bad input or `Form.invalid`: `{ _tag: "Failure", error }`. The error arrives as plain fields with its `_tag`, so narrow on `error._tag`. Every declared field reaches the browser. Never declare an error with a `Schema.Defect()`, `Unknown` or `Any` field, since it would send a raw error message. Dev warns about one.
- A defect throws. The browser shows the nearest error boundary, and production hides the message behind a digest. Next.js logs the detail on the server.
- An undeclared error doesn't compile: the type error ends in "seam: list this error in `errors`, or hide it with Effect.orDie". Declare it, or call `Effect.orDie` on the step that fails with it.
- `Nav.redirect` redirects the browser.

## After a mutation

```ts
"use server"

import { Nav, Seam } from "effect-seam"
import { Effect, Schema } from "effect"
import { App } from "@/lib/app"
import { Jobs } from "@/lib/jobs"

export const archiveJob = App.action(
  { input: Schema.Struct({ id: Schema.String }) },
  Effect.fn("archiveJob")(function*({ id }) {
    const jobs = yield* Jobs
    yield* jobs.archive(id)
    yield* Seam.setCookie("last-archived", id, { httpOnly: true, sameSite: "lax" })
    yield* Seam.deleteCookie("draft", { path: "/jobs" }) // the path it was set with
    yield* Seam.revalidatePath("/jobs")
    return yield* Nav.redirect("/jobs")
  }),
)
```

Cache invalidation is typed by where Next.js allows it:

- `Seam.revalidatePath(path, type?)` and `Seam.revalidateTag(tag, profile = "max")` need `CacheWriter`: actions and routes.
- `Seam.updateTag(tag)` and `Seam.refresh` need `ActionResponse`: actions only. Use `updateTag` for read-your-own-writes after a mutation.
- Never import them from `next/cache` inside an Effect. The seam versions run in the request's context, and `SeamTest` records them in `outcome.cache`.
