// app/jobs/[id]/page.tsx
import { Effect, Result } from "effect"
import { cookies } from "next/headers"
import { notFound, redirect } from "next/navigation"
import { Jobs } from "@/lib/jobs"
import { runtime } from "@/lib/runtime"
import { Sessions } from "@/lib/token-sessions"

export default async function JobPage(props: {
  params: Promise<{ id: string }>
}) {
  const { id } = await props.params
  const token = (await cookies()).get("session")?.value
  const result = await runtime.runPromise(
    Effect.gen(function*() {
      const sessions = yield* Sessions
      yield* sessions.current(token)
      const jobs = yield* Jobs
      return yield* jobs.find(id)
    }).pipe(Effect.result),
  )
  // redirect() and notFound() work by throwing. A catch-all inside the
  // Effect would swallow them, so they run out here, after the Effect.
  if (Result.isFailure(result)) {
    if (result.failure._tag === "Unauthenticated") redirect("/login")
    notFound()
  }
  const job = result.success
  return <h1>{job.type} is {job.status}</h1>
}
