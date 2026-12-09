// lib/profile.ts
import { Form } from "effect-seam"
import { Schema } from "effect"

export const Profile = Schema.Struct({
  name: Schema.NonEmptyString,
  age: Form.Optional(Schema.Int),
  newsletter: Form.Checkbox,
  avatar: Form.Optional(Form.File),
})
