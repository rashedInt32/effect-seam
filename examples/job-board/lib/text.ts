import { Schema, SchemaTransformation } from "effect"

// Postgres keeps any character but this one.
const storable = Schema.isPattern(/^[^\0]*$/, {
  message: "Has a character we can't keep",
})
// A form sends each line break as two characters. One is enough.
const Tidy = Schema.String.pipe(Schema.decodeTo(
  Schema.String,
  SchemaTransformation.transform({
    decode: (text: string) => text.replaceAll("\r\n", "\n").trim(),
    encode: (text) => text,
  }),
))

/** Text from a form that may be empty. */
export const AnyText = (max: number) =>
  Tidy.check(Schema.isMaxLength(max), storable)
/** Text from a form that must say something. */
export const Text = (max: number) =>
  Tidy.check(Schema.isMinLength(1), Schema.isMaxLength(max), storable)
