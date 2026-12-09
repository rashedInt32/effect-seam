// app/api/jobs/stats/route.ts
import { Seam } from "effect-seam"
import { Effect } from "effect"
import { App } from "@/lib/app"
import { Jobs } from "@/lib/jobs"

// Stats change slowly, so a CDN may keep them for a minute.
const caching = Seam.cacheControl({
  visibility: "public",
  maxAge: "1 minute",
  // After that, serve the old copy while a fresh one loads.
  staleWhileRevalidate: "1 day",
})

export const GET = App.route(Effect.gen(function*() {
  const jobs = yield* Jobs
  const recent = yield* jobs.recent
  return Response.json(
    { count: recent.length },
    { headers: { "Cache-Control": caching } },
  )
}))
