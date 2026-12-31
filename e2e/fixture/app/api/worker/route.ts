import { Effect } from "effect"
import { WorkerApp } from "@/lib/worker"

export const dynamic = "force-dynamic"

export const GET = WorkerApp.route(Effect.sync(() => new Response("ok")))
