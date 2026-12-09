import { Effect } from "effect"
import { CurrentUser, SignedInApi } from "@/lib/app"
import { log } from "@/lib/log"

// [24] Runs only when the guard found a user.
export const GET = SignedInApi.route(Effect.map(CurrentUser, (user) => {
  log({ ev: "guarded", src: "route", name: user.name })
  return Response.json({ name: user.name })
}))
