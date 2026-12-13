import { Seam } from "effect-seam"
import { Effect } from "effect"
import { App } from "@/lib/app"

// Reads a header, so it runs per request.
export const GET = App.route(Effect.map(Seam.header("x-echo"), (echo) => Response.json({ echo: echo ?? null })))
