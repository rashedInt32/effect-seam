import { SearchBox } from "@/components/SearchBox"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import { App, viewer } from "@/lib/app"
import { Jobs, MOST } from "@/lib/jobs"
import { JobKind, kinds, Search } from "@/lib/jobs/schema"
import { Effect } from "effect"
import Link from "next/link"
import { Suspense } from "react"
import Loading from "./loading"

// The part that waits for the database. The box above it stays as it is, so
// nobody loses a letter while the list changes.
const Results = App.page(
  { searchParams: Search },
  Effect.fn("Results")(function*({ searchParams: { kind: chosen, q } }) {
    const jobs = yield* Jobs
    const user = yield* Effect.orDie(viewer())
    const found = yield* jobs.search({ kind: chosen, q }, user?.id)
    return (
      <>
        <nav aria-label="Kind of job" className="flex gap-4 text-sm">
          {[undefined, ...JobKind.literals].map((kind) => (
            <Link
              key={kind ?? "all"}
              aria-current={kind === chosen}
              className="text-muted-foreground aria-[current=true]:text-foreground aria-[current=true]:underline"
              href={{ pathname: "/", query: { ...(q ? { q } : {}), ...(kind ? { kind } : {}) } }}
            >
              {kind === undefined ? "All" : kinds[kind]}
            </Link>
          ))}
        </nav>
        <p role="status" className="text-sm text-muted-foreground">
          {found.length === 0
            ? "No jobs match that."
            : found.length === 1
            ? "1 job"
            : found.length === MOST
            ? `The newest ${MOST} jobs. Search to find others.`
            : `${found.length} jobs`}
        </p>
        <ul className="divide-y">
          {found.map((job) => (
            <li key={job.id}>
              <Link href={`/jobs/${job.id}`} className="flex flex-col gap-1 py-4 hover:underline">
                <span className="flex items-center gap-2 font-medium">
                  {job.title}
                  {job.owner !== null && job.owner === user?.id && <Badge variant="secondary">Yours</Badge>}
                </span>
                <span className="text-sm text-muted-foreground">
                  {job.company} · {job.location}{job.remote && " · Remote"} · {kinds[job.kind]}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </>
    )
  }),
)

export default function HomePage(props: PageProps<"/">) {
  return (
    <div className="flex flex-col gap-6">
      <Suspense fallback={<Input disabled aria-label="Search jobs" />}>
        <SearchBox />
      </Suspense>
      <Suspense fallback={<Loading />}>
        <Results {...props} />
      </Suspense>
    </div>
  )
}
