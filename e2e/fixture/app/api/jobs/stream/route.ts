import { Effect, Schema, Stream } from "effect"
import { App } from "@/lib/app"
import { JobJson } from "@/lib/job"
import { Jobs } from "@/lib/jobs"

export const dynamic = "force-dynamic"

const toEvent = Schema.encodeSync(JobJson)

// Server-sent events. The opening comment goes out only after the
// subscription exists: it flushes the headers, so a client that waits for
// them never misses a job submitted right after.
export const GET = App.route(Effect.gen(function*() {
  const jobs = yield* Jobs
  const events = Stream.unwrap(Effect.gen(function*() {
    const updates = yield* jobs.subscribe
    return Stream.make(": connected\n\n").pipe(
      Stream.concat(updates.pipe(Stream.map((job) => `data: ${toEvent(job)}\n\n`))),
    )
  }))
  const body = yield* Stream.toReadableStreamEffect(Stream.encodeText(events))
  return new Response(body, {
    headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform" },
  })
}))
