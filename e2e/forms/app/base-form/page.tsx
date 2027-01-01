"use client"

// Base UI's own Form takes the errors by field name, and drops one once its field changes.
import { Field } from "@base-ui/react/field"
import { Form } from "@base-ui/react/form"
import { useActionForm } from "effect-seam/client"
import { useState } from "react"
import { signUp } from "../actions"
import { Result } from "../Result"

export default function Page() {
  const form = useActionForm(signUp)
  const [renders, setRenders] = useState(0)
  return (
    <Form key={form.key} {...form.props} errors={form.errors}>
      <Field.Root name="email">
        <Field.Control id="email" {...form.field("email")} />
        <Field.Error id="email-error" />
      </Field.Root>
      <Field.Root name="age">
        <Field.Control id="age" {...form.field("age", 18)} />
        <Field.Error id="age-error" />
      </Field.Root>
      <button id="render" type="button" onClick={() => setRenders(renders + 1)}>Render {renders}</button>
      <button id="go" disabled={form.pending}>Sign up</button>
      <Result state={form.state} whole={form.error("")} />
    </Form>
  )
}
