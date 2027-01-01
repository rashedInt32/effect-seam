// An action, run without Next.js and without a database: lib/app is swapped
// for an app on test services, and the action doesn't notice.
import { Form } from "effect-seam"
import { SeamTest } from "effect-seam/testing"
import { Effect } from "effect"
import { expect, it, vi } from "vitest"

vi.mock("@/lib/app", async () => {
  const { Seam } = await import("effect-seam")
  const { Context, Layer } = await import("effect")
  const { JobNotFound } = await import("@/lib/jobs/schema")
  const { Jobs } = await import("@/lib/jobs")
  const { Auth } = await import("@/lib/auth")
  class CurrentUser extends Context.Service<CurrentUser, { readonly id: string }>()("test/CurrentUser") {}
  const ada = Effect.succeed({ id: "ada", name: "Ada" })
  const TestAuth = Layer.mock(Auth, { tidy: Effect.void })
  const TestJobs = Layer.succeed(Jobs, Jobs.of({
    search: () => Effect.succeed([]),
    find: () => Effect.fail(new JobNotFound()),
    save: (job, owner) =>
      job.id !== undefined ? Effect.fail(new JobNotFound())
        : job.title === "Twice" ? Form.invalid({ title: "You already posted this job" })
        : Effect.succeed(`new-job-of-${owner}`),
    remove: () => Effect.void,
  }))
  const App = Seam.make(Layer.mergeAll(TestAuth, TestJobs))
  return { App, CurrentUser, formUser: ada, SignedIn: App.with(CurrentUser, ada) }
})

const { saveJob } = await import("@/app/jobs/actions")
const job = {
  title: "Kite maker",
  company: "Upwind",
  location: "Tarifa",
  kind: "contract",
  salaryMin: "",
  salaryMax: "",
  description: "Make kites.",
} as const

it("goes to the new job", async () => {
  expect(await SeamTest.action(saveJob, job)).toMatchObject({
    _tag: "Navigated",
    navigation: { kind: "redirect", url: "/jobs/new-job-of-ada" },
  })
})

it("keeps the form open when the title was used before", async () => {
  expect(await SeamTest.action(saveJob, { ...job, title: "Twice" })).toMatchObject({
    result: { error: { issues: [{ path: ["title"], message: "You already posted this job" }] } },
  })
})

it("answers with a 404 for a job that is somebody else's", async () => {
  const id = "00000000-0000-4000-8000-000000000000"
  expect(await SeamTest.action(saveJob, { ...job, id })).toMatchObject({
    navigation: { kind: "notFound" },
  })
})
