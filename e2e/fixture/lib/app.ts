import { Nav, Seam } from "effect-seam"
import { Context, Effect, Layer } from "effect"
import { JobsLive } from "./jobs"
import { NotesLive } from "./notes"
import { ProbeLive } from "./services"
import { TickerLive } from "./ticker"

export const App = Seam.make(Layer.mergeAll(ProbeLive, JobsLive, NotesLive, TickerLive))

/** The signed-in user. The fixture trusts a plain cookie, which a real app never would. */
export class CurrentUser extends Context.Service<CurrentUser, { readonly name: string }>()("fixture/CurrentUser") {}

const fromCookie = (otherwise: Effect.Effect<never, Nav.Navigation>) =>
  Effect.gen(function*() {
    const name = yield* Seam.cookie("user")
    if (name === undefined) return yield* otherwise
    return CurrentUser.of({ name })
  })

// [24] Guarded apps, SPEC D23: pages redirect, routes answer 401.
export const SignedIn = App.with(CurrentUser, fromCookie(Nav.redirect("/login")))
export const SignedInApi = App.with(CurrentUser, fromCookie(Nav.unauthorized))
