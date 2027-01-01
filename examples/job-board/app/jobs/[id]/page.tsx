import { Button, buttonVariants } from "@/components/ui/button"
import { App, findJob, viewer } from "@/lib/app"
import { type Job, JobId, kinds } from "@/lib/jobs/schema"
import { Effect, Schema } from "effect"
import type { Metadata } from "next"
import Link from "next/link"
import { removeJob } from "../actions"

const params = Schema.Struct({ id: JobId })

const money = new Intl.NumberFormat("en")
const salary = ({ salaryMax, salaryMin }: Job) =>
  salaryMin !== null && salaryMax !== null
    ? `${money.format(salaryMin)} to ${money.format(salaryMax)}`
    : salaryMin !== null
    ? `From ${money.format(salaryMin)}`
    : salaryMax !== null
    ? `Up to ${money.format(salaryMax)}`
    : "Not said"

export default App.page(
  { params },
  Effect.fn("JobPage")(function*({ params }) {
    // The metadata below asks for the same job. It is read once.
    const job = yield* findJob(params.id)
    const user = yield* Effect.orDie(viewer())
    return (
      <article className="flex flex-col gap-6">
        <header className="flex flex-col gap-1">
          <h1 className="text-2xl font-medium">{job.title}</h1>
          <p className="text-muted-foreground">
            {job.company} · {job.location}{job.remote && " · Remote"}
          </p>
        </header>
        <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1 text-sm">
          <dt className="text-muted-foreground">Kind</dt>
          <dd>{kinds[job.kind]}</dd>
          <dt className="text-muted-foreground">Salary</dt>
          <dd>{salary(job)}</dd>
        </dl>
        <p className="whitespace-pre-wrap">{job.description}</p>
        {job.owner !== null && job.owner === user?.id && (
          <form action={removeJob} className="flex gap-2">
            <input type="hidden" name="id" value={job.id} />
            <Link href={`/jobs/${job.id}/edit`} className={buttonVariants({ variant: "outline" })}>
              Edit
            </Link>
            <Button variant="destructive" type="submit">Delete</Button>
          </form>
        )}
      </article>
    )
  }),
)

export const generateMetadata = App.fn(
  { params },
  Effect.fn("JobMetadata")(function*({ params }) {
    const job = yield* findJob(params.id)
    const metadata: Metadata = { title: `${job.title} at ${job.company}` }
    return metadata
  }),
)
