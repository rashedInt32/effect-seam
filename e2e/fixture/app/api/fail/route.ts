import { Effect } from "effect"
import { App } from "@/lib/app"
import { Secret } from "@/lib/services"

export const dynamic = "force-dynamic"

export const GET = App.route(Effect.fail(new Secret({ detail: "db-password-123" })))
