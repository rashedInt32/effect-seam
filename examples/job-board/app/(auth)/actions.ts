"use server"

import { App } from "@/lib/app"
import { Auth, TooManyGuests } from "@/lib/auth"
import { orKeepForm } from "@/lib/database"
import { Nav } from "effect-seam"
import { Effect, Redacted } from "effect"
import { GuestSignIn, SignIn, SignUp } from "./schema"

// The password is redacted until here, where it is opened for the service. Next.js
// may load Effect twice, and only the copy that hid a value can open it.
export const signUp = App.action(
  { input: SignUp },
  Effect.fn("signUp")(function*({ password, to, ...person }) {
    const auth = yield* Auth
    yield* auth.signUp({ ...person, password: Redacted.value(password) })
    return yield* Nav.redirect(to)
  }, orKeepForm),
)

export const signIn = App.action(
  { input: SignIn },
  Effect.fn("signIn")(function*({ email, password, to }) {
    const auth = yield* Auth
    yield* auth.signIn({ email, password: Redacted.value(password) })
    return yield* Nav.redirect(to)
  }, orKeepForm),
)

export const signInAsGuest = App.action(
  { input: GuestSignIn, errors: [TooManyGuests] },
  Effect.fn("signInAsGuest")(function*({ to }) {
    const auth = yield* Auth
    yield* auth.signInAsGuest.pipe(
      Effect.catchTag("DatabaseDown", (error) => Effect.die(error)),
    )
    return yield* Nav.redirect(to)
  }),
)

export const signOut = App.action(Effect.gen(function*() {
  const auth = yield* Auth
  yield* auth.signOut
  return yield* Nav.redirect("/")
}))
