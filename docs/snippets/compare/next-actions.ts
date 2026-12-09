// app/jobs/actions.ts
"use server"

import { enqueue, QueueFullError } from "@/lib/db"

// The form reads this with useActionState. You write the type and keep it
// in step with the checks below.
export type SubmitState =
  | { readonly status: "idle" }
  | { readonly status: "submitted"; readonly id: string }
  | { readonly status: "invalid"; readonly field: string; readonly message: string }
  | { readonly status: "queue-full" }

export async function submitJob(
  _previous: SubmitState,
  formData: FormData,
): Promise<SubmitState> {
  // Every field arrives as a string or a File, or is missing.
  const { type, priority, note } = Object.fromEntries(formData)
  if (type !== "resize-image" && type !== "send-email") {
    return { status: "invalid", field: "type", message: "Pick a job type" }
  }
  if (typeof priority !== "string" || !/^-?\d+$/.test(priority)) {
    return { status: "invalid", field: "priority", message: "Use a whole number" }
  }
  if (typeof note !== "string" || note.length < 1 || note.length > 80) {
    return { status: "invalid", field: "note", message: "Use 1 to 80 characters" }
  }
  try {
    const job = await enqueue({ type, priority: Number(priority), note })
    return { status: "submitted", id: job.id }
  } catch (error) {
    if (error instanceof QueueFullError) return { status: "queue-full" }
    throw error
  }
}
