// app/jobs/[id]/page.test.ts
import { expect, it } from "@effect/vitest"
import { SeamTest } from "effect-seam/testing"
import { Effect } from "effect"
import { App } from "@/lib/app"
import { Jobs } from "@/lib/jobs"
import JobPage from "@/pages/job-page"

it("renders a job that exists", async () => {
  // Add a job through the app's own runtime.
  const job = await App.run(Effect.gen(function*() {
    const jobs = yield* Jobs
    return yield* jobs.submit({ type: "send-email", priority: 1, note: "hi" })
  }))
  // Render the page without a Next.js server.
  const outcome = await SeamTest.page(JobPage, { params: { id: job.id } })
  expect(outcome._tag).toBe("Rendered")
})

it("answers 404 for a job that doesn't", async () => {
  const outcome = await SeamTest.page(JobPage, { params: { id: "nope" } })
  // A navigation comes back as a value you can check.
  expect(outcome).toMatchObject({
    _tag: "Navigated",
    navigation: { kind: "notFound" },
  })
})
