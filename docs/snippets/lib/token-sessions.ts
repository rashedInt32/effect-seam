// lib/token-sessions.ts: without seam, a service can't read the request,
// so every caller reads the cookie and passes the token in
import { Context, Effect, Layer, Schema } from "effect"

export interface User {
  readonly id: string
  readonly name: string
}

export class Unauthenticated
  extends Schema.TaggedError<Unauthenticated>()("Unauthenticated", {})
{}

export class Sessions extends Context.Service<Sessions, {
  readonly current: (token: string | undefined) => Effect.Effect<User, Unauthenticated>
}>()("app/Sessions") {}

export const SessionsLive = Layer.sync(Sessions, () => {
  const store = new Map<string, User>()
  return Sessions.of({
    current: (token) => {
      const user = token === undefined ? undefined : store.get(token)
      return user === undefined ? Effect.fail(new Unauthenticated()) : Effect.succeed(user)
    },
  })
})
