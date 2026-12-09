// lib/jobs/jobs.test.ts
import { expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { Jobs, JobsLive } from "@/lib/jobs"

it.effect("submits a job", () =>
  Effect.gen(function*() {
    const jobs = yield* Jobs
    const job = yield* jobs.submit({
      type: "send-email",
      priority: 1,
      note: "hi",
    })
    expect(job.status).toBe("queued")
    expect(yield* jobs.count).toBe(1)
  }).pipe(Effect.provide(JobsLive)))
