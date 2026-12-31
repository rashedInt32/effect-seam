import { Effect } from "effect"
import { App } from "@/lib/app"

// The harness calls this first, so under next start the routes' copy of seam
// builds the runtime that the pages then run on.
export const GET = App.route(Effect.sync(() => new Response("ok")))
