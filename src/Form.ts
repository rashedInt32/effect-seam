/**
 * Schemas for form fields that a browser sends in its own way. Client-safe.
 *
 * - An unchecked checkbox sends no field. Use `Form.Checkbox`.
 * - An empty text input sends `""`. Use `Form.Optional`.
 * - A file input with no file chosen sends an empty file with no name.
 *   `Form.File` rejects it, and `Form.Optional(Form.File)` reads it as absent.
 *
 * @since 0.1.0
 */
import { Effect, Schema, SchemaTransformation } from "effect"

/** Under `fromFormData`, keep the value as posted instead of reading a string encoding. */
const asPosted = { toCodecStringTree: () => undefined }

/** What a browser posts for a file input with no file chosen. @internal */
export const isUntouched = (u: unknown): boolean =>
  typeof globalThis.File !== "undefined" && u instanceof globalThis.File && u.size === 0 && u.name === ""

/**
 * A file upload field. Use it in an action's `input` instead of
 * `Schema.File`: a form post then passes the `File` through as is, where
 * `Schema.File` would expect its JSON encoding. A file input with no file
 * chosen fails with "Required". Wrap it in `Form.Optional` when the
 * file may be left out.
 *
 * @example
 * const Upload = Schema.Struct({ title: Schema.String, avatar: Form.File })
 *
 * @since 0.1.0
 */
export const File = Schema.File.annotate(asPosted).check(
  Schema.makeFilter((file: globalThis.File) => !isUntouched(file), { expected: "a file" }),
)

/**
 * A checkbox. Checked, the browser posts its value, which decodes to `true`.
 * Unchecked, it posts nothing, which decodes to `false`. The strings `""` and
 * `"false"` also decode to `false`. Plain data may pass a boolean.
 *
 * @example
 * const Terms = Schema.Struct({ agree: Form.Checkbox })
 *
 * @since 0.2.0
 */
export const Checkbox = Schema.Union([Schema.Boolean, Schema.String]).pipe(
  Schema.decodeTo(
    Schema.Boolean,
    SchemaTransformation.transform<boolean, boolean | string>({
      decode: (value) => typeof value === "boolean" ? value : value !== "" && value !== "false",
      encode: (value) => value,
    }),
  ),
  Schema.withDecodingDefaultKey(Effect.succeed(false)),
)

const toUndefined = <E>(encoded: E) =>
  SchemaTransformation.transform<undefined, E>({ decode: () => undefined, encode: () => encoded })

/** An empty text input, decoded to `undefined`. */
const Blank = Schema.Literal("").pipe(Schema.decodeTo(Schema.Undefined, toUndefined<"">("")))

/** Names the branch of `Optional` that takes a file input left alone, whose own complaint helps nobody. @internal */
export const UNTOUCHED = "no file chosen"

/** An empty text input or an untouched file input, decoded to `undefined`. */
const BlankOrUntouched = Schema.Union([
  Schema.Literal(""),
  Schema.declare((u): u is globalThis.File => isUntouched(u), { expected: UNTOUCHED }).annotate(asPosted),
]).pipe(Schema.decodeTo(Schema.Undefined, toUndefined<"" | globalThis.File>("")))

/**
 * A field the user may leave empty. A missing field or an empty text input
 * decodes to `undefined`, and so does an untouched file input for a file
 * field. Anything else must match `schema`.
 *
 * @example
 * const Profile = Schema.Struct({ age: Form.Optional(Schema.Int), avatar: Form.Optional(Form.File) })
 *
 * @since 0.2.0
 */
export const Optional = <S extends Schema.Top>(schema: S) =>
  // Only a file-like field, a declaration, checks for an untouched file input.
  // Elsewhere that check would add a second issue to every bad value.
  Schema.optional(Schema.Union([schema.ast._tag === "Declaration" ? BlankOrUntouched : Blank, schema]))
