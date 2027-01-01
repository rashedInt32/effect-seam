import { Text } from "@/lib/text"
import { Schema } from "effect"

// Each part stops where the next begins, so a long text can't make it slow.
// With `\S+@\S+`, a few thousand characters would hold up the server.
const EMAIL = /^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/
const Email = Schema.Trim.check(
  Schema.isPattern(EMAIL, { message: "Must be an email address" }),
  Schema.isMaxLength(200),
)

// Where to go on after signing in. Only a plain path of this site, or a link
// could send people to another one.
export const LocalPath = Schema.String.check(
  Schema.isMaxLength(100),
  Schema.isPattern(/^\/(?:[a-z0-9-]+(?:\/[a-z0-9-]+)*)?$/),
)

export const SignUp = Schema.Struct({
  to: LocalPath,
  name: Text(60),
  email: Email,
  // Redacted, so no log line and no page ever holds it.
  password: Schema.RedactedFromValue(
    Schema.String.check(Schema.isMinLength(8), Schema.isMaxLength(128)),
  ),
})

export const SignIn = Schema.Struct({
  to: LocalPath,
  email: Email,
  password: Schema.RedactedFromValue(
    Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(128)),
  ),
})

export const GuestSignIn = Schema.Struct({ to: LocalPath })
