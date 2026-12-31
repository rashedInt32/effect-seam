// app/jobs/[id]/page.tsx: Next.js and Effect, wired by hand
import { Context, Effect, Layer, ManagedRuntime, Result, Schema } from "effect"
import { notFound } from "next/navigation"

// The service. In a real app: lib/jobs.ts
interface Job {
  readonly title: string
  readonly status: string
}

const jobsById = new Map<string, Job>([
  ["1", { title: "Resize image", status: "done" }],
])

class JobNotFound extends Schema.TaggedError<JobNotFound>()(
  "JobNotFound",
  {},
) {}

class Jobs extends Context.Service<Jobs, {
  readonly find: (id: string) => Effect.Effect<Job, JobNotFound>
}>()("app/Jobs") {}

const JobsLive = Layer.succeed(Jobs, {
  find: (id) => {
    const job = jobsById.get(id)
    return job === undefined
      ? Effect.fail(new JobNotFound())
      : Effect.succeed(job)
  },
})

// The runtime. In a real app: lib/runtime.ts
// It lives on globalThis, so a dev reload doesn't build a second one.
// After you edit a service, it keeps the old code until you restart.
const pinned = globalThis as unknown as {
  __runtime?: ManagedRuntime.ManagedRuntime<Jobs, never>
}
const runtime = (pinned.__runtime ??= ManagedRuntime.make(JobsLive))

// The page
export default async function JobPage(props: {
  params: Promise<{ id: string }>
}) {
  const { id } = await props.params
  const result = await runtime.runPromise(
    Effect.flatMap(Jobs, (jobs) => jobs.find(id)).pipe(Effect.result),
  )
  // notFound() works by throwing, so it runs here, after the Effect.
  if (Result.isFailure(result)) notFound()
  const job = result.success
  return <h1>{job.title} is {job.status}</h1>
}
