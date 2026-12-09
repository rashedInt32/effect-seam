"use client"

import { ActionResult } from "@rashed.parvez/seam/client"
import { useActionState } from "react"
import { bump } from "./actions"

export function Bump() {
  const [state, action, pending] = useActionState(bump, ActionResult.initial)
  return (
    <form action={action}>
      <button type="submit" disabled={pending}>bump</button>
      <output id="bump">
        {ActionResult.match(state, {
          onIdle: () => "idle",
          onSuccess: (n) => `bumped to ${n}`,
          onFailure: () => "failed",
        })}
      </output>
    </form>
  )
}
