"use client"

import { Button } from "@/components/ui/button"
import { Field, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { useActionForm } from "effect-seam/client"
import { signIn } from "./actions"

export function SignInForm() {
  const form = useActionForm(signIn)
  return (
    <form {...form.props}>
      <FieldGroup>
        <Field data-invalid={form.error("email") !== undefined}>
          <FieldLabel htmlFor="email">Email</FieldLabel>
          <Input id="email" type="email" autoComplete="email" {...form.field("email")} />
          <FieldError>{form.error("email")}</FieldError>
        </Field>
        <Field data-invalid={form.error("password") !== undefined}>
          <FieldLabel htmlFor="password">Password</FieldLabel>
          <Input id="password" type="password" autoComplete="current-password" {...form.field("password")} />
          <FieldError>{form.error("password")}</FieldError>
        </Field>
        <FieldError>{form.error("")}</FieldError>
        <Button type="submit" disabled={form.pending} className="self-start">Sign in</Button>
      </FieldGroup>
    </form>
  )
}
