/**
 * Decoding untrusted input against a schema: route params, search params,
 * action input and route bodies. See SPEC D3, D11 and D13.
 *
 * Each decoder is built once per entry point. A mismatch becomes a 404 for
 * params, or an `InvalidInputFailure` with at most 100 issues for input.
 * Input with more than 1,000 values reports only its first issue, so a
 * hostile payload cannot stall the server collecting them.
 */
import { Cause, Effect, Exit, Result, Schema } from "effect"
import type * as ActionResult from "../ActionResult.ts"
import type { InputMessages } from "../App.ts"
import * as Nav from "../Nav.ts"
import { problemsOf, toIssue } from "./messages.ts"
import * as Runtime from "./runtime.ts"
import { inDev, readable } from "./devErrors.ts"
import { beforeTooDeep, MAX_NAME_DEPTH } from "./fieldName.ts"
import { help } from "./help.ts"
import { INVALID } from "./invalid.ts"

/** Any schema that decodes and encodes without services. */
export type Codec = Schema.Constraint & {
  readonly DecodingServices: never
  readonly EncodingServices: never
}

/**
 * Reads a schema from strings, the way URLs and forms carry values. A single
 * value also fills an array field, since `?tag=a` and one checked box send no
 * array. Plain data keeps the schema as written.
 */
const fromStrings = (schema: Codec): Codec => Schema.toCodecArrayFromSingle(Schema.toCodecStringTree(schema))

/**
 * Decodes params or searchParams, with a 404 on a mismatch. Built once per
 * entry point. In dev the 404 first logs the schema issue, since a schema that
 * doesn't fit the route would otherwise look like a missing page.
 */
export const paramsDecoder = (
  schema: Codec | undefined,
  what: "params" | "searchParams",
): (raw: unknown) => Effect.Effect<unknown, Nav.Navigation> => {
  if (schema === undefined) return Effect.succeed
  const decode = Schema.decodeUnknownEffect(fromStrings(schema))
  return (raw) =>
    Effect.catch(decode(raw), (error) =>
      Runtime.currentMode() === "production"
        ? Nav.notFound
        : Effect.andThen(
          Effect.logWarning(help(`seam: the ${what} do not match the schema, so the response is a 404.\n${error.message}`, "params-404")),
          Nav.notFound,
        ))
}

/** Percent-decodes one URL segment. A malformed escape stays as it came. */
export const decodeSegment = (segment: string): string => {
  try {
    return decodeURIComponent(segment)
  } catch {
    return segment
  }
}

/**
 * The params of a page or layout, decoded. Next.js passes those two each
 * param percent-encoded, as in `a%20b`, and passes `generateMetadata`, image
 * routes and route handlers the same param decoded. Without this, one schema
 * reads two values for one URL. Only for a page or layout: a second decode
 * would corrupt a value such as `100%25`.
 */
export const decodeSegments = (params: unknown): unknown =>
  typeof params !== "object" || params === null ? params : Object.fromEntries(
    Object.entries(params).map(([name, value]: [string, unknown]) => [
      name,
      typeof value === "string"
        ? decodeSegment(value)
        : Array.isArray(value)
        ? value.map((part: unknown) => typeof part === "string" ? decodeSegment(part) : part)
        : value,
    ]),
  )

/**
 * A real FormData only. A client can send an object with `getAll` and
 * `append` functions through React's reply format, so a shape check would let
 * it reach FormData-only code.
 */
export const isFormData = (u: unknown): u is FormData => typeof FormData !== "undefined" && u instanceof FormData

/** seam's own InvalidInput failure. Created and checked inside one module copy, so instanceof is safe. */
export class InvalidInputFailure {
  readonly _tag = "InvalidInput"
  constructor(readonly issues: ReadonlyArray<ActionResult.Issue>) {}
}

/** True for bad input: what a schema refused, or what `Form.invalid` says, which the other module copy may have made. */
const isInvalidInput = (u: unknown): u is { readonly issues: ReadonlyArray<ActionResult.Issue> } =>
  u instanceof InvalidInputFailure || (u instanceof Error && INVALID in u)

/** The issues of a cause that is bad input and nothing else. A defect beside it makes it a fault. */
export const issuesIn = (cause: Cause.Cause<unknown>): ReadonlyArray<ActionResult.Issue> | undefined => {
  const issues: Array<ActionResult.Issue> = []
  for (const reason of cause.reasons) {
    if (Cause.isInterruptReason(reason)) continue
    if (!Cause.isFailReason(reason) || !isInvalidInput(reason.error)) return undefined
    for (const { path, message } of reason.error.issues) issues.push({ path: [...path], message })
  }
  return issues.length === 0 ? undefined : issues.slice(0, MAX_ISSUES)
}

/** Enough to fix a form, small enough that a hostile payload cannot inflate the reply. */
const MAX_ISSUES = 100

/** The `messages` option of `Seam.make`: a function, or an Effect that gives one, such as for the visitor's language. */
export type Messages = InputMessages | Effect.Effect<InputMessages, unknown, unknown>

