"use client"

import { Button } from "@/components/ui/button"
import { Field, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { useActionForm } from "effect-seam/client"
import { signUp } from "./actions"

export function SignUpForm() {
  const form = useActionForm(signUp)
  return (
    <form {...form.props}>
      <FieldGroup>
        <Field data-invalid={form.error("name") !== undefined}>
          <FieldLabel htmlFor="name">Name</FieldLabel>
          <Input id="name" autoComplete="name" {...form.field("name")} />
          <FieldError>{form.error("name")}</FieldError>
        </Field>
        <Field data-invalid={form.error("email") !== undefined}>
          <FieldLabel htmlFor="email">Email</FieldLabel>
          <Input id="email" type="email" autoComplete="email" {...form.field("email")} />
          <FieldError>{form.error("email")}</FieldError>
        </Field>
        <Field data-invalid={form.error("password") !== undefined}>
          <FieldLabel htmlFor="password">Password</FieldLabel>
          <Input id="password" type="password" autoComplete="new-password" {...form.field("password")} />
          <FieldError>{form.error("password")}</FieldError>
        </Field>
        <FieldError>{form.error("")}</FieldError>
        <Button type="submit" disabled={form.pending} className="self-start">Sign up</Button>
      </FieldGroup>
    </form>
  )
}
