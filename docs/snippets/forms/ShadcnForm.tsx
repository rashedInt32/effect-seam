// app/sign-up/SignUpForm.tsx
"use client"

import { useActionForm } from "effect-seam/client"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Field, FieldError, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { signUp } from "./actions"

export function SignUpForm() {
  const form = useActionForm(signUp)
  return (
    <form key={form.key} {...form.props}>
      <Field data-invalid={!!form.error("email")}>
        <FieldLabel htmlFor="email">Email</FieldLabel>
        <Input id="email" type="email" {...form.field("email")} />
        <FieldError>{form.error("email")}</FieldError>
      </Field>

      <Field data-invalid={!!form.error("password")}>
        <FieldLabel htmlFor="password">Password</FieldLabel>
        <Input id="password" type="password" {...form.field("password")} />
        <FieldError>{form.error("password")}</FieldError>
      </Field>

      <Field data-invalid={!!form.error("plan")}>
        <FieldLabel htmlFor="plan">Plan</FieldLabel>
        <Select {...form.field("plan", "free")}>
          {/* The red border is the trigger's, so it needs the mark. */}
          <SelectTrigger id="plan" aria-invalid={!!form.error("plan")}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="free">Free</SelectItem>
            <SelectItem value="pro">Pro</SelectItem>
          </SelectContent>
        </Select>
        <FieldError>{form.error("plan")}</FieldError>
      </Field>

      <Field orientation="horizontal">
        <Checkbox id="news" {...form.checkbox("news")} />
        <FieldLabel htmlFor="news">Send me news</FieldLabel>
      </Field>

      <Button type="submit" disabled={form.pending}>Sign up</Button>
    </form>
  )
}
