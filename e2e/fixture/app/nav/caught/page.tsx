import { Nav } from "@rashed.parvez/seam"
import { Effect } from "effect"
import { App } from "@/lib/app"
import { Secret } from "@/lib/services"

export const dynamic = "force-dynamic"

// Handling another error with catchTag must not swallow the redirect.
export default App.page(
  Effect.gen(function*() {
    yield* Nav.redirect("/")
    return yield* new Secret({ detail: "never" })
  }).pipe(Effect.catchTag("Secret", () => Effect.succeed(<main>swallowed</main>))),
)
