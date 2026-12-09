// app/jobs/JobCount.tsx
"use client"

import { Effect } from "effect"
import { FetchHttpClient } from "effect/http"
import { HttpApiClient } from "effect/http-api"
import { useEffect, useState } from "react"
import { Api } from "@/lib/api-definition"

// A typed client, built from the same definition the server uses.
const countJobs = Effect.gen(function*() {
  const client = yield* HttpApiClient.make(Api)
  return yield* client.jobs.count()
}).pipe(Effect.provide(FetchHttpClient.layer))

export function JobCount() {
  const [count, setCount] = useState<number>()

  // Fetch once on mount, and cancel the request on unmount.
  useEffect(() => {
    const controller = new AbortController()
    Effect.runPromise(countJobs, { signal: controller.signal }).then(
      (result) => setCount(result.count),
      () => setCount(undefined),
    )
    return () => controller.abort()
  }, [])

  return <p>{count === undefined ? "Loading jobs" : `${count} jobs`}</p>
}
