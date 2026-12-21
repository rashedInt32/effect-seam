import { cacheLife } from "next/cache"
import { Effect } from "effect"
import { Polling } from "@/lib/app"

async function stamp() {
  "use cache"
  cacheLife({ stale: 30, revalidate: 1, expire: 3600 })
  return Math.random()
}

// Static, so the first run under next start is a regeneration. That run
// builds the Polling layer, whose background fiber calls fetch.
export const GET = Polling.route(Effect.map(Effect.promise(() => stamp()), (n) => Response.json({ n })))
