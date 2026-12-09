// app/api/me/route.ts
import { Effect } from "effect"
import { CurrentUser, SignedInApi } from "@/lib/guards"

// A caller without a session gets 401 before this runs.
export const GET = SignedInApi.route(Effect.gen(function*() {
  const user = yield* CurrentUser
  return Response.json({ id: user.id, name: user.name })
}))
