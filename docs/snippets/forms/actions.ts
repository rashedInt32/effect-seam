// app/sign-up/actions.ts
"use server"

import { Form } from "effect-seam"
import { Effect } from "effect"
import { Members } from "@/lib/members"
import { SignUp } from "@/lib/members/schema"
import { App } from "./app"

export const signUp = App.action(
  { input: SignUp },
  Effect.fn("signUp")(function*(input) {
    const members = yield* Members
    // The schema can't know this. Your code can.
    if (yield* members.has(input.email)) {
      return yield* Form.invalid({ email: "Already taken" })
    }
    yield* members.add(input)
    return input.email
  }),
)
