// app/sign-up/SignUpForm.tsx
"use client"

import { ActionResult, useActionForm } from "effect-seam/client"
import { signUp } from "./actions"

export function SignUpForm() {
  const form = useActionForm(signUp)
  return (
    <form key={form.key} {...form.props}>
      <input type="email" {...form.field("email")} />
      <p>{form.error("email")}</p>

      <input type="password" {...form.field("password")} />
      <p>{form.error("password")}</p>

      <select {...form.field("plan", "free")}>
        <option value="free">Free</option>
        <option value="pro">Pro</option>
      </select>

      <input type="checkbox" {...form.checkbox("news")} />

      <button disabled={form.pending}>Sign up</button>
      {ActionResult.isSuccess(form.state) && (
        <p>Welcome, {form.state.value}</p>
      )}
    </form>
  )
}
