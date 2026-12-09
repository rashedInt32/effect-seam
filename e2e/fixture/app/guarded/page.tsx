import { Effect } from "effect"
import { CurrentUser, SignedIn } from "@/lib/app"
import { log } from "@/lib/log"

// [24] Runs only when the guard found a user.
export default SignedIn.page(Effect.fn("GuardedPage")(function*() {
  const user = yield* CurrentUser
  log({ ev: "guarded", src: "page", name: user.name })
  return <p id="user">{user.name}</p>
}))
