// lib/cached-query.ts: unstable_cache for an Effect
import { unstable_cache } from "next/cache"
import { Effect } from "effect"
import { App } from "@/lib/app"
import { Jobs } from "@/lib/jobs"

export const cachedQuery = <Args extends ReadonlyArray<unknown>, A, E>(
  query: (...args: Args) => Effect.Effect<A, E, Jobs>,
  // Must be unique in the whole app. See below.
  key: string,
  options: { readonly tags: Array<string> },
) => {
  const cached = unstable_cache(
    (...args: Args) => App.run(query(...args)),
    [key],
    options,
  )
  return (...args: Args) => Effect.promise(() => cached(...args))
}

export const recentJobs = cachedQuery(
  () => Effect.flatMap(Jobs, (jobs) => jobs.recent),
  "recentJobs",
  { tags: ["jobs"] },
)
