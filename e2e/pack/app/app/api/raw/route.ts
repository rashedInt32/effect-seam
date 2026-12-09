import { Effect, ManagedRuntime } from "effect"
import { Counter, CounterLive } from "@/lib/app"
import { timed } from "@/lib/timed"

export const dynamic = "force-dynamic"

// The hand-wired baseline seam is measured against.
const runtime = ManagedRuntime.make(CounterLive)

export const GET = timed(async () =>
  runtime.runPromise(Effect.gen(function*() {
    const n = yield* (yield* Counter).next
    return Response.json({ n })
  }))
)
