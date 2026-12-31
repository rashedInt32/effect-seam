// app/jobs/[id]/page.tsx: Next.js and Effect, through seam
import { Nav, Seam } from "effect-seam"
import { Context, Effect, Layer, Schema } from "effect"

// The service, the same as before. In a real app: lib/jobs.ts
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

// The app. In a real app: lib/app.ts
// seam owns the runtime. After you edit a service, the next request
// runs the new code.
const App = Seam.make(JobsLive)

// The page
export default App.page(
  { params: Schema.Struct({ id: Schema.String }) },
  Effect.fn("JobPage")(function*({ params }) {
    // JobNotFound becomes the 404 page, inside the Effect.
    const job = yield* Effect.flatMap(Jobs, (jobs) => jobs.find(params.id)).pipe(
      Effect.catchTag("JobNotFound", () => Nav.notFound),
    )
    return <h1>{job.title} is {job.status}</h1>
  }),
)
