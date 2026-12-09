// app/api/jobs/stream/route.ts
import { Effect } from "effect"
import { Seam } from "effect-seam"
import { App } from "@/lib/app"
import { Jobs } from "@/lib/jobs"
import { Job } from "@/lib/jobs/schema"

export const GET = App.route(Effect.gen(function*() {
  const jobs = yield* Jobs
  // Sends each job update to the browser as a server-sent event.
  return yield* Seam.sse(jobs.subscribe, Job)
}))
