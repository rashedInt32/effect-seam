"use client"

import { ActionResult } from "@rashed.parvez/seam/client"
import { Option, Schema } from "effect"
import { useActionState, useEffect, useState } from "react"
import { type Job, JobJson, type JobStatus } from "@/lib/job"
import { submitJob } from "./actions"

const decodeJob = Schema.decodeUnknownOption(JobJson)

const columns: ReadonlyArray<JobStatus> = ["queued", "processing", "completed", "failed"]

export function JobBoard() {
  const [jobs, setJobs] = useState<ReadonlyMap<string, Job>>(new Map())
  const [state, formAction, pending] = useActionState(submitJob, ActionResult.initial)

  useEffect(() => {
    const source = new EventSource("/api/jobs/stream")
    source.onmessage = (event) => {
      Option.map(decodeJob(event.data), (job) => setJobs((previous) => new Map(previous).set(job.id, job)))
    }
    return () => source.close()
  }, [])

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
