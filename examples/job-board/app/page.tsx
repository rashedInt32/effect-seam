import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { App, viewer } from "@/lib/app"
import { Jobs } from "@/lib/jobs"
import { JobKind, kinds, Search } from "@/lib/jobs/schema"
import { Effect } from "effect"
import Form from "next/form"
import Link from "next/link"

export default App.page(
  { searchParams: Search },
  Effect.fn("HomePage")(function*({ searchParams }) {
    const jobs = yield* Jobs
    const user = yield* Effect.orDie(viewer())
    const found = yield* jobs.search(searchParams, user?.id)
    return (
      <div className="flex flex-col gap-6">
        <Form action="/" className="flex gap-2">
          <Input
            // Another search is another box, also after Back.
            key={searchParams.q}
            name="q"
            maxLength={100}
            type="search"
            aria-label="Search jobs"
            placeholder="Title, company or place"
            defaultValue={searchParams.q}
          />
          {searchParams.kind !== undefined && (
            <input type="hidden" name="kind" value={searchParams.kind} />
          )}
          <Button type="submit" variant="outline">Search</Button>
        </Form>
        <nav aria-label="Kind of job" className="flex gap-4 text-sm">
          {[undefined, ...JobKind.literals].map((kind) => (
            <Link
              key={kind ?? "all"}
              aria-current={kind === searchParams.kind}
              className="text-muted-foreground aria-[current=true]:text-foreground aria-[current=true]:underline"
              href={{ query: { ...(searchParams.q ? { q: searchParams.q } : {}), ...(kind ? { kind } : {}) } }}
            >
              {kind === undefined ? "All" : kinds[kind]}
            </Link>
          ))}
        </nav>
        {found.length === 0 && <p>No jobs match that.</p>}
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
      </div>
    )
  }),
)
