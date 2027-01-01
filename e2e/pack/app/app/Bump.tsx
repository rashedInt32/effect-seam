"use client"

import { ActionResult, useActionForm } from "effect-seam/client"
import { bump } from "./actions"

export function Bump() {
  const form = useActionForm(bump)
  return (
    <form key={form.key} {...form.props}>
      <input type="hidden" {...form.field("by", 1)} />
      <button type="submit" disabled={form.pending}>bump</button>
      <output id="bump">
        {ActionResult.match(form.state, {
          onIdle: () => "idle",
          onSuccess: (n) => `bumped to ${n}`,
          onFailure: () => "failed",
        })}
      </output>
    </form>
  )
}
