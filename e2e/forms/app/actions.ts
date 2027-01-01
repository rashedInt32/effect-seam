"use server"

import { Form } from "effect-seam"
import { Effect, Schema } from "effect"
import { App } from "@/lib/app"
import { Busy, SignUp } from "@/lib/signup"

// The email says how it ends. A success gives back what the server read.
export const signUp = App.action(
  { input: SignUp, errors: [Busy] },
  Effect.fn("signUp")(function*({ answer, avatar, ...input }) {
    if (input.email === "slow@x") yield* Effect.sleep("600 millis")
    if (input.email === "busy@x") return yield* new Busy({ email: input.email })
    if (input.email === "taken@x") return yield* Form.invalid({ email: "Already taken" })
    if (input.email === "size@x") return yield* Form.invalid({ size: "Sold out" })
    if (input.email === "closed@x") return yield* Form.invalid({ "": "Closed today" })
    return JSON.stringify({ ...input, avatar: avatar?.name ?? null })
  }),
)

export const save = App.action(
  { input: Schema.Struct({ title: Schema.String, body: Schema.String, out: Schema.optional(Schema.String) }) },
  Effect.fn("save")(function*(post) {
    if (post.title.startsWith("slow")) yield* Effect.sleep("600 millis")
    if (post.title.endsWith("bad")) return yield* Form.invalid({ title: "Not that one" })
    if (post.title.endsWith("closed")) return yield* Form.invalid({ "": "Closed today" })
    return JSON.stringify(post)
  }),
)

// What a plain form in a dialog posts to.
let notes = 0
export const addNote = App.action(Effect.sync(() => {
  notes += 1
}))
export const countNotes = App.action(Effect.sync(() => notes))
