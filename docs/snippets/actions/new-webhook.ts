// lib/new-webhook.ts: one message per field, however it is wrong
import { Schema } from "effect"

const text = (message: string, max = Infinity) =>
  Schema.String
    // The value is not a string.
    .annotate({ message })
    // It is empty or too long.
    .check(Schema.makeFilter((value) =>
      (value.length > 0 && value.length <= max) || message
    ))
    // The key is missing.
    .annotateKey({ messageMissingKey: message })

export const NewWebhook = Schema.Struct({
  name: text("Name is required, up to 100 characters", 100),
  url: text("URL is required"),
  // optionalKey keeps the messages inside it. Schema.optional loses them.
  note: Schema.optionalKey(text("Note can't be empty")),
})
