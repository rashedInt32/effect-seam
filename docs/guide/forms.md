# Forms

`useActionForm` connects a form to an action. You say each field's name once. It fills in the rest, and a failed submit loses nothing.

## A form from start to end

The schema says what the form sends:

<<< @/snippets/lib/members/schema.ts

The action runs when it is valid. `Form.invalid` is for what a schema can't know, such as a taken email:

<<< @/snippets/forms/actions.ts

::: tip Open a redacted value in the action
To hand a password to a service, pass `Redacted.value(input.password)`. In production Next.js can load Effect twice, once for pages and once for routes. Only the copy that hid a value can open it, and a service may run on the other one.
:::

The form calls `useActionForm` with the action:

<<< @/snippets/forms/SignUpForm.tsx

What you get:

- **Nothing typed is lost.** After a failure every field keeps what it holds, a password and a chosen file too. React alone clears the form.
- **Each message is at its field**, in [words people read](./actions#words-for-every-form).
- **The focus goes to the first wrong field**, unless the person has gone on to something else. The field is marked with `aria-invalid`, so a screen reader says it is wrong.
- **A misspelled field doesn't compile.** The names come from the action's schema.
- **It works before JavaScript has loaded, and without it.** The page comes back filled in, with the messages. See [Without JavaScript](#without-javascript) for what UI libraries do there.

The hook adds about 1.6 KB to the browser, gzipped. Give a message `role="alert"` and a screen reader reads it out. shadcn's `FieldError` has it already.

## What the hook gives

| Name | Use |
| --- | --- |
| `form.props` | spread it on the `<form>` |
| `form.key` | give it to the `<form>` to clear it after a success. See [After a success](#after-a-success) |
| `form.field(name, default?)` | spread it on a field that holds text or one choice: an input, a textarea, a select, a radio group |
| `form.checkbox(name, { value?, checked? })` | spread it on a checkbox or a switch. With a `value`, on one box of a group, or on a plain radio |
| `form.error(name)` | the field's first message, or `undefined`. `form.error("")` is a message for the whole form |
| `form.errors` | every message by field name, for a library that takes them so |
| `form.state` | the action's typed result. Read it with the [`ActionResult` helpers](../reference/api#actionresult) |
| `form.pending` | `true` while the action runs |

A nested field uses its form name, like `form.field("address[zip]")`. A file input needs only its `name`, since a browser takes no default for one.

A group of checkboxes shares a name, and each box has its own value:

```tsx
{topics.map((topic) => <input key={topic} type="checkbox" {...form.checkbox("topics", { value: topic })} />)}
```

## With shadcn and other libraries

The hook gives plain props, so it works with any component that takes `name` and `defaultValue` or `defaultChecked`. Here is the same form with shadcn:

<<< @/snippets/forms/ShadcnForm.tsx

Put `aria-invalid` on the `SelectTrigger`. The `Select` around it shows nothing itself, so it drops the mark.

UI libraries don't agree on what a form reset does. Radix before 1.10 goes back to the first default a field had. Base UI can show one choice and send another. The hook never resets a form, so neither happens.

Base UI has a `Form` of its own that takes messages by field name. Give it `form.errors`:

<<< @/snippets/forms/BaseUiForm.tsx

I test native fields, Radix 1.10 and Base UI 1.10 in a real browser. shadcn's components wrap those two. I haven't tested React Aria, Mantine or MUI.

## Blame a field from your own code

`Form.invalid` takes messages by field name:

```ts
yield* Form.invalid({ email: "Already taken" })
yield* Form.invalid({ "address[zip]": ["We don't ship there", "Try another address"] })
yield* Form.invalid({ "": "Sign-ups are closed today" })
```

- It stops the program there. Use `return yield*`, so TypeScript knows.
- It can sit deep in a service. The action needs no entry in `errors` for it.
- A field the input doesn't have is a compile error. What you write in brackets isn't checked.
- A service that does this has `Form.Invalid<"email">` in its error type.
- In a [route](./routes) it answers the same 400 as bad input.
- It is never logged or reported, since nothing is broken.

The message goes out as you wrote it, so keep private details out of it.

## After a success

With `key={form.key}`, the form starts over. That suits a form that adds something.

Leave the key out of a form that edits something. It then keeps its text:

```tsx
<form {...form.props}>
  <input {...form.field("title", post.title)} />
</form>
```

If the action ends with `Nav.redirect`, neither matters.

::: warning With Cache Components, give an edit form a key of its own
Next.js then keeps a page you leave. When you come back, a field that was kept ignores the new text, and the next save would bring the old text back. React's own forms do the same. Make the component start over when its data changed:

```tsx
<EditPost key={post.updatedAt} post={post} />
```
:::

## Without JavaScript

The form posts like any other, also in the moment before JavaScript has loaded. When it fails, the server writes the text back into the page.

That is as good as the fields are. Plain HTML fields all work. Radix's `Select`, and so shadcn's, sends nothing until JavaScript runs, so a required one fails with `Required`. Use a plain `<select>`, or shadcn's `NativeSelect`, where that matters.

Some things the server never sends back:

- files
- fields that aren't in the schema
- a field that is `Schema.Redacted` or `Schema.RedactedFromValue`, or that holds one
- a field named like a secret, such as `password`, `apiKey`, `pin`, `cvc` or `accessToken`. If a field was renamed on its way and something in the schema is redacted, nothing goes back at all
- text past 256 KB in all

The names are a safety net. Use `Schema.RedactedFromValue` for everything private, as the sign-up schema does.

With JavaScript on, the text stays in the browser and none of this applies.

## An id or another fixed value

Send it as a hidden field:

```tsx
<input type="hidden" name="id" value={post.id} />
```

Anyone can change it before it is sent. Check in the action that the person may touch that row. The same goes for a value bound with `.bind`, which seam doesn't support.

## What it doesn't do

Checks while typing, adding and removing rows, and steps over several pages are up to you, or to a form library.

You can also use React's own `useActionState`. See [Call it three ways](./actions#call-it-three-ways).
