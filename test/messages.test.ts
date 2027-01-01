// SPEC D45: what a person reads when a field is wrong.
import { readFileSync } from "node:fs"
import { afterEach, describe, expect, it, vi } from "@effect/vitest"
import { Cause, Effect, Exit, Layer, Schema, SchemaIssue } from "effect"
import * as Runtime from "../src/internal/runtime.ts"
import { SeamTest } from "../src/testing.ts"
import { ActionResult, Form, Seam } from "../src/index.ts"

afterEach(() => {
  vi.restoreAllMocks()
  return Runtime.resetAll()
})

type Codec = Seam.Codec
const App = () => Seam.make(Layer.empty)
const issuesOf = async (app: Seam.App<never>, schema: Codec, input: unknown) => {
  const action = app.action({ input: schema }, () => Effect.void)
  const outcome = await SeamTest.action(action, input as never) as { readonly result: ActionResult.ActionResult<unknown, ActionResult.InvalidInput> }
  if (outcome.result._tag !== "Failure") throw new Error("expected bad input")
  return outcome.result.error.issues
}
const field = (schema: Codec) => Schema.Struct({ field: schema as Schema.Codec<unknown, unknown> })
const said = async (schema: Codec, value: unknown) => (await issuesOf(App(), field(schema), { field: value })).map(({ message }) => message)
const formOf = (entries: Record<string, string | File | ReadonlyArray<string>>) => {
  const form = new FormData()
  for (const [name, value] of Object.entries(entries)) for (const one of Array.isArray(value) ? value : [value]) form.append(name, one as string)
  return form
}

const S = Schema
const jan = new Date("2027-01-01T00:00:00Z")
const noon = new Date("2027-01-01T12:00:00Z")
const words = S.Array(S.String)

/** Each check Effect ships that a form may use, a value that fails it, and what seam says. */
const table: ReadonlyArray<readonly [id: string, Codec, unknown, string]> = [
  ["isInt", S.Int, 1.5, "Must be a whole number"],
  ["isMultipleOf", S.Number.check(S.isMultipleOf(5)), 7, "Must be a multiple of 5"],
  ["isGreaterThan", S.Number.check(S.isGreaterThan(1)), 1, "Must be more than 1"],
  ["isGreaterThanOrEqualTo", S.Number.check(S.isGreaterThanOrEqualTo(1)), 0, "Must be 1 or more"],
  ["isLessThan", S.Number.check(S.isLessThan(5)), 5, "Must be less than 5"],
  ["isLessThanOrEqualTo", S.Number.check(S.isLessThanOrEqualTo(5)), 6, "Must be 5 or less"],
  ["isBetween", S.Number.check(S.isBetween({ minimum: 1, maximum: 5 })), 9, "Must be between 1 and 5"],
  ["isMinLength", S.String.check(S.isMinLength(8)), "abc", "Must be at least 8 characters"],
  ["isMinLength", words.check(S.isMinLength(1)), [], "Must have at least 1 item"],
  ["isMaxLength", S.String.check(S.isMaxLength(1)), "abc", "Must be at most 1 character"],
  ["isMaxLength", words.check(S.isMaxLength(2)), ["a", "b", "c"], "Must have at most 2 items"],
  ["isMinCodePoints", S.String.check(S.isMinCodePoints(3)), "ab", "Must be at least 3 characters"],
  ["isMaxCodePoints", S.String.check(S.isMaxCodePoints(3)), "abcd", "Must be at most 3 characters"],
  ["isUUID", S.String.check(S.isUUID()), "x", "Must be a valid ID"],
  ["isGUID", S.String.check(S.isGUID()), "x", "Must be a valid ID"],
  ["isULID", S.String.check(S.isULID()), "x", "Must be a valid ID"],
  ["isStartingWith", S.String.check(S.isStartingWith("SW")), "x", "Must start with SW"],
  ["isEndingWith", S.String.check(S.isEndingWith(".com")), "x", "Must end with .com"],
  ["isIncluding", S.String.check(S.isIncluding("@")), "x", "Must include @"],
  ["isTrimmed", S.String.check(S.isTrimmed()), " x", "Must not start or end with a space"],
  ["isLowercased", S.String.check(S.isLowercased()), "X", "Must be lowercase"],
  ["isUppercased", S.String.check(S.isUppercased()), "x", "Must be uppercase"],
  ["isUnique", words.check(S.isUnique()), ["a", "a"], "Must not repeat an item"],
  ["isPattern", S.String.check(S.isPattern(/^\d+$/)), "x", "Not in the right format"],
  ["isGreaterThanDate", S.Date.check(S.isGreaterThanDate(jan)), jan, "Must be after 2027-01-01"],
  ["isGreaterThanOrEqualToDate", S.Date.check(S.isGreaterThanOrEqualToDate(noon)), jan, "Must be 2027-01-01T12:00:00.000Z or later"],
  ["isLessThanDate", S.Date.check(S.isLessThanDate(jan)), noon, "Must be before 2027-01-01"],
  ["isLessThanOrEqualToDate", S.Date.check(S.isLessThanOrEqualToDate(jan)), noon, "Must be 2027-01-01 or earlier"],
  ["isBetweenDate", S.Date.check(S.isBetweenDate({ minimum: jan, maximum: jan })), noon, "Must be between 2027-01-01 and 2027-01-01"],
]

