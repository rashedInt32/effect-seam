/**
 * Schemas for form fields that are not text. Client-safe.
 *
 * @since 0.1.0
 */
import { Schema } from "effect"

/**
 * A file upload field. Use it in an action's `input` instead of
 * `Schema.File`: a form post then passes the `File` through as is, where
 * `Schema.File` would expect its JSON encoding.
 *
 * @example
 * const Upload = Schema.Struct({ title: Schema.String, avatar: Form.File })
 *
 * @since 0.1.0
 */
export const File = Schema.File.annotate({ toCodecStringTree: () => undefined })
