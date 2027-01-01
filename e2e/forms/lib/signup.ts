// The server reads this file too, and it imports the client entry, which holds a hook.
import { Form } from "effect-seam/client"
import { Schema } from "effect"

export const SignUp = Schema.Struct({
  email: Schema.NonEmptyString,
  age: Schema.Int,
  bio: Schema.String,
  plan: Schema.Literals(["free", "pro", "team"]),
  size: Schema.Literals(["s", "m", "l"]),
  news: Form.Checkbox,
  tags: Schema.optional(Schema.Array(Schema.String)),
  dark: Form.Checkbox,
  password: Schema.optional(Schema.String),
  answer: Schema.optional(Schema.RedactedFromValue(Schema.String)),
  avatar: Form.Optional(Form.File),
  via: Schema.optional(Schema.String),
  topics: Schema.optional(Schema.Array(Schema.String)),
  // Named like a secret, so its text never goes back.
  tokenMails: Form.Checkbox,
})

export class Busy extends Schema.TaggedError<Busy>()("Busy", { email: Schema.String }) {}