describe("a check of Effect's own", () => {
  it.each(table)("%s", async (_id, schema, value, message) => {
    expect(await said(schema, value)).toEqual([message])
  })

  it("has words for each one Effect ships, or says plainly what it expects", async () => {
    const source = readFileSync(new URL("../node_modules/effect/src/Schema.ts", import.meta.url), "utf8")
    const ids = new Set([...source.matchAll(/id: "effect\/schema\/(is[A-Za-z]+)"/g)].map(([, id]) => id!))
    const covered = new Set(table.map(([id]) => id))
    // Said through what Effect expects, such as "Must be an ASCII string", or by the branch the same rule has above.
    const plain = ["isAscii", "isCapitalized", "isUncapitalized", "isBase64", "isBase64Url", "isPropertyNames", "isUniqueKey", "isMinProperties", "isMaxProperties", "isBetweenProperties", "isMinSize", "isMaxSize", "isBetweenSize", "isBetweenLength", "isBetweenCodePoints", "isGreaterThanBigInt", "isGreaterThanOrEqualToBigInt", "isLessThanBigInt", "isLessThanOrEqualToBigInt", "isBetweenBigInt"]
    expect([...ids].filter((id) => !covered.has(id) && !plain.includes(id))).toEqual([])
    expect(await said(S.String.check(S.isAscii()), "é")).toEqual(["Must be an ASCII string"])
  })
})

describe("a wrong type", () => {
  it.each<[string, Codec, unknown, string]>([
    ["text", S.String, 1, "Must be text"],
    ["number", S.Number, "x", "Must be a number"],
    ["boolean", S.Boolean, "x", "Must be true or false"],
    ["list", words, "x", "Must be a list"],
    ["one literal", S.Literal("yes"), "no", "Must be yes"],
    ["literals", S.Literals(["free", "pro"]), "gold", "Must be one of: free, pro"],
    ["an optional number", S.NullOr(S.Number), "x", "Must be a number"],
    ["a union", S.Union([S.String, S.Number]), true, "Not valid"],
    ["a URL", S.URLFromString, "nope", "Must be a valid URL"],
    ["a date", S.DateFromString, "nope", "Must be a valid date"],
    ["your own expected", S.String.annotate({ expected: "a postcode" }), 1, "Must be a postcode"],
    ["a filter with no words", S.String.check(S.makeFilter((v) => v === "a")), "b", "Not valid"],
  ])("%s", async (_name, schema, value, message) => {
    expect(await said(schema, value)).toEqual([message])
  })

  it("caps a long list of choices", async () => {
    const many = Array.from({ length: 30 }, (_, i) => `c${i}`)
    expect((await said(S.Literals(many as [string, ...Array<string>]), "x"))[0]).toBe(`Must be one of: ${many.slice(0, 10).join(", ")}, …`)
  })
})

