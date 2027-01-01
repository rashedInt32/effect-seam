import { Schema } from "effect"

// Each part stops where the next begins, so a long text can't make it slow.
// With `\S+@\S+`, a few thousand characters would hold up the server.
const EMAIL = /^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/
const Email = Schema.Trim.check(
  Schema.isPattern(EMAIL, { message: "Must be an email address" }),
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
