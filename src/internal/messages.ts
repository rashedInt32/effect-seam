/**
 * What a person reads when a form field is wrong. Effect's own messages name
 * types and code, such as `Expected a value with a length of at least 8`. These
 * say what to do. A message written in the schema always wins. See SPEC D45.
 */
import { type SchemaAST, SchemaGetter, SchemaIssue } from "effect"
import type * as ActionResult from "../ActionResult.ts"
import type { InputProblem, InputRule } from "../App.ts"
import { isUntouched, UNTOUCHED } from "../Form.ts"

type Values = InputProblem["values"]

/** One problem, and whether the schema's author wrote its message. */
export interface Problem extends InputProblem {
  readonly written: boolean
}

const count = (n: unknown, one: string, many: string): string => `${String(n)} ${n === 1 ? one : many}`
const characters = (n: unknown): string => count(n, "character", "characters")
const items = (n: unknown): string => count(n, "item", "items")
/** A File's size, as a person reads it. A limit is rounded so that a file it names would pass. */
const bytes = (n: unknown, round: (tenths: number) => number): string => {
  const units = ["bytes", "KB", "MB", "GB"]
  const size = Number(n)
  const powerOf = (base: number): number => size < base ? 0 : Math.min(Math.floor(Math.log(size) / Math.log(base)), units.length - 1)
  // `5 * 1024 * 1024` reads as 5 MB, and so does 5,000,000. One limit never mixes the two.
  const base = Number.isInteger(size / 1024 ** Math.max(powerOf(1024), 1) * 10) ? 1024 : 1000
  const power = powerOf(base)
  return `${round(Number((size / base ** power * 10).toFixed(6))) / 10} ${units[power]}`
}
/** The day alone, when the time is midnight. */
const day = (value: unknown): string => String(value).replace(/T00:00:00(\.000)?Z$/, "")
const MAX_CHOICES = 10

/** The English for each rule. */
const english: { readonly [Rule in InputRule]: (values: Values) => string } = {
  required: () => "Required",
  text: () => "Must be text",
  number: () => "Must be a number",
  integer: () => "Must be a whole number",
  boolean: () => "Must be true or false",
  date: () => "Must be a valid date",
  url: () => "Must be a valid URL",
  uuid: () => "Must be a valid ID",
  list: () => "Must be a list",
  oneOf: ({ choices }) => {
    const all = choices as ReadonlyArray<unknown>
    if (all.length === 1) return `Must be ${String(all[0])}`
    return `Must be one of: ${all.slice(0, MAX_CHOICES).map(String).join(", ")}${all.length > MAX_CHOICES ? ", …" : ""}`
  },
  min: ({ min }) => `Must be ${String(min)} or more`,
  max: ({ max }) => `Must be ${String(max)} or less`,
  moreThan: ({ min }) => `Must be more than ${String(min)}`,
  lessThan: ({ max }) => `Must be less than ${String(max)}`,
  between: ({ min, max, minExcluded, maxExcluded }) =>
    !minExcluded && !maxExcluded
      ? `Must be between ${day(min)} and ${day(max)}`
      : `Must be ${minExcluded ? "more than" : "at least"} ${day(min)} and ${maxExcluded ? "less than" : "at most"} ${day(max)}`,
  multipleOf: ({ of }) => `Must be a multiple of ${String(of)}`,
  minLength: ({ min }) => `Must be at least ${characters(min)}`,
  maxLength: ({ max }) => `Must be at most ${characters(max)}`,
  length: ({ min, max }) => min === max ? `Must be exactly ${characters(min)}` : `Must be between ${String(min)} and ${characters(max)}`,
  minItems: ({ min }) => `Must have at least ${items(min)}`,
  maxItems: ({ max }) => `Must have at most ${items(max)}`,
  items: ({ min, max }) => min === max ? `Must have exactly ${items(min)}` : `Must have between ${String(min)} and ${items(max)}`,
  minSize: ({ min }) => `Must be at least ${bytes(min, Math.ceil)}`,
  maxSize: ({ max }) => `Must be ${bytes(max, Math.floor)} or smaller`,
  from: ({ min }) => `Must be ${day(min)} or later`,
  until: ({ max }) => `Must be ${day(max)} or earlier`,
  after: ({ min }) => `Must be after ${day(min)}`,
  before: ({ max }) => `Must be before ${day(max)}`,
  startsWith: ({ text }) => `Must start with ${String(text)}`,
  endsWith: ({ text }) => `Must end with ${String(text)}`,
  includes: ({ text }) => `Must include ${String(text)}`,
  trimmed: () => "Must not start or end with a space",
  lowercase: () => "Must be lowercase",
  uppercase: () => "Must be uppercase",
  unique: () => "Must not repeat an item",
  pattern: () => "Not in the right format",
  unexpected: () => "Not a known field",
  expected: ({ expected }) => `Must be ${String(expected)}`,
  invalid: () => "Not valid",
}