describe("a form", () => {
  const SignUp = S.Struct({
    name: S.NonEmptyString,
    email: S.String.check(S.isPattern(/@/)),
    age: S.Int,
    plan: S.Literals(["free", "pro"]),
    tags: words.check(S.isMinLength(2)),
    address: S.Struct({ zip: S.String.check(S.isMinLength(4)) }),
  })

  it("says Required for a field left empty, whatever the field wants", async () => {
    const empty = formOf({ name: "", email: "", age: "", plan: "", "address[zip]": "" })
    const issues = await issuesOf(App(), SignUp, empty)
    expect(Object.fromEntries(issues.map(({ path, message }) => [path.join("."), message]))).toEqual({
      name: "Required", email: "Required", age: "Required", plan: "Required", tags: "Required", "address.zip": "Required",
    })
  })

  it("says what is wrong with a field that was filled in", async () => {
    const wrong = formOf({ name: "Ada", email: "ada", age: "x", plan: "gold", tags: ["one"], "address[zip]": "12" })
    const issues = await issuesOf(App(), SignUp, wrong)
    expect(Object.fromEntries(issues.map(({ path, message }) => [path.join("."), message]))).toEqual({
      email: "Not in the right format", age: "Must be a number", plan: "Must be one of: free, pro", tags: "Must have at least 2 items", "address.zip": "Must be at least 4 characters",
    })
  })

  it("speaks of a file as a file", async () => {
    const Upload = S.Struct({ file: Form.File.check(S.makeFilter((file) => file.size <= 5, { representation: { id: "effect/schema/isMaxSize", payload: { maxSize: 5_000_000 } } } as never)) })
    expect((await issuesOf(App(), Upload, formOf({ file: new File(["too long"], "a.txt") })))[0]?.message).toBe("Must be 5 MB or smaller")
    expect((await issuesOf(App(), S.Struct({ file: Form.File }), formOf({ file: "text" })))[0]?.message).toBe("Must be a file")
  })
})

describe("a field that was filled in is never Required", () => {
  const Item = S.Struct({ name: S.String.check(S.isMinLength(3)) })
  const JsonField = S.fromJsonString(S.Struct({ n: S.Finite }))
  it.each<[string, Codec, Record<string, string | ReadonlyArray<string>>, Record<string, string>]>([
    ["a dotted name", S.Struct({ address: S.Struct({ zip: S.String.check(S.isMinLength(4)) }) }), { "address.zip": "12" }, { "address.zip": "Must be at least 4 characters" }],
    ["a name with empty brackets", S.Struct({ tags: S.Array(S.Int) }), { "tags[]": "x" }, { "tags.0": "Must be a number" }],
    ["one value for a list", S.Struct({ tags: S.Array(S.Int) }), { tags: "x" }, { "tags.0": "Must be a number" }],
    ["one value for a list inside", S.Struct({ a: S.Struct({ tags: S.Array(S.Int) }) }), { "a[tags]": "y" }, { "a.tags.0": "Must be a number" }],
    ["a list of groups", S.Struct({ items: S.Array(Item).check(S.isMinLength(2)) }), { "items[0][name]": "Ada" }, { items: "Must have at least 2 items" }],
    ["a check on a group", S.Struct({ range: S.Struct({ from: S.Int, to: S.Int }).check(S.makeFilter((r) => r.from < r.to, { expected: "a start before the end" })) }), { "range[from]": "5", "range[to]": "1" }, { range: "Must be a start before the end" }],
    ["JSON in a field", S.Struct({ data: JsonField }), { data: '{"n":"x"}' }, { "data.n": "Must be a number" }],
  ])("%s", async (_name, schema, entries, expected) => {
    const issues = await issuesOf(App(), schema, formOf(entries))
    expect(Object.fromEntries(issues.map(({ path, message }) => [path.join("."), message]))).toEqual(expected)
  })

  it("nor one that a list, a Set or a route's query holds", async () => {
    expect((await issuesOf(App(), S.Struct({ ids: S.ReadonlySet(S.Int) }), { ids: new Set([1.5]) })).map(({ message }) => message)).toEqual(["Must be a whole number"])
    const GET = App().route({ searchParams: S.Struct({ tags: S.Array(S.Int) }) }, () => Effect.succeed(new Response()))
    const { response } = await SeamTest.route(GET, new Request("http://x/a?tags=x"))
    expect((await response.json()).issues).toEqual([{ path: ["tags", 0], message: "Must be a number" }])
  })
})

