// lib/sessions.ts
import { Seam } from "effect-seam"
import { Context, Effect, Layer, Schema } from "effect"

export interface User {
  readonly id: string
  readonly name: string
  readonly role: "member" | "admin"
}

// Nobody is signed in.
export class Unauthenticated
  extends Schema.TaggedError<Unauthenticated>()("Unauthenticated", {})
{}

export class Sessions extends Context.Service<Sessions, {
  /** The signed-in user. It reads the request, so the caller provides it. */
  readonly current: Effect.Effect<User, Unauthenticated, Seam.RequestContext>
}>()("app/Sessions") {}

export const SessionsLive = Layer.sync(Sessions, () => {
  // Stands in for your session store.
  // The cookie holds an opaque random token, never a user id.
  const store = new Map<string, User>()
  return Sessions.of({
    current: Effect.gen(function*() {
      // Read the token from the request's cookie, then look it up.
      const token = yield* Seam.cookie("session")
      const user = token === undefined ? undefined : store.get(token)
      if (user === undefined) return yield* new Unauthenticated()
      return user
    }),
  })
})
