// lib/profile.ts: fields decode from the strings a form posts
import { Form } from "effect-seam"
import { Schema } from "effect"

export const Profile = Schema.Struct({
  name: Schema.NonEmptyString,
  // An empty field decodes to undefined.
  age: Form.Optional(Schema.Int),
  // Checked is true. Unchecked is false.
  newsletter: Form.Checkbox,
  // A file the user may leave out.
  avatar: Form.Optional(Form.File),
})
