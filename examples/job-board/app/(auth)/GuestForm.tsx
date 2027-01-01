"use client"

import { Button } from "@/components/ui/button"
import { FieldError } from "@/components/ui/field"
import { ActionResult, useActionForm } from "effect-seam/client"
import { signInAsGuest } from "./actions"

// Only the demo shows this.
export function GuestForm({ to }: { readonly to: string }) {
  const form = useActionForm(signInAsGuest)
  return (
    <form {...form.props} className="flex flex-col items-start gap-4">
      <input type="hidden" name="to" value={to} />
      <p>
        Look around and post a job of your own. Only you see what you post. It is
        gone after a day, or when you sign out.
      </p>
      <Button type="submit" disabled={form.pending}>Try it as a guest</Button>
      <FieldError>
        {ActionResult.isFailure(form.state) && "Many people are trying it right now. Come back in an hour."}
      </FieldError>
    </form>
  )
}
