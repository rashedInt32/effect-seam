"use client"

import { TextField } from "@/components/TextField"
import { Button } from "@/components/ui/button"
import { FieldError, FieldGroup } from "@/components/ui/field"
import { useActionForm } from "effect-seam/client"
import { signUp } from "./actions"

export function SignUpForm({ to }: { readonly to: string }) {
  const form = useActionForm(signUp)
  return (
    <form {...form.props}>
      <input type="hidden" name="to" value={to} />
      <FieldGroup>
        <TextField label="Name" autoComplete="name" error={form.error("name")} {...form.field("name")} />
        <TextField label="Email" type="email" autoComplete="email" error={form.error("email")} {...form.field("email")} />
        <TextField label="Password" help="At least 8 characters." type="password" autoComplete="new-password" error={form.error("password")} {...form.field("password")} />
        <FieldError>{form.error("")}</FieldError>
        <Button type="submit" disabled={form.pending} className="self-start">Sign up</Button>
      </FieldGroup>
    </form>
  )
}
