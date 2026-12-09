// app/(signed-in)/account/page.tsx
import { Effect } from "effect"
import { CurrentUser, SignedIn } from "@/lib/guards"

// SignedIn checks the session before this runs.
export default SignedIn.page(Effect.fn("AccountPage")(function*() {
  const user = yield* CurrentUser
  return <h1>Hello, {user.name}</h1>
}))
