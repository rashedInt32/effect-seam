// app/(signed-in)/layout.tsx
import { Nav } from "effect-seam"
import { Effect } from "effect"
import { App } from "@/lib/app"
import { Sessions } from "@/lib/sessions"

export default App.layout(Effect.fn("SignedInLayout")(function*({ children }) {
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
