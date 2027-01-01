// app/jobs/JobForm.tsx
"use client"

import { ActionResult, useActionForm } from "effect-seam/client"
import { submitJob } from "./actions"

export function JobForm() {
  // form.state is the action's last result, typed from submitJob.
  const form = useActionForm(submitJob)
  return (
    <form key={form.key} {...form.props}>
      <select {...form.field("type")}>
        <option value="resize-image">Resize an image</option>
        <option value="send-email">Send an email</option>
      </select>
      <input {...form.field("priority", 1)} />
      <p>{form.error("priority")}</p>
      <input {...form.field("note")} />
      <p>{form.error("note")}</p>
      {ActionResult.isFailure(form.state) &&
        form.state.error._tag === "QueueFull" && (
        <p>Busy, try again shortly.</p>
      )}
      {ActionResult.isSuccess(form.state) && (
        <p>Queued job {form.state.value.id}</p>
      )}
      <button type="submit" disabled={form.pending}>Add job</button>
    </form>
  )
}
