/**
 * Schemas for form fields that a browser sends in its own way. Client-safe.
 *
 * - An unchecked checkbox sends no field. Use `Form.Checkbox`.
 * - An empty text input sends `""`. Use `Form.Optional`.
 * - A file input with no file chosen sends an empty file with no name.
 *   `Form.File` rejects it, and `Form.Optional(Form.File)` reads it as absent.
 *
 * `Form.invalid` blames a field from your own code.
 *
 * @since 0.1.0
 */
import { Effect, Schema, SchemaTransformation } from "effect"
import type * as ActionResult from "./ActionResult.ts"
import { pathOfKey } from "./internal/fieldName.ts"
import { help } from "./internal/help.ts"
import { INVALID } from "./internal/invalid.ts"

/** Under `fromFormData`, keep the value as posted instead of reading a string encoding. */
const asPosted = { toCodecStringTree: () => undefined }

/**
 * What a browser posts for a file input with no file chosen: an empty file with
 * no name. When React's client sends the form, the parser on the server finds
 * no name, and React calls the file `undefined`, in letters.
 * @internal
 */
export const isUntouched = (u: unknown): boolean =>
  typeof globalThis.File !== "undefined" && u instanceof globalThis.File && u.size === 0 && (u.name === "" || u.name === "undefined")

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

class InvalidFields extends Schema.TaggedError<InvalidFields>()("InvalidInput", {
  issues: Schema.Array(Schema.Struct({
    path: Schema.Array(Schema.Union([Schema.String, Schema.Number])),
    message: Schema.String,
  })),
}) {
  readonly [INVALID] = true
}

/**
 * What `Form.invalid` fails with. Name it in the type of a service that blames
 * a field: `Effect.Effect<void, Form.Invalid<"email">>`.
 *
 * @since 0.8.0
 */
export interface Invalid<Field extends string = string> extends ActionResult.InvalidInput<Field> {
  /** Seam's mark, so an error of your own with the same tag stays yours. */
  readonly [INVALID]: Field
}

/** Each member's own keys. `keyof` a union gives only the shared ones, so a wrong name in one of two would pass. */
type KeysOf<Messages> = Messages extends unknown ? Extract<keyof Messages, string> : never

/**
 * Fails with a message for a field, from your own code: "Already taken", "Only
 * 3 left". It reaches `fieldErrors` and `useActionForm` like a message of the
 * schema's, and a route answers 400. Keys are field names, such as
 * `address[zip]`, and `""` is the whole form. A value is one message or a list,
 * and `undefined` says nothing.
 *
 * In an action, and in a route with a `body` or `searchParams`, a field the
 * input doesn't have is a compile error. What is in brackets isn't checked.
 *
 * @example
 * if (yield* users.exists(input.email)) return yield* Form.invalid({ email: "Already taken" })
 *
 * @since 0.8.0
 */
export const invalid = <const Messages extends { readonly [field: string]: string | ReadonlyArray<string> | undefined }>(
  messages: Messages,
): Effect.Effect<never, Invalid<KeysOf<Messages>>> =>
  Effect.suspend(() => {
    const issues = Object.entries(messages).flatMap(([name, said]) => {
      const path = pathOfKey(name)
      return (said === undefined ? [] : typeof said === "string" ? [said] : said).map((message) => ({ path, message }))
    })
    // Nobody could tell why such a form fails.
    return issues.length === 0
      ? Effect.die(new Error(help("seam: Form.invalid got no message, so the form would fail and not say why. Call it only when something is wrong.", "invalid-without-message")))
      // The field names are a type only. At run time the mark is enough.
      : Effect.fail(new InvalidFields({ issues }) as unknown as Invalid<KeysOf<Messages>>)
  })