describe("true words", () => {
  it("a number sent as text fails once, though Effect counts its spelled numbers too", async () => {
    expect(await issuesOf(App(), S.Struct({ age: S.Number }), formOf({ age: "x" }))).toEqual([{ path: ["age"], message: "Must be a number" }])
    expect((await issuesOf(App(), S.Struct({ n: S.BigInt }), formOf({ n: "x" })))[0]?.message).toBe("Must be a whole number")
  })

  it("says when a bound is left out", async () => {
    const between = (options: object) => S.Number.check(S.isBetween({ minimum: 0, maximum: 10, ...options }))
    expect(await said(between({ exclusiveMinimum: true }), 0)).toEqual(["Must be more than 0 and at most 10"])
    expect(await said(between({ exclusiveMaximum: true }), 10)).toEqual(["Must be at least 0 and less than 10"])
    expect(await said(between({ exclusiveMinimum: true, exclusiveMaximum: true }), 0)).toEqual(["Must be more than 0 and less than 10"])
  })

  it("keeps what the author said they expect", async () => {
    expect(await said(S.String.check(S.isPattern(/^\d{5}$/, { expected: "a 5-digit postcode" })), "x")).toEqual(["Must be a 5-digit postcode"])
    expect(await said(S.String.check(S.isStartingWith("https://", { expected: "a URL that starts with https://" })), "http://x")).toEqual(["Must be a URL that starts with https://"])
    expect(await said(S.String.annotate({ expected: "a curl command" }), 1)).toEqual(["Must be a curl command"])
  })

  it("a file left alone is Required, and an optional field never mentions a file it isn't", async () => {
    const untouched = formOf({ file: new File([], "") })
    expect(await issuesOf(App(), S.Struct({ file: Form.File }), untouched)).toEqual([{ path: ["file"], message: "Required" }])
    const seen: Array<string> = []
    const app = Seam.make(Layer.empty, { key: "files", messages: ({ rule }) => { seen.push(rule); return undefined } })
    await issuesOf(app, S.Struct({ file: Form.File }), untouched)
    expect(seen).toEqual(["required"])
    const When = S.Struct({ when: Form.Optional(S.Date.check(S.isGreaterThanDate(jan))) })
    expect((await issuesOf(App(), When, formOf({ when: "2020-01-01T00:00:00.000Z" }))).map(({ message }) => message)).toEqual(["Must be after 2027-01-01"])
    expect((await issuesOf(App(), S.Struct({ file: Form.Optional(Form.File) }), formOf({ file: "text" }))).map(({ message }) => message)).toEqual(["Must be a file"])
  })

  it("names a size that would pass", async () => {
    const upTo = (maxSize: number) => S.Struct({ file: Form.File.check(S.makeFilter(() => false, { representation: { id: "effect/schema/isMaxSize", payload: { maxSize } } } as never)) })
    const one = async (maxSize: number) => (await issuesOf(App(), upTo(maxSize), formOf({ file: new File(["x"], "a.txt") })))[0]?.message
    expect(await one(1_250_000)).toBe("Must be 1.2 MB or smaller")
    expect(await one(5 * 1024 * 1024)).toBe("Must be 5 MB or smaller")
  })
})

