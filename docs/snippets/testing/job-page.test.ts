// app/jobs/[id]/page.test.ts
import { expect, it } from "@effect/vitest"
import { SeamTest } from "effect-seam/testing"
import { Effect } from "effect"
import { App } from "@/lib/app"
import { Jobs } from "@/lib/jobs"
import JobPage from "@/pages/job-page"

it("renders a job that exists", async () => {
  const job = await App.run(Effect.gen(function*() {
    const jobs = yield* Jobs
    return yield* jobs.submit({ type: "send-email", priority: 1, note: "hi" })
  }))
  const outcome = await SeamTest.page(JobPage, { params: { id: job.id } })
  expect(outcome._tag).toBe("Rendered")
})

it("answers 404 for a job that doesn't", async () => {
  const outcome = await SeamTest.page(JobPage, { params: { id: "nope" } })
  expect(outcome).toMatchObject({ _tag: "Navigated", navigation: { kind: "notFound" } })
})
