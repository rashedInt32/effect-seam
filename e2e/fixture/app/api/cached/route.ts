import { Seam } from "effect-seam"
import { Effect } from "effect"
import { App } from "@/lib/app"

export const dynamic = "force-dynamic"

// [26] A route sets its own Cache-Control, and next start keeps it.
export const GET = App.route(Effect.sync(() =>
  Response.json({ ok: true }, {
    headers: {
      "Cache-Control": Seam.cacheControl({ visibility: "public", maxAge: "1 minute", staleWhileRevalidate: "1 day" }),
    },
  })
))
