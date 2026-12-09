import { Effect } from "effect"
import { redirect } from "next/navigation"
import { App } from "@/lib/app"

export const dynamic = "force-dynamic"

// Next's own redirect, wrapped by tryPromise: seam's safety net must unwrap it.
export default App.page(Effect.tryPromise(async () => redirect("/")))
