import { Schema } from "effect"

const Email = Schema.Trim.check(
  Schema.isPattern(/^\S+@\S+\.\S+$/, { message: "Must be an email address" }),
  Schema.isMaxLength(200),
)

export const SignUp = Schema.Struct({
  name: Schema.Trim.check(Schema.isMinLength(1), Schema.isMaxLength(60)),
  email: Email,
  // Redacted, so no log line and no page ever holds it.
  password: Schema.RedactedFromValue(
    Schema.String.check(Schema.isMinLength(8), Schema.isMaxLength(128)),
  ),
})

export const SignIn = Schema.Struct({
  email: Email,
  password: Schema.RedactedFromValue(
    Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(128)),
  ),
})
