"use client"

import { TextField } from "@/components/TextField"
import { Button } from "@/components/ui/button"
import { FieldError, FieldGroup } from "@/components/ui/field"
import { useActionForm } from "effect-seam/client"
import { signIn } from "./actions"

export function SignInForm({ to }: { readonly to: string }) {
  const form = useActionForm(signIn)
  return (
    <form {...form.props}>
      <input type="hidden" name="to" value={to} />
      <FieldGroup>
        <TextField label="Email" type="email" autoComplete="email" error={form.error("email")} {...form.field("email")} />
        <TextField label="Password" type="password" autoComplete="current-password" error={form.error("password")} {...form.field("password")} />
        <FieldError>{form.error("")}</FieldError>
        <Button type="submit" disabled={form.pending} className="self-start">Sign in</Button>
      </FieldGroup>
    </form>
  )
}
