/**
 * What `next dev` shows of a failure: the user's file, line and code, what a
 * typed error holds, and the Effects that led there. See SPEC D42 and D43.
 *
 * Next.js can turn a bundled path into the user's file. It does so when it
 * prints an Error, but not for the text a logger was given, nor for an error
 * that prints itself, as Effect's do. Effect knows the steps, but not the files.
 * So this gives Next.js a plain Error that holds Effect's steps.
 */
import { inspect, type InspectOptions } from "node:util"
import { Cause, Context, Option, Schema } from "effect"

/** Only `next dev`. Under a test runner `NODE_ENV` is `"test"`, and an error must stay as the test made it. */
export const inDev = (): boolean => process.env.NODE_ENV === "development"

/** What the first line and the cause already show of an Error. */
const SHOWN = new Set(["_tag", "name", "message", "cause", "stack", "digest"])

/** An Error's own fields, as `{ id: 'p1' }`. Of any other value, all but the tag, which names it. */
const fieldsOf = (value: object): Record<string, unknown> | undefined => {
  // A schema error's issue is a tree of syntax nodes, and its message says it all.
  if (Schema.isSchemaError(value)) return undefined
  const fields = Object.entries(value).filter(([key]) =>
    value instanceof Error ? !SHOWN.has(key) && !key.startsWith("~") : key !== "_tag" && key !== "cause")
  return fields.length === 0 ? undefined : Object.fromEntries(fields)
}

const oneLine = (fields: Record<string, unknown>): string =>
  inspect(fields, { depth: 2, breakLength: Infinity, compact: true, maxStringLength: 200, maxArrayLength: 10 })

/** The message of an error. A tagged one often has none, so then its fields. */
export const describe = (value: object): string => {
  const message = (value as { readonly message?: unknown }).message
  if (typeof message === "string" && message !== "") return message
  const fields = fieldsOf(value)
  return fields === undefined ? "" : oneLine(fields)
}

/** A function made with `Effect.fn` on the way to the failure, innermost first. */
interface Step {
  readonly name: string
  /** Where it was called, which is inside the next step. */
  readonly called: string | undefined
  readonly defined: string | undefined
}

/** `file:line:column` in one line of a stack, with or without a name before it. */
const locationIn = (stack: string | undefined): string | undefined => {
  const line = stack?.trim()
  if (line === undefined || line === "") return undefined
  return /\((.*)\)$/.exec(line)?.[1] ?? line.replace(/^at (async )?/, "")
}

/** Effect keeps two frames for each `Effect.fn`: the call, then the definition under the same name. */
const stepsOf = (reason: Cause.Reason<unknown> | undefined): ReadonlyArray<Step> => {
  const steps: Array<Step> = []
  const top = reason === undefined ? Option.none() : Context.getOption(Cause.reasonAnnotations(reason), Cause.StackTrace)
  for (let frame = Option.getOrUndefined(top); frame !== undefined && steps.length < 10; frame = frame.parent) {
    const definition = frame.parent
    if (definition?.name === `${frame.name} (definition)`) {
      steps.push({ name: frame.name, called: locationIn(frame.stack()), defined: locationIn(definition.stack()) })
      frame = definition
    } else {
      steps.push({ name: frame.name, called: locationIn(frame.stack()), defined: undefined })
    }
  }
  return steps
}

/**
 * Names that say nothing: a generator's frame has none of its own, and after an
 * edit, or under webpack, each frame is called `eval`.
 */
const NAMELESS = /^(?:<unknown>|module evaluation|(?:.*\.)?<anonymous>|(?:.*\.)?eval)$/

/** One frame, with `name` in place of a name that says nothing. A real function keeps its own. */
const named = (frame: string, name: string): { readonly line: string; readonly renamed: boolean } => {
  const parts = /^\s+at (?:async )?(.+?) \((.*)\)$/.exec(frame)
  if (parts !== null && !NAMELESS.test(parts[1]!)) return { line: frame, renamed: false }
  return { line: `    at ${name} (${locationIn(frame)})`, renamed: true }
}