export const inEnglish = ({ rule, values }: { readonly rule: InputRule; readonly values: Values }): string => english[rule](values)

type Found = { readonly rule: InputRule; readonly values: Values }
const rule = (name: InputRule, values: Values = {}): Found => ({ rule: name, values })

/** The rule behind one of Effect's own checks, from the id and payload each carries. */
const checked = (id: string, payload: Record<string, unknown>, value: unknown, list: boolean): Found | undefined => {
  const file = typeof Blob !== "undefined" && value instanceof Blob
  const min = payload.minimum ?? payload.exclusiveMinimum
  const max = payload.maximum ?? payload.exclusiveMaximum
  switch (id) {
    case "isInt":
    case "isInt32":
    case "isUint32":
    case "isStringBigInt":
      return rule("integer")
    case "isFinite":
    case "isStringFinite":
    case "isStringNumber":
      return rule("number")
    case "isGreaterThan":
    case "isGreaterThanBigInt":
      return rule("moreThan", { min })
    case "isGreaterThanOrEqualTo":
    case "isGreaterThanOrEqualToBigInt":
      return rule("min", { min })
    case "isLessThan":
    case "isLessThanBigInt":
      return rule("lessThan", { max })
    case "isLessThanOrEqualTo":
    case "isLessThanOrEqualToBigInt":
      return rule("max", { max })
    case "isBetween":
    case "isBetweenBigInt":
    case "isBetweenDate":
      return rule("between", {
        min,
        max,
        ...(payload.exclusiveMinimum === true && { minExcluded: true }),
        ...(payload.exclusiveMaximum === true && { maxExcluded: true }),
      })
    case "isMultipleOf":
      return rule("multipleOf", { of: payload.divisor })
    case "isMinLength":
      return rule(list ? "minItems" : "minLength", { min: payload.minLength })
    case "isMaxLength":
      return rule(list ? "maxItems" : "maxLength", { max: payload.maxLength })
    case "isBetweenLength":
      return rule(list ? "items" : "length", { min, max })
    case "isMinCodePoints":
      return rule("minLength", { min: payload.minCodePoints })
    case "isMaxCodePoints":
      return rule("maxLength", { max: payload.maxCodePoints })
    case "isBetweenCodePoints":
      return rule("length", { min, max })
    case "isMinSize":
      return rule(file ? "minSize" : "minItems", { min: payload.minSize })
    case "isMaxSize":
      return rule(file ? "maxSize" : "maxItems", { max: payload.maxSize })
    case "isGreaterThanDate":
      return rule("after", { min })
    case "isGreaterThanOrEqualToDate":
      return rule("from", { min })
    case "isLessThanDate":
      return rule("before", { max })
    case "isLessThanOrEqualToDate":
      return rule("until", { max })
    case "isUUID":
    case "isGUID":
    case "isULID":
      return rule("uuid")
    case "isStartingWith":
      return rule("startsWith", { text: payload.startsWith })
    case "isEndingWith":
      return rule("endsWith", { text: payload.endsWith })
    case "isIncluding":
      return rule("includes", { text: payload.includes })
    case "isTrimmed":
      return rule("trimmed")
    case "isLowercased":
      return rule("lowercase")
    case "isUppercased":
      return rule("uppercase")
    case "isUnique":
    case "isUniqueKey":
      return rule("unique")
    case "isPattern":
      return rule("pattern")
    default:
      return undefined
  }
}

const PREFIX = "effect/schema/"

/** What Effect itself says it expects of a text that holds something else, and the rule that is. */
const HOLDS: ReadonlyArray<readonly [RegExp, InputRule]> = [
  [/^(a finite number|a string representing a finite number|a string that will be decoded as a (finite )?number)$/, "number"],
  [/^(a string representing a bigint|a string that will be decoded as a bigint|a value that can be converted to a bigint)$/, "integer"],
  [/^(a valid Date|a valid (UTC|Zoned) DateTime string|a string that will be decoded as a (Date|DateTime\.\w+))$/, "date"],
  [/^(a valid URL string|a string that will be decoded as a URL|URL)$/, "url"],
]

/** What a schema or a check says it expects. */
const expectation = (expected: unknown): Found => {
  if (typeof expected !== "string" || expected === "") return rule("invalid")
  const holds = HOLDS.find(([words]) => words.test(expected))
  return holds === undefined ? rule("expected", { expected }) : rule(holds[1])
}

/** A declared type expects its own name, such as `ReadonlyMap` or a class of the app's, which helps nobody. */
const TYPE_NAME = /^[A-Z][\w.]*(<.*>)?$/

