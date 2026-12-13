import { cacheLife } from "next/cache"
import { Effect } from "effect"
import { Traced } from "@/lib/app"

async function stamp() {
  "use cache"
  cacheLife({ stale: 30, revalidate: 1, expire: 3600 })
  return Math.random()
}

// Static, and next start regenerates it each second. Tracing must not fail that.
export const GET = Traced.route(Effect.map(Effect.promise(() => stamp()), (n) => Response.json({ n })))