describe("every kind of field, in every place, sent every way", () => {
  /** A wrong value as a person would type it, and what seam says of it. */
  const kinds: Record<string, { readonly schema: Codec; readonly wrong: string; readonly says: string }> = {
    text: { schema: S.String.check(S.isMinLength(3)), wrong: "ab", says: "Must be at least 3 characters" },
    "whole number": { schema: S.Int, wrong: "x", says: "Must be a number" },
    number: { schema: S.Number, wrong: "x", says: "Must be a number" },
    "number in bounds": { schema: S.Int.check(S.isGreaterThan(5)), wrong: "2", says: "Must be more than 5" },
    choice: { schema: S.Literals(["free", "pro"]), wrong: "gold", says: "Must be one of: free, pro" },
    pattern: { schema: S.String.check(S.isPattern(/@/)), wrong: "x", says: "Not in the right format" },
    "the author's expected": { schema: S.String.check(S.isPattern(/^\d{5}$/, { expected: "Postcode < 5 digits" })), wrong: "x", says: "Must be Postcode < 5 digits" },
    "the author's message": { schema: S.String.check(S.isMinLength(3, { message: "Too short" })), wrong: "ab", says: "Too short" },
    date: { schema: S.Date, wrong: "x", says: "Must be a valid date" },
  }
  type Tree = { readonly [key: string]: unknown }
  /** Where the field sits: its schema there, a value around it, and its path. */
  const places: Record<string, { readonly around: (schema: Codec) => Codec; readonly put: (value: unknown) => Tree; readonly path: ReadonlyArray<string | number> }> = {
    alone: { around: (f) => S.Struct({ f: f as never }), put: (f) => ({ f }), path: ["f"] },
    "in a group": { around: (f) => S.Struct({ a: S.Struct({ f: f as never }) }), put: (f) => ({ a: { f } }), path: ["a", "f"] },
    "two groups down": { around: (f) => S.Struct({ a: S.Struct({ b: S.Struct({ f: f as never }) }) }), put: (f) => ({ a: { b: { f } } }), path: ["a", "b", "f"] },
    "in a list": { around: (f) => S.Struct({ fs: S.Array(f as never) }), put: (f) => ({ fs: [f, f] }), path: ["fs", 1] },
    "in a list of one": { around: (f) => S.Struct({ fs: S.Array(f as never) }), put: (f) => ({ fs: [f] }), path: ["fs", 0] },
    "in the second group of a list": { around: (f) => S.Struct({ rows: S.Array(S.Struct({ n: S.String, f: f as never })) }), put: (f) => ({ rows: [{ n: "x", f }, { n: "y", f }] }), path: ["rows", 1, "f"] },
    "in a group that may be left out": { around: (f) => S.Struct({ a: S.optional(S.Struct({ f: f as never })) }), put: (f) => ({ a: { f } }), path: ["a", "f"] },
  }
  /** A form's names for a tree: `a[b][0]`, or `a.b.0` for the other spelling. */
  const entries = (value: unknown, name: string, inner: (name: string, key: string) => string): ReadonlyArray<readonly [string, string]> =>
    typeof value === "object" && value !== null
      ? Object.entries(value).flatMap(([key, item]) => entries(item, name === "" ? key : inner(name, key), inner))
      : value === undefined ? [] : [[name, String(value)]]
  const form = (tree: Tree, inner: (name: string, key: string) => string): FormData => {
    const data = new FormData()
    for (const [name, value] of entries(tree, "", inner)) data.append(name, value)
    return data
  }
  const repeated = (tree: Tree): FormData => form(tree, (name, key) => /^\d+$/.test(key) ? name : `${name}[${key}]`)
  const ways: Record<string, (tree: Tree) => FormData> = {
    "a[b]": (tree) => form(tree, (name, key) => `${name}[${key}]`),
    "a.b": (tree) => form(tree, (name, key) => `${name}.${key}`),
  }

  const pairs = Object.keys(kinds).flatMap((kind) => Object.keys(places).map((place) => [kind, place] as const))
  it.each(pairs)("%s, %s", async (kindName, placeName) => {
    const [kind, place] = [kinds[kindName]!, places[placeName]!]
    const app = App()
    const save = app.action({ input: place.around(kind.schema) }, () => Effect.void)
    const said = async (input: unknown): Promise<ReadonlyArray<string>> => {
      const { result } = await SeamTest.action(save, input as never) as { readonly result: ActionResult.ActionResult<unknown, ActionResult.InvalidInput> }
      const at = place.path.join(".")
      return result._tag === "Success" ? [] : result.error.issues.filter(({ path }) => path.join(".") === at).map(({ message }) => message)
    }
    const spellings = placeName.startsWith("in a list") ? { ...ways, "a, a": repeated } : ways
    for (const [way, send] of Object.entries(spellings)) {
      expect(await said(send(place.put(kind.wrong))), `${way}, wrong`).toEqual([kind.says])
      const empty = await said(send(place.put("")))
      expect(empty, `${way}, empty`).toEqual([kindName === "the author's message" ? "Too short" : "Required"])
    }
    // Data has no text for a number, so a wrong value there is of the wrong type or breaks the same rule.
    if (kind.schema.ast._tag === "String") {
      expect(await said(place.put(kind.wrong)), "data, wrong").toEqual([kind.says])
      expect(await said(place.put(undefined)), "data, undefined").toEqual(["Required"])
    }
  })
})

