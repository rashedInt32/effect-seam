"use client"

import { ActionResult, Sse } from "effect-seam/client"
import { useActionState, useEffect, useState } from "react"
import { Job, type JobStatus } from "@/lib/job"
import { submitJob } from "./actions"

const columns: ReadonlyArray<JobStatus> = ["queued", "processing", "completed", "failed"]

export function JobBoard() {
  const [jobs, setJobs] = useState<ReadonlyMap<string, Job>>(new Map())
  const [state, formAction, pending] = useActionState(submitJob, ActionResult.initial)

  useEffect(
    () => Sse.listen("/api/jobs/stream", Job, (job) => setJobs((previous) => new Map(previous).set(job.id, job))),
    [],
  )

  return (
    <>
      <form action={formAction}>
        <select name="type" defaultValue="resize-image">
          <option value="resize-image">resize-image</option>
          <option value="generate-report">generate-report</option>
          <option value="send-email">send-email</option>
        </select>
        <button type="submit" disabled={pending}>Add job</button>
        {ActionResult.isFailure(state) && state.error._tag === "QueueFull" && <p>Busy, try again shortly.</p>}
      </form>
      <div style={{ display: "flex", gap: 16 }}>
        {columns.map((column) => (
          <section key={column}>
            <h2>{column}</h2>
            {[...jobs.values()].filter((job) => job.status === column).map((job) => (
              <div key={job.id}>{job.id.slice(0, 8)} {job.type}</div>
            ))}
          </section>
        ))}
      </div>
    </>
  )
}