/**
 * Reads like a JavaScript stack: each line names the function its place is in.
 * Effect's own lines name the function that was called there instead.
 */
const stackOf = (pretty: Error, steps: ReadonlyArray<Step>): ReadonlyArray<string> => {
  const own = (pretty.stack ?? "").slice(`${pretty.name}: ${pretty.message}`.length).split("\n").filter((line) => /^\s+at /.test(line))
  const inner = steps[0]
  if (inner !== undefined) {
    const last = own.pop()
    const frame = last === undefined ? undefined : named(last, inner.name)
    if (frame !== undefined) own.push(frame.line)
    // A schema error has no place of its own, and a helper's frame hides the step that called it. Its definition is the closest.
    if (frame?.renamed !== true && inner.defined !== undefined) own.push(`    at ${inner.name} (${inner.defined})`)
  }
  return [...own, ...steps.flatMap(({ called }, i) =>
    called === undefined ? [] : [`    at ${steps[i + 1]?.name ?? "<anonymous>"} (${called})`])]
}

/** A plain Error for Next.js to print. `pretty` is Effect's, without the steps, which are given apart. */
const plain = (pretty: Error, original: unknown, steps: ReadonlyArray<Step>): Error => {
  const isObject = typeof original === "object" && original !== null
  const tag = isObject && !(original instanceof Error) && "_tag" in original ? String(original._tag) : undefined
  const name = tag ?? (original instanceof Error || !isObject ? pretty.name : "Error")
  const message = isObject ? describe(original) || (original instanceof Error ? pretty.message : "") : pretty.message
  const inner = isObject ? (original as { readonly cause?: unknown }).cause : undefined
  const cause = pretty.cause instanceof Error ? plain(pretty.cause, inner, []) : pretty.cause
  const options = cause === undefined ? undefined : { cause }
  const error = original instanceof AggregateError ? new AggregateError(original.errors, message, options) : new Error(message, options)
  Object.defineProperty(error, "name", { value: name, configurable: true, enumerable: false, writable: true })
  error.stack = [`${name}: ${message}`, ...stackOf(pretty, steps)].join("\n")
  return error
}

/** Errors whose message `showIn` made of their fields, so the fields are not shown twice. */
const spelledOut = new WeakSet<object>()

/** The fields the first line doesn't show, since the error has a message of its own. */
const besideMessage = (original: unknown, message: string): Record<string, unknown> | undefined => {
  if (typeof original !== "object" || original === null || spelledOut.has(original)) return undefined
  const fields = fieldsOf(original)
  if (fields === undefined || message === oneLine(fields)) return undefined
  const { message: _, ...others } = fields
  const rest = original instanceof Error ? fields : others
  return Object.keys(rest).length === 0 ? undefined : rest
}

/**
 * A frame inside Effect. Its logger cuts a stack at the first one, and with it
 * every error printed further down, so none may stay in the text.
 */
const INTERNAL = /^\s+at [^\n]*?(?:Generator\.next|~effect\/(?:Effect|Utils))[^\s()]*(?: \((?:[^()\n]|\([^()\n]*\))*\))?([^\n]*)(\n?)/gm
const withoutInternal = (text: string): string =>
  text.replace(INTERNAL, (_frame, after: string, end: string) => after.trim() === "" ? "" : `${after}${end}`)

interface Shown {
  readonly original: unknown
  /** An Error whose stack is the text the terminal should show. */
  readonly error: Error
}

/** What the terminal shows of one error: Next.js's print of it, then the fields its message leaves out. */
const print = (error: Error, original: unknown, options: InspectOptions | undefined): string => {
  const head = `${error.name}: ${error.message}`
  // Node.js writes `Error [TypeError]` for an Error whose name was set, as this one's was.
  const text = inspect(error, options).replace(/^(\[?)Error \[([^\]]+)\]: /, "$1$2: ")
  // Node.js puts brackets around an error with no frames, and then a logger takes its fields for part of the stack.
  const open = text.startsWith(`[${head}]`) ? `${head}${text.slice(head.length + 2).trim() === "" ? "" : `\n ${text.slice(head.length + 2)}`}` : text
  const fields = besideMessage(original, error.message)
  return withoutInternal(fields === undefined ? open : `${open}\n  ${inspect(fields, { ...options, depth: 4 }).split("\n").join("\n  ")}`)
}

