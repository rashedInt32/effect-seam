// lib/guards.ts
import { Nav } from "effect-seam"
import { Context, Effect } from "effect"
import { App } from "@/lib/app"
import { Sessions, type User } from "@/lib/sessions"

// The signed-in user, for every handler behind a guard.
export class CurrentUser
  extends Context.Service<CurrentUser, User>()("app/CurrentUser")
{}

// The session's user, or Unauthenticated when nobody is signed in.
const sessionUser = Effect.flatMap(Sessions, (sessions) => sessions.current)

// Pages, layouts and actions: signed-out visitors go to the login page.
export const SignedIn = App.with(
  CurrentUser,
  sessionUser.pipe(
    Effect.catchTag("Unauthenticated", () => Nav.redirect("/login")),
  ),
)

// Route handlers: signed-out callers get 401.
export const SignedInApi = App.with(
  CurrentUser,
  sessionUser.pipe(
    Effect.catchTag("Unauthenticated", () => Nav.unauthorized),
  ),
)

// Admins only. It runs after SignedIn, so CurrentUser is there.
export const Admin = SignedIn.with(
  Effect.gen(function*() {
    const user = yield* CurrentUser
    if (user.role !== "admin") return yield* Nav.forbidden
  }),
)
