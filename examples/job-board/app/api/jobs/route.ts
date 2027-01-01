import { App } from "@/lib/app"
import { Jobs } from "@/lib/jobs"
import { Search } from "@/lib/jobs/schema"
import { Seam } from "effect-seam"
import { Effect } from "effect"

// GET /api/jobs?q=baker&kind=part-time
// It asks as nobody, so the answer is the same for everyone and can be cached.
export const GET = App.route(
  { searchParams: Search },
  Effect.fn("GET /api/jobs")(function*(_request, { searchParams }) {
    const jobs = yield* Jobs
    const found = yield* jobs.search(searchParams, undefined)
    return Response.json(found.map(({ owner: _, ...job }) => job), {
      headers: {
        "cache-control": Seam.cacheControl({
          visibility: "public",
          sMaxAge: "1 minute",
        }),
      },
    })
  }),
)
