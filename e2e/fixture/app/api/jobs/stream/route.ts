import { Seam } from "effect-seam"
import { Effect } from "effect"
import { App } from "@/lib/app"
import { Job } from "@/lib/job"
import { Jobs } from "@/lib/jobs"

export const dynamic = "force-dynamic"

// Server-sent events. Seam.sse runs the subscription before the opening
// comment flushes the headers, so a client that has them never misses a job.
export const GET = App.route(Effect.gen(function*() {
  const jobs = yield* Jobs
  return yield* Seam.sse(jobs.subscribe, Job)
}))
