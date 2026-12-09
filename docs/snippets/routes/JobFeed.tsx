// app/jobs/JobFeed.tsx
"use client"

import { Sse } from "effect-seam/client"
import { useEffect, useState } from "react"
import { Job } from "@/lib/jobs/schema"

export function JobFeed() {
  const [jobs, setJobs] = useState<ReadonlyArray<Job>>([])

  // Listen for updates. Sse.listen returns the cleanup that closes the stream.
  useEffect(
    () =>
      Sse.listen("/api/jobs/stream", Job, (job) =>
        setJobs((all) => [job, ...all])),
    [],
  )

  return (
    <ul>
      {jobs.map((job) => <li key={job.id}>{job.id} {job.status}</li>)}
    </ul>
  )
}