/** Each error of a cause as the terminal should show it. */
const texts = (cause: Cause.Cause<unknown>, options?: InspectOptions): ReadonlyArray<Shown> => {
  const faults = cause.reasons.filter((reason) => !Cause.isInterruptReason(reason))
  const errors = faults.length === 0
    ? Cause.prettyErrors(cause).map((pretty) => ({ original: undefined, error: plain(pretty, undefined, []) }))
    : faults.flatMap((reason) => {
      const original = Cause.isFailReason(reason) ? reason.error : (reason as Cause.Die).defect
      try {
        return Cause.prettyErrors(Cause.die(original)).map((pretty) => ({ original, error: plain(pretty, original, stepsOf(reason)) }))
      } catch {
        // A getter of its own threw. The steps still say where it came from.
        const unread = new Error("a failure that breaks when it is read")
        unread.stack = `Error: ${unread.message}`
        return [{ original: undefined, error: plain(unread, undefined, stepsOf(reason)) }]
      }
    })
  return errors.map(({ original, error }) => {
    const shown = new Error(error.message)
    shown.name = error.name
    try {
      shown.stack = print(error, original, options)
    } catch {
      shown.stack = error.stack ?? shown.message
    }
    return { original, error: shown }
  })
}

/**
 * The same cause for a logger, whose stacks name the user's files. A logger
 * prints a stack as it is, so this works with any logger the app installed.
 */
export const readable = (cause: Cause.Cause<unknown>): Cause.Cause<unknown> => {
  try {
    const [first, ...rest] = texts(cause).map(({ error }) => Cause.die(error))
    return first === undefined ? cause : rest.reduce((all, next) => Cause.combine(all, next), first)
  } catch {
    // An error that breaks when it is read. A plain line about it is better than none.
    return cause
  }
}

const INSPECT = Symbol.for("nodejs.util.inspect.custom")

/**
 * Makes an error that goes to Next.js print as `readable` would, and gives one
 * with no message its fields, which the overlay and `error.tsx` then show. The
 * object stays the same.
 */
export const showIn = (error: Error, cause: Cause.Cause<unknown>): void => {
  try {
    const said = describe(error)
    if (error.message === "" && said !== "") {
      Object.defineProperty(error, "message", { value: said, configurable: true, enumerable: false, writable: true })
      spelledOut.add(error)
    }
    Object.defineProperty(error, INSPECT, {
      configurable: true,
      enumerable: false,
      value: (_depth: number, options: InspectOptions) => {
        if (printing.has(error)) return `[Circular ${error.name}]`
        const digest = (error as { readonly digest?: unknown }).digest
        return printed(error, cause, options) + (digest === undefined ? "" : `\n  digest: ${String(digest)}`)
      },
    })
  } catch {
    // Frozen, or a getter that throws. It prints as it did.
  }
}

/** The errors being printed now. One that holds itself would else start over, each time with its full depth, and never end. */
const printing = new Set<Error>()

/** The error that was thrown, then any other of the same cause, such as a cleanup step that died. */
const printed = (error: Error, cause: Cause.Cause<unknown>, options: InspectOptions): string => {
  printing.add(error)
  try {
    const all = texts(cause, { colors: options.colors })
    // The value that failed, which seam wraps in an Error when it is not one.
    const value = Cause.squash(cause)
    const thrown = all.filter(({ original }) => original === value)
    return [...thrown, ...all.filter((one) => !thrown.includes(one))].map((one) => one.error.stack).join("\n") || String(error.stack)
  } catch {
    return String(error.stack)
  } finally {
    printing.delete(error)
  }
}