describe("words that name the right thing", () => {
  it("a row left out of a numbered list is Required", async () => {
    expect(await issuesOf(App(), S.Struct({ tags: S.Array(S.Int) }), formOf({ "tags[0]": "1", "tags[2]": "3" }))).toEqual([{ path: ["tags", 1], message: "Required" }])
    expect(await issuesOf(App(), S.Struct({ rows: S.Array(S.Struct({ n: S.Int })) }), formOf({ "rows[0][n]": "1", "rows[2][n]": "3" }))).toEqual([{ path: ["rows", 1], message: "Required" }])
  })

  it.each([[900, "900 bytes"], [1024, "1 KB"], [1000, "1 KB"], [6_400_000, "6.4 MB"], [5_000_000, "5 MB"], [5 * 1024 ** 2, "5 MB"], [1.5 * 1024 ** 2, "1.5 MB"], [2 * 1024 ** 3, "2 GB"], [0, "0 bytes"]])("a size of %i reads as %s, as a minimum and a maximum", async (size, words) => {
    const sized = (id: string, payload: object) => S.Struct({ file: Form.File.check(S.makeFilter(() => false, { representation: { id: `effect/schema/${id}`, payload } } as never)) })
    const one = async (schema: Codec) => (await issuesOf(App(), schema, formOf({ file: new File(["x"], "a.txt") })))[0]?.message
    expect(await one(sized("isMaxSize", { maxSize: size }))).toBe(`Must be ${words} or smaller`)
    expect(await one(sized("isMinSize", { minSize: size }))).toBe(`Must be at least ${words}`)
  })

  it("an exact count, and an expected that looks like a type", async () => {
    expect(await said(S.String.check(S.isBetweenCodePoints(4, 4)), "x")).toEqual(["Must be exactly 4 characters"])
    expect(await said(S.Number.check(S.isLessThan(10, { expected: "a number < 10" })), 11)).toEqual(["Must be a number < 10"])
    expect(await said(S.String.annotate({ expected: "Postcode" }), 1)).toEqual(["Must be Postcode"])
    expect(await said(S.ReadonlyMap(S.String, S.Int), "x")).toEqual(["Not valid"])
  })
})

describe("beside Effect's own formatter", () => {
  const byEffect = SchemaIssue.makeFormatterStandardSchemaV1()
  const Tree: Codec = S.Struct({ name: S.NonEmptyString, kids: S.Array(S.suspend((): Schema.Codec<unknown, unknown> => Tree as Schema.Codec<unknown, unknown>)) })
  const inner = S.String.check(S.isMinLength(3, { message: "inner words" }))
  it.each<[string, Codec, unknown]>([
    ["nested and listed", S.Struct({ a: S.Struct({ b: S.Array(S.Struct({ c: S.Int })) }) }), { a: { b: [{ c: 1.5 }, {}, { c: "x" }] } }],
    ["recursive", Tree, { name: "", kids: [{ name: "x", kids: [{ name: "", kids: 1 }] }] }],
    ["a tagged union", S.Struct({ s: S.Union([S.TaggedStruct("A", { a: S.Int }), S.TaggedStruct("B", { b: S.String })]) }), { s: { _tag: "A", a: "x" } }],
    ["a tuple and a record", S.Struct({ t: S.Tuple([S.String, S.Int]), r: S.Record(S.String, S.Int) }), { t: ["a", "b"], r: { x: 1.5, y: "z" } }],
    ["several checks", S.Struct({ p: S.String.check(S.isMinLength(5), S.isPattern(/\d/)) }), { p: "ab" }],
    ["a message on the type, the check and the key", S.Struct({ a: S.String.annotate({ message: "type words" }), b: inner, c: S.String.annotateKey({ messageMissingKey: "key words" }) }), { a: 1, b: "x" }],
    ["a message inside a check that has none", S.Struct({ r: S.Record(S.String, S.String).check(S.isPropertyNames(S.String.check(S.isPattern(/^[a-z]+$/, { message: "lowercase keys only" })))) }), { r: { AB: "x" } }],
    ["a filter that names a field", S.Struct({ p: S.String, again: S.String }).check(S.makeFilter((v) => v.p === v.again || { path: ["again"], issue: "Not the same" })), { p: "a", again: "b" }],
  ])("%s: the same fields in the same order, and the author's words", async (_name, schema, input) => {
    const exit = await Effect.runPromiseExit(Schema.decodeUnknownEffect(schema, { errors: "all" })(input))
    const issue = Exit.isFailure(exit) ? (Cause.squash(exit.cause) as Schema.SchemaError).issue : undefined
    const theirs = byEffect(issue!).issues!.map(({ path, message }) => ({ path: (path ?? []).map((key) => typeof key === "object" ? key.key : key), message }))
    const ours = await issuesOf(App(), schema, input)
    expect(ours.map(({ path }) => path)).toEqual(theirs.map(({ path }) => path))
    ours.forEach(({ message }, i) => {
      const own = /words|lowercase keys only|Not the same/.test(theirs[i]!.message)
      if (own) expect(message).toBe(theirs[i]!.message)
      else expect(message).not.toMatch(/^Expected|Missing key/)
    })
  })

  it("costs no more for a form with a thousand wrong fields", async () => {
    const form = new FormData()
    for (let i = 0; i < 990; i++) form.append("tags", "x")
    const save = App().action({ input: S.Struct({ tags: S.Array(S.Int) }) }, () => Effect.void)
    await SeamTest.action(save, form as never)
    const started = performance.now()
    for (let i = 0; i < 5; i++) await SeamTest.action(save, form as never)
    expect((performance.now() - started) / 5).toBeLessThan(25)
  })
})

