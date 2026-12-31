# Server actions

An action is an Effect that runs when the browser submits a form or calls a function. `App.action` decodes the input, runs your Effect, and returns a typed result.

## Define one

Export actions from a `"use server"` file:

<<< @/snippets/actions/actions.ts

::: tip A "use server" file exports only actions
Next.js registers every export of a `"use server"` file as an action. Keep schemas, errors and programs in `lib/`, and import them.
:::

## Options

All three are optional.

- **`input`** decodes the argument with a schema. A mismatch returns `InvalidInput`, listing up to 100 issues. Input with more than 1,000 values lists only its first issue, so a huge bad payload stays cheap. A form field name nested more than 32 levels deep, such as `a[b][c]...`, is refused before decoding. Data nested deep enough to overflow the stack under a recursive schema returns `InvalidInput` too.
- **`errors`** lists the `Schema.TaggedError` classes the browser receives as typed values. Anything not listed stays hidden. Every field of a listed error reaches the browser, so keep raw causes out of them. In dev, seam warns about a field that can hold any value, such as `cause: Schema.Defect()`.
- **`output`** encodes the success value before it crosses to the browser. Plain data needs none. Use it when the value holds class instances such as `Option` or `DateTime`, which React can't serialize. In dev, seam fails an action that returns one without `output`, and the error names the value and where it sits.

An action with no input takes the handler alone: `App.action(Effect.gen(function*() { ... }))`.

### Form data

When the browser posts a form, the input is a `FormData`. seam decodes it with your same schema.

- Fields decode from strings. `Schema.Int` accepts `"3"`.
- Nested fields use bracket names, like `address[zip]` or `tags[0]`.
- An array field takes one value or many. One checked box named `tags` still decodes as `["a"]`.

Browsers send some fields in their own way. `Form` has a schema for each:

| Field | The browser sends | Use |
| --- | --- | --- |
| checkbox | its value when checked, nothing when not | `Form.Checkbox`, a `boolean` |
| text input left empty | `""` | `Form.Optional(schema)`, which gives `undefined` |
| file input | a `File` | `Form.File`, not `Schema.File` |
| file input with no file chosen | an empty file with no name | `Form.Optional(Form.File)`, which gives `undefined` |

<<< @/snippets/actions/profile-schema.ts

A required `Form.File` rejects a file input with no file chosen. `Form.File` only proves the field is a file. Check its `type` and `size` in your handler before you store it.

## Call it three ways

One export works with all three.

### 1. With data, from an event handler

<<< @/snippets/actions/QuickSubmit.tsx

The result is a value, never a throw, for declared errors and bad input. Narrow on `_tag`. A declared error that comes with a defect still throws, like any defect.

### 2. As a plain form action

```tsx
<form action={submitJob}>...</form>
```

This works without JavaScript. The result is dropped:

- On success, the action does its job, often a `Nav.redirect`.
- On a declared error or bad input, the page re-renders with no message.

In dev, seam logs a warning when this drops a Failure. To show errors, use the third shape.

### 3. With `useActionState`

<<< @/snippets/actions/JobForm.tsx

Helpers from `effect-seam/client`:

- `ActionResult.initial` is the starting state.
- `ActionResult.fieldErrors(state)` keys messages by form field name, like `"note"` or `"address[zip]"`. Form-level issues use the key `""`. The keys are typed from the input schema, so a misspelled field name doesn't compile.
- `ActionResult.isSuccess`, `isFailure` and `isIdle` narrow the state.
- `ActionResult.match(state, { onIdle, onSuccess, onFailure })` folds it into one value.
- `ActionResult.ResultOf<typeof submitJob>` names the result of a data call. `ActionResult.StateOf<typeof submitJob>` adds `Idle`, for `useActionState`.
- An argument bound with `.bind` is not supported. seam reads the form and drops the bound value, with `useActionState` too, and warns in dev. Send the value as a hidden field. In a data call seam reads only the first argument, so pass one object.

### Your own words for a field

A missing key, a wrong type and a failed check each take their message from a different annotation. Set all three to say one thing however the field is wrong:

<<< @/snippets/actions/new-webhook.ts

::: tip Client components import effect-seam/client
The main entry is server code. The client entry has no Next.js server or Node.js imports.
:::

## What the browser receives

| The action... | The browser gets |
| --- | --- |
| succeeds | `{ _tag: "Success", value }` |
| fails with a listed error | `{ _tag: "Failure", error }`, with the error's fields and `_tag` |
| gets bad input | `{ _tag: "Failure", error: { _tag: "InvalidInput", issues } }` |
| yields `Nav.redirect` | a redirect |
| dies | a throw to the nearest error boundary. Production shows only a digest |

An action can't fail with an error you didn't list: that's a compile error. Add the error to `errors` so the browser gets it, or wrap the call in `Effect.orDie` to keep it on the server:

```ts
const user = yield* users.find(id).pipe(Effect.orDie)
```

## After a mutation

The `archiveJob` action above shows the usual steps:

1. `SignedIn` checks the session first, and redirects to `/login` without one. See [Guards and sign-in](./guards).
2. Do the work through a service.
3. Write a cookie with `Seam.setCookie`.
4. Revalidate with `Seam.revalidatePath`.
5. Redirect with `Nav.redirect`.

`Nav.redirect` has the type `Effect<never, Navigation>`, so `return yield*` it.

## Refreshing cached data

seam wraps Next.js's cache functions as Effects. The compiler checks where each one may run:

| Effect | Does | Works in |
| --- | --- | --- |
| `Seam.revalidatePath(path, type?)` | marks a path's data stale | actions, routes |
| `Seam.revalidateTag(tag, profile?)` | marks tagged data stale. The profile defaults to `"max"` | actions, routes |
| `Seam.updateTag(tag)` | expires tagged data at once, so this response shows the change | actions |
| `Seam.refresh` | reruns the page's dynamic work in this response | actions |

Calling `updateTag` in a route, or any of them in a page, is a compile error. Next.js would throw at runtime.

After a mutation, use `updateTag` when the user must see their own change at once. Use `revalidateTag` with `"max"` when a short delay is fine.
