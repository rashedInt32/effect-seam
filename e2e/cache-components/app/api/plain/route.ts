import { Effect } from "effect"
import { App } from "@/lib/app"

// Reads nothing from the request, so next build prerenders it.
export const GET = App.route(Effect.sync(() => Response.json({ route: "plain" })))
