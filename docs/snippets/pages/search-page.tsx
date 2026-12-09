// app/jobs/search/page.tsx
import { Effect, Schema } from "effect"
import { App } from "@/lib/app"
import { Jobs } from "@/lib/jobs"

export default App.page(
  {
    // Both are optional, so /jobs/search works without a query.
    searchParams: Schema.Struct({
      status: Schema.optional(
        Schema.Literals(["queued", "processing", "done"]),
      ),
      // ?limit=5 arrives as a string and decodes to a number.
      limit: Schema.optional(Schema.Int),
    }),
  },
  Effect.fn("SearchPage")(function*({ searchParams }) {
    const jobs = yield* Jobs
    const recent = yield* jobs.recent
    const { status, limit } = searchParams
    const shown = recent
      .filter((job) => status === undefined || job.status === status)
      .slice(0, limit ?? 10)
    return <p>{shown.length} jobs</p>
  }),
)