describe("your own words", () => {
  const Named = S.Struct({
    name: S.String.annotate({ message: "Tell us your name" }).check(S.isMinLength(2, { message: "Too short" })).annotateKey({ messageMissingKey: "We need a name" }),
    age: S.Int,
  })

  it("in the schema always win, and the messages option never sees them", async () => {
    const seen: Array<string> = []
    const app = Seam.make(Layer.empty, { messages: ({ rule }) => void seen.push(rule) })
    const messages = async (input: unknown) => (await issuesOf(app, Named, input)).map(({ message }) => message)
    expect(await messages({ age: 1 })).toEqual(["We need a name"])
    expect(await messages({ name: 1, age: 1 })).toEqual(["Tell us your name"])
    expect(await messages({ name: "", age: 1 })).toEqual(["Too short"])
    expect(seen).toEqual([])
  })

  it("in the option get the rule, its values and seam's English, and undefined keeps it", async () => {
    const app = Seam.make(Layer.empty, {
      messages: ({ rule, values, path, message }) => rule === "minLength" ? `${path.join(".")}: mindestens ${String(values.min)} Zeichen (${message})` : undefined,
    })
    const schema = S.Struct({ pass: S.String.check(S.isMinLength(8)), age: S.Int })
    expect((await issuesOf(app, schema, { pass: "abc" })).map(({ message }) => message)).toEqual(["pass: mindestens 8 Zeichen (Must be at least 8 characters)", "Required"])
  })

  it("can follow the visitor's language, and a route and a guarded app use them too", async () => {
    const app = Seam.make(Layer.empty, {
      messages: Effect.map(Seam.cookie("lang"), (lang) => ({ rule }) => lang === "de" && rule === "required" ? "Pflichtfeld" : undefined),
    })
    const save = app.with(Effect.void).action({ input: S.Struct({ name: S.String }) }, () => Effect.void)
    const one = async (cookies: Record<string, string>) => JSON.stringify((await SeamTest.action(save, {} as never, { cookies }) as { result: unknown }).result)
    expect(await one({ lang: "de" })).toContain("Pflichtfeld")
    expect(await one({})).toContain("Required")
    const POST = app.route({ body: S.Struct({ name: S.String }) }, () => Effect.succeed(new Response()))
    const request = new Request("http://x/a", { method: "POST", body: "{}", headers: { "content-type": "application/json" } })
    const { response } = await SeamTest.route(POST, request, { cookies: { lang: "de" } })
    expect([response.status, await response.text()]).toEqual([400, expect.stringContaining("Pflichtfeld")])
  })

  it.each<[string, Seam.MakeOptions["messages"]]>([
    ["throws", () => { throw new Error("no dictionary") }],
    ["fails", Effect.die(new Error("no dictionary"))],
  ])("an option that %s falls back to seam's, and is logged", async (_name, messages) => {
    const logged = vi.spyOn(console, "log").mockImplementation(() => {})
    const app = Seam.make(Layer.empty, { messages })
    expect((await issuesOf(app, S.Struct({ name: S.String }), {})).map(({ message }) => message)).toEqual(["Required"])
    expect(logged.mock.calls.flat().map(String).join(" ")).toContain("seam: the messages option failed")
  })
})
