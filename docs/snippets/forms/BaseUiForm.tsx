// app/sign-up/SignUpForm.tsx
"use client"

import { Field } from "@base-ui/react/field"
import { Form } from "@base-ui/react/form"
import { useActionForm } from "effect-seam/client"
import { signUp } from "./actions"

export function SignUpForm() {
  const form = useActionForm(signUp)
  return (
    <Form key={form.key} {...form.props} errors={form.errors}>
      <Field.Root name="email">
        <Field.Label>Email</Field.Label>
        <Field.Control type="email" {...form.field("email")} />
        <Field.Error />
      </Field.Root>
      <button disabled={form.pending}>Sign up</button>
    </Form>
  )
}
