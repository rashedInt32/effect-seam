// lib/members/schema.ts
import { Form } from "effect-seam/client"
import { Schema } from "effect"

export const SignUp = Schema.Struct({
  email: Schema.String.check(
    Schema.isPattern(/^[^\s@]+@[^\s@]+$/, {
      message: "Must be an email address",
    }),
  ),
  // Redacted, so it is never logged and never sent back.
  password: Schema.RedactedFromValue(
    Schema.String.check(Schema.isMinLength(8)),
  ),
  plan: Schema.Literals(["free", "pro"]),
  // Checked is true. Unchecked is false.
  news: Form.Checkbox,
})
export type SignUp = typeof SignUp.Type