/** The words Effect gives its own checks. Any others are the schema author's. */
const BY_EFFECT = [
  /^an? (32-bit )?(unsigned )?integer$/,
  /^a finite number$/,
  /^a string representing a (finite number|bigint)$/,
  /^a value (greater|less) than (or equal to )?\S+$/,
  /^a value between \S+( \(excluded\))? and \S+( \(excluded\))?$/,
  /^a value that is a multiple of \S+$/,
  /^a value with a (length|size) (of|between) .*\d$/,
  /^a string with .*\d code points$/,
  /^a string (starting with|ending with|including|matching the RegExp) /,
  /^a string with (no leading or trailing whitespace|all characters in (upper|lower)case)$/,
  /^a (UUID( v\d)?|GUID|ULID)$/,
  /^an array with unique (items|keys)$/,
]

const ofFilter = (issue: SchemaIssue.Filter, value: unknown, list: boolean): Found => {
  const annotations = issue.filter.annotations
  // A filter may say what it expects as it fails, which is closer than what it says of itself.
  const inner = issue.issue._tag === "InvalidValue" ? issue.issue.annotations?.expected : undefined
  if (typeof inner === "string") return expectation(inner)
  const known = annotations?.representation as { readonly id?: unknown; readonly payload?: unknown } | undefined
  const expected = annotations?.expected
  const reworded = typeof expected === "string" && !BY_EFFECT.some((words) => words.test(expected))
  if (typeof known?.id === "string" && known.id.startsWith(PREFIX) && !reworded) {
    const found = checked(known.id.slice(PREFIX.length), (known.payload ?? {}) as Record<string, unknown>, value, list)
    if (found !== undefined) return found
  }
  return expectation(expected)
}

/** The numbers a form can spell as words. Effect lists them beside a number sent as text. */
const isNumberWord = (choice: unknown): boolean => choice === "Infinity" || choice === "-Infinity" || choice === "NaN"

/** What a type asks for, by its syntax node. */
const ofType = (ast: SchemaAST.AST): Found => {
  const expected = ast.annotations?.expected
  // A text that holds something else got no text at all.
  if (ast._tag === "String" && typeof expected === "string" && / that will be decoded as /.test(expected)) return rule("text")
  if (ast._tag === "Declaration" && typeof expected === "string" && TYPE_NAME.test(expected)) {
    return expected === "File" ? rule("expected", { expected: "a file" }) : expected === "URL" ? rule("url") : rule("invalid")
  }
  if (typeof expected === "string") return expectation(expected)
  switch (ast._tag) {
    case "String":
    case "TemplateLiteral":
      return rule("text")
    case "Number":
      return rule("number")
    case "BigInt":
      return rule("integer")
    case "Boolean":
      return rule("boolean")
    case "Arrays":
      return rule("list")
    case "Literal":
      return rule("oneOf", { choices: [ast.literal] })
    case "Enum":
      return rule("oneOf", { choices: ast.enums.map(([, value]) => value) })
    case "Union": {
      const types = ast.types.filter((type) => type._tag !== "Null" && type._tag !== "Undefined")
      const choices = types.map((type) => type._tag === "Literal" ? type.literal : undefined)
      if (choices.length > 0 && choices.every(isNumberWord)) return rule("number")
      if (choices.length > 0 && choices.every((choice) => choice !== undefined)) return rule("oneOf", { choices })
      return types.length === 1 ? ofType(types[0]!) : rule("invalid")
    }
    default:
      return rule("invalid")
  }
}

/** The message the schema's author wrote, if any, as Effect's own formatter looks it up. */
const written = (issue: SchemaIssue.Issue): string | undefined => {
  if (issue._tag === "Pointer" || issue._tag === "Composite") return undefined
  if (issue._tag === "Encoding") return written(issue.issue)
  const annotations = issue._tag === "Filter"
    ? issue.filter.annotations
    : "annotations" in issue
    ? issue.annotations
    : issue.ast.annotations
  const key = issue._tag === "MissingKey" ? "messageMissingKey" : issue._tag === "UnexpectedKey" ? "messageUnexpectedKey" : "message"
  const message = (annotations as Record<string, unknown> | undefined)?.[key]
  return typeof message === "string" ? message : undefined
}

type Path = ReadonlyArray<string | number>

/** Where a path leads nowhere in what was sent, as into the text of a JSON field. Not the same as empty. */
const UNKNOWN = Symbol()

/**
 * The value a person sent for a field, to tell an empty one from a wrong one.
 * `sent` is a form as a tree, or the data as it came.
 */
