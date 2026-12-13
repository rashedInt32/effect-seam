import { Effect } from "effect"
import { Traced } from "@/lib/app"

// Reads nothing either. Tracing must not make it dynamic.
export const GET = Traced.route(Effect.sync(() => Response.json({ route: "traced" })))
