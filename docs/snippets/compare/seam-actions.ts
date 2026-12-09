// app/jobs/actions.ts
"use server"

import { Effect } from "effect"
import { App } from "@/lib/app"
import { Jobs } from "@/lib/jobs"
import { NewJob, QueueFull } from "@/lib/jobs/schema"

// One schema for data calls and form posts. The result type,
// field errors included, comes from `input` and `errors`.
export const submitJob = App.action(
  { input: NewJob, errors: [QueueFull] },
  Effect.fn("submitJob")(function*(input) {
    const jobs = yield* Jobs
    const job = yield* jobs.submit(input)
    return { id: job.id }
  }),
)