const sentAt = (sent: unknown, path: Path): unknown => {
  let at = sent
  for (const key of path) {
    // One value for a list field arrives alone.
    if (key === 0 && (typeof at === "string" || at instanceof Blob)) continue
    // A row left out of a numbered list, as when a person removed it, was sent empty.
    if (Array.isArray(at) && typeof key === "number" && key < at.length && !Object.hasOwn(at, key)) return undefined
    const inside = typeof at === "object" && at !== null && !(at instanceof Map) && !(at instanceof Set) && Object.hasOwn(at, key)
    if (!inside) return UNKNOWN
    at = (at as Record<string | number, unknown>)[key]
  }
  return at
}

const isEmpty = (value: unknown): boolean => value === undefined || value === null || value === "" || isUntouched(value)

/** A form's fields as the tree their names describe, built once however many problems there are. */
const asSent = (raw: unknown): unknown =>
  typeof FormData !== "undefined" && raw instanceof FormData ? SchemaGetter.makeTreeRecord([...raw.entries()]) : raw

const keyOf = (segment: PropertyKey): string | number => typeof segment === "number" ? segment : String(segment)

/** The schema of the field a path leads to. A form sends one value of a list as plain text, so only this tells them apart. */
const within = (ast: SchemaAST.AST | undefined, path: ReadonlyArray<PropertyKey>): SchemaAST.AST | undefined =>
  path.reduce<SchemaAST.AST | undefined>((at, key) =>
    at?._tag === "Objects"
      ? at.propertySignatures.find((property) => property.name === key)?.type
      : at?._tag === "Arrays" && typeof key === "number"
      ? at.elements[key] ?? at.rest[0]
      : undefined, ast)

/** What an outer check already settled: the author's message for all below it, or words for a problem that has none. */
interface Decided {
  readonly found: Found
  readonly message?: string | undefined
}

/** Flattens an issue as Effect's formatter does, and names the rule each one broke. */
const collect = (
  issue: SchemaIssue.Issue,
  path: Path,
  sent: unknown,
  ast: SchemaAST.AST | undefined,
  decided: Decided | undefined,
): ReadonlyArray<Problem> => {
  const problem = (found: Found, message: string | undefined): ReadonlyArray<Problem> => {
    const own = decided?.message ?? message
    if (own !== undefined) return [{ ...found, path, message: own, written: true }]
    const settled = found.rule === "invalid" && decided !== undefined ? decided.found : found
    const missing = settled.rule !== "unexpected" && path.length > 0 && isEmpty(sentAt(sent, path))
    const said = missing ? rule("required") : settled
    return [{ ...said, path, message: inEnglish(said), written: false }]
  }
  switch (issue._tag) {
    case "Filter": {
      const value = sentAt(sent, path)
      const found = ofFilter(issue, value, ast === undefined ? Array.isArray(value) : ast._tag === "Arrays")
      // Effect lets the outermost message win. Without one, a message further in still counts.
      const message = decided?.message ?? SchemaIssue.defaultCheckHook(issue)
      const next: Decided = { found: decided?.message === undefined ? found : decided.found, message }
      return issue.issue._tag === "InvalidValue" && message === undefined
        ? problem(found, undefined)
        : collect(issue.issue, path, sent, ast, next)
    }
    case "Encoding":
      return collect(issue.issue, path, sent, ast, decided)
    case "Pointer":
      return collect(issue.issue, [...path, ...issue.path.map(keyOf)], sent, within(ast, issue.path), decided)
    case "Composite":
      return issue.issues.flatMap((inner) => collect(inner, path, sent, issue.ast, decided))
    case "AnyOf": {
      if (issue.issues.length === 0) return problem(ofType(issue.ast), written(issue))
      const all = issue.issues.flatMap((inner) => collect(inner, path, sent, undefined, decided))
      const others = all.filter(({ values }) => values.expected !== UNTOUCHED)
      return others.length > 0 ? others : all
    }
    case "MissingKey":
      return problem(rule("required"), written(issue))
    case "UnexpectedKey":
      return problem(rule("unexpected"), written(issue))
    case "InvalidType":
      return problem(ofType(issue.ast), written(issue))
    case "InvalidValue":
      return problem(expectation(issue.annotations?.expected), written(issue))
    default:
      return problem(rule("invalid"), written(issue))
  }
}

/** A type that is a choice of several can fail each in the same words. Once is enough. */
const once = (problems: ReadonlyArray<Problem>): ReadonlyArray<Problem> =>
  problems.filter((problem, i) => {
    const before = problems[i - 1]
    return before === undefined || before.message !== problem.message || before.path.length !== problem.path.length ||
      before.path.some((key, at) => key !== problem.path[at])
  })

/** Every problem in a failed decode of `raw`, in the order Effect found them. */
export const problemsOf = (issue: SchemaIssue.Issue, raw: unknown): ReadonlyArray<Problem> =>
  once(collect(issue, [], asSent(raw), undefined, undefined))

export const toIssue = ({ message, path }: InputProblem): ActionResult.Issue => ({ message, path })