/** The issues of a failed decode, in seam's words or the app's. Words that can't be had are no reason to fail a form. */
const toIssues = (error: Schema.SchemaError, raw: unknown, messages: Messages | undefined): Effect.Effect<ReadonlyArray<ActionResult.Issue>> => {
  const problems = problemsOf(error.issue, raw).slice(0, MAX_ISSUES)
  const plain = problems.map(toIssue)
  if (messages === undefined || problems.every((problem) => problem.written)) return Effect.succeed(plain)
  // Seam.make's types hold it to what an entry point provides.
  const say = Effect.isEffect(messages) ? messages as Effect.Effect<InputMessages, unknown> : Effect.succeed(messages)
  return Effect.map(say, (say) =>
    problems.map((problem) => {
      const { rule, values, path, message, written } = problem
      return written ? toIssue(problem) : { path, message: say({ rule, values, path, message }) ?? message }
    })).pipe(Effect.catchCause((cause) =>
      Cause.hasInterruptsOnly(cause)
        ? Effect.failCause(cause as Cause.Cause<never>)
        : Effect.as(Effect.logError(help("seam: the messages option failed, so these form messages are seam's own.", "messages-option"), inDev() ? readable(cause) : cause), plain)
    ))
}

/**
 * Input with more values than this reports only its first issue. Collecting
 * every issue costs time and memory per value, so a hostile payload of
 * 500k bad items would otherwise stall the server on each request.
 */
const MAX_VALUES_FOR_ALL_ISSUES = 1000

/** True when `raw` holds at most `limit` values. Stops counting at the limit. */
const hasAtMostValues = (raw: unknown, limit: number): boolean => {
  let budget = limit
  const stack: Array<unknown> = [raw]
  while (stack.length > 0) {
    const value = stack.pop()
    if (--budget < 0) return false
    if (isFormData(value)) {
      for (const _ of value.keys()) if (--budget < 0) return false
    } else if (Array.isArray(value)) {
      if (value.length > budget) return false
      stack.push(...value)
    } else if (typeof value === "object" && value !== null && !(value instanceof Blob)) {
      const values = Object.values(value)
      if (values.length > budget) return false
      stack.push(...values)
    }
  }
  return true
}

/**
 * Input nested deeper than this may overflow the stack under a schema that
 * recurses, such as a tree built with `Schema.suspend`. Nothing a person
 * writes nests this deep.
 */
const DEEP_INPUT = 64

/** True when `raw` nests deeper than `limit`. Stops at the first value that does. */
const nestsPast = (raw: unknown, limit: number): boolean => {
  const stack: Array<readonly [unknown, number]> = [[raw, 0]]
  while (stack.length > 0) {
    const [value, depth] = stack.pop()!
    if (typeof value !== "object" || value === null || value instanceof Blob || isFormData(value)) continue
    if (depth > limit) return true
    for (const child of Array.isArray(value) ? value : Object.values(value)) stack.push([child, depth + 1])
  }
  return false
}

const isStackOverflow = (defect: unknown): boolean => defect instanceof RangeError && /call stack/i.test(defect.message)

/**
 * Decodes with one codec into `InvalidInputFailure` on a mismatch. Built once
 * per entry point.
 *
 * A recursive schema decodes by recursion, so a payload nested deep enough
 * overflows the stack. That is the caller's doing, not a fault, so it is bad
 * input too. The check runs only after an overflow, and only deep input
 * counts, so a schema that recurses forever on its own stays a defect.
 */
const issueDecoder = (codec: Codec, messages: Messages | undefined) => {
  const first = Schema.decodeUnknownEffect(codec, { errors: "first" })
  const all = Schema.decodeUnknownExit(codec, { errors: "all" })
  return (raw: unknown): Effect.Effect<unknown, InvalidInputFailure> =>
    Effect.suspend(() => first(raw)).pipe(
      Effect.catch((error) => {
        const every = hasAtMostValues(raw, MAX_VALUES_FOR_ALL_ISSUES) ? Exit.findError(all(raw)) : undefined
        const found = every !== undefined && Result.isSuccess(every) ? every.success : error
        return Effect.flatMap(toIssues(found, raw, messages), (issues) => Effect.fail(new InvalidInputFailure(issues)))
      }),
      Effect.catchDefect((defect) =>
        isStackOverflow(defect) && nestsPast(raw, DEEP_INPUT)
          ? Effect.fail(new InvalidInputFailure([{ message: "The input is nested too deep", path: [] }]))
          : Effect.die(defect)
      ),
    )
}

const tooDeep = (form: FormData): string | undefined => {
  for (const name of form.keys()) {
    const before = beforeTooDeep(name)
    if (before !== undefined) return before
  }
  return undefined
}

/** Decodes an action input or a route body: FormData from strings, anything else as written. */
export const inputDecoder = (schema: Codec, messages?: Messages) => {
  const data = issueDecoder(schema, messages)
  const form = issueDecoder(Schema.fromFormData(fromStrings(schema)), messages)
  return (raw: unknown): Effect.Effect<unknown, InvalidInputFailure> => {
    if (!isFormData(raw)) return data(raw)
    const deep = tooDeep(raw)
    if (deep === undefined) return form(raw)
    const message = `Expected a form field nested at most ${MAX_NAME_DEPTH} levels deep`
    return Effect.fail(new InvalidInputFailure([{ message, path: [deep.slice(0, 64)] }]))
  }
}

/** Decodes a route's query from strings into `InvalidInputFailure` on a mismatch. */
export const queryDecoder = (schema: Codec, messages?: Messages) => issueDecoder(fromStrings(schema), messages)
