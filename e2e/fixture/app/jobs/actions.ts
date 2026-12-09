"use server"

import { Effect } from "effect"
import { App } from "@/lib/app"
import { NewJob } from "@/lib/job"
import { Jobs } from "@/lib/jobs"
import { QueueFull } from "@/lib/services"

// Replaces next-effect's POST /api/jobs for the page: decoded input, typed errors.
export const submitJob = App.action(
  { input: NewJob, errors: [QueueFull] },
  Effect.fn("submitJob")(function*({ type }) {
    const jobs = yield* Jobs
    const job = yield* jobs.submit(type)
    return { id: job.id, type: job.type }
  }),
)
