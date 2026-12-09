// app/jobs/QuickSubmit.tsx
"use client"

import { ActionResult } from "effect-seam/client"
import { submitJob } from "./actions"

export function QuickSubmit() {
  const onClick = async () => {
    const result = await submitJob({
      type: "send-email",
      priority: 1,
      note: "weekly digest",
    })
    if (ActionResult.isSuccess(result)) {
      console.log("queued", result.value.id)
    } else if (result.error._tag === "QueueFull") {
      console.log("busy, retry in", result.error.retryAfterMs)
    } else {
      console.log("invalid input", result.error.issues)
    }
  }
  return <button type="button" onClick={onClick}>Send the digest</button>
}
