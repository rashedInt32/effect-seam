// app/(signed-in)/layout.tsx
import { Effect } from "effect"
import { CurrentUser, SignedIn } from "@/lib/guards"

// Every page under (signed-in) renders inside this layout.
export default SignedIn.layout(
  Effect.fn("SignedInLayout")(function*({ children }) {
    // SignedIn checked the session first, so the user is here.
    const user = yield* CurrentUser
    return (
      <main>
        <p>Signed in as {user.name}</p>
        {children}
      </main>
    )
  }),
)
