// app/(signed-in)/layout.tsx
import { Nav } from "effect-seam"
import { Effect } from "effect"
import { App } from "@/lib/app"
import { Sessions } from "@/lib/sessions"

// Every page under (signed-in) renders inside this layout.
export default App.layout(Effect.fn("SignedInLayout")(function*({ children }) {
  // Signed-out visitors go to the login page.
  const sessions = yield* Sessions
  const user = yield* sessions.current.pipe(
    Effect.catchTag("Unauthenticated", () => Nav.redirect("/login")),
  )
  return (
    <main>
      <p>Signed in as {user.name}</p>
      {children}
    </main>
  )
}))
