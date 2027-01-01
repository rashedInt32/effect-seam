// lib/members/index.ts
import { Context, Effect, Layer, Ref } from "effect"
import type { SignUp } from "./schema"

export class Members extends Context.Service<Members, {
  readonly has: (email: string) => Effect.Effect<boolean>
  readonly add: (member: SignUp) => Effect.Effect<void>
}>()("app/Members") {}

// An in-memory version, for these samples.
export const MembersLive = Layer.effect(
  Members,
  Effect.gen(function*() {
    const emails = yield* Ref.make<ReadonlyArray<string>>(["ada@example.com"])
    return Members.of({
      has: (email) =>
        Effect.map(Ref.get(emails), (all) => all.includes(email)),
      add: ({ email }) => Ref.update(emails, (all) => [...all, email]),
    })
  }),
)
