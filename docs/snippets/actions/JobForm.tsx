// app/jobs/JobForm.tsx
"use client"

import { ActionResult } from "effect-seam/client"
import { useActionState } from "react"
import { submitJob } from "./actions"

export function JobForm() {
  const [state, formAction, pending] = useActionState(
    submitJob,
    ActionResult.initial,
  )
  const errors = ActionResult.fieldErrors(state)
  return (
    <form action={formAction}>
      <select name="type">
        <option value="resize-image">Resize an image</option>
        <option value="send-email">Send an email</option>
      </select>
      <input name="priority" defaultValue="1" />
      <input name="note" />
      {errors.note?.map((message) => <p key={message}>{message}</p>)}
      {ActionResult.isFailure(state) && state.error._tag === "QueueFull" && (
        <p>Busy, try again shortly.</p>
      )}
      {ActionResult.isSuccess(state) && <p>Queued job {state.value.id}</p>}
      <button type="submit" disabled={pending}>Add job</button>
    </form>
  )
}
