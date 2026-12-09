"use client"

import { ActionResult } from "@rashed.parvez/seam/client"
import { useActionState } from "react"
import { createJob } from "./actions"

export function ClientForm() {
  const [state, formAction, pending] = useActionState(createJob, ActionResult.initial)
  const errors = ActionResult.fieldErrors(state)
  return (
    <form action={formAction}>
      <input name="type" defaultValue="email" />
      {errors["type"]?.map((message) => <p key={message}>{message}</p>)}
      <input name="count" defaultValue="1" />
      {errors["count"]?.map((message) => <p key={message}>{message}</p>)}
      <button type="submit" disabled={pending}>create (client)</button>
      <output>
        {ActionResult.match(state, {
          onIdle: () => "idle",
          onSuccess: (job) => `created ${job.id}`,
          onFailure: (error) => (error._tag === "QueueFull" ? `busy, retry in ${error.retryAfterMs} ms` : "check the form"),
        })}
      </output>
    </form>
  )
}
