"use server"

import { Effect, Schema } from "effect"
// A server file may read the client entry too, which holds a hook.
import { Form } from "effect-seam/client"
import { App, Counter } from "@/lib/app"

export const bump = App.action(
  { input: Schema.Struct({ by: Form.Optional(Schema.Int) }) },
  Effect.fn("bump")(function*() {
    return yield* (yield* Counter).next
  }),
)
