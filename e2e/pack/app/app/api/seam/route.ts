import { Effect } from "effect"
import { App, Counter } from "@/lib/app"
import { timed } from "@/lib/timed"

export const dynamic = "force-dynamic"

export const GET = timed(App.route(Effect.gen(function*() {
  const n = yield* (yield* Counter).next
  return Response.json({ n })
})))
