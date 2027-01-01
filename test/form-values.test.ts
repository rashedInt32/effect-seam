// SPEC D48: what a form posted without JavaScript gets back after a failure.
import { afterEach, describe, expect, it, vi } from "@effect/vitest"
import { Context, Effect, Layer, Redacted, Schema, SchemaTransformation } from "effect"
import * as Runtime from "../src/internal/runtime.ts"
import { ActionResult, Form, Nav, Seam } from "../src/index.ts"
import { inRequest, thrown } from "./helpers.ts"

afterEach(() => {
  Runtime.resetAll()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

const MULTIPART = { "content-type": "multipart/form-data; boundary=x" }
const formOf = (entries: ReadonlyArray<readonly [string, string | File]>) => {
  const form = new FormData()
  for (const [name, value] of entries) form.append(name, value)
  return form
}
class Busy extends Schema.TaggedError<Busy>()("Busy", {}) {}

/** Posts a form that fails, as a browser without JavaScript does, and gives back the values. */
const posted = async (
  input: Schema.Top,
  entries: ReadonlyArray<readonly [string, string | File]>,
  headers: Record<string, string> = MULTIPART,
) => {
  const App = Seam.make(Layer.empty)
  const action = App.action({ input: input as Schema.Codec<unknown, unknown>, errors: [Busy] }, () => Effect.fail(new Busy()))
  const state = await inRequest({ headers }, () => action(ActionResult.initial, formOf(entries)))
  expect(state._tag).toBe("Failure")
  return (state as ActionResult.Failure<unknown>).values
}

const Text = Schema.optional(Schema.Unknown)
const fields = (...names: ReadonlyArray<string>) => Schema.Struct(Object.fromEntries(names.map((name) => [name, Text])))

describe("a form posted without JavaScript", () => {
  it("gets back what was typed, for bad input and for a declared error", async () => {
    const Job = Schema.Struct({ type: Schema.String, count: Schema.Int })
    expect(await posted(Job, [["type", "email"], ["count", "two"]])).toEqual({ type: "email", count: "two" })
    // This one passes the schema and fails in the handler.
    expect(await posted(Job, [["type", ""], ["count", "2"]])).toEqual({ type: "", count: "2" })
  })

  it("gets a list for a name sent more than once", async () => {
    expect(await posted(fields("tags", "one"), [["tags", "a"], ["tags", "b"], ["one", "x"]])).toEqual({ tags: ["a", "b"], one: "x" })
  })

  it.each([
    ["address[zip]", "address[zip]"],
    ["address.zip", "address[zip]"],
    ["address[lines][0]", "address[lines][0]"],
    ["address[]", "address"],
    ["address", "address"],
  ])("spells %s as fieldErrors does", async (name, key) => {
    expect(await posted(fields("address"), [[name, "x"]])).toEqual({ [key]: "x" })
  })

  it("says nothing of a name whose place in a list is not known", async () => {
    expect(await posted(fields("rows"), [["rows[][name]", "x"]])).toEqual({})
  })
})

describe("no values", () => {
  const Job = Schema.Struct({ type: Schema.Int })
  const entries = [["type", "x"]] as const

  it("with JavaScript, since the form still holds its text", async () => {
    expect(await posted(Job, entries, { ...MULTIPART, "next-action": "abc" })).toBeUndefined()
  })

  it("in a test that calls the action with no request headers", async () => {
    expect(await posted(Job, entries, {})).toBeUndefined()
  })

  it("for a data call, a plain form action and a success", async () => {
    const App = Seam.make(Layer.empty)
    const action = App.action({ input: Job }, () => Effect.succeed("ok"))
    vi.spyOn(console, "warn").mockImplementation(() => {})
    const call = (...args: ReadonlyArray<unknown>) =>
      inRequest({ headers: MULTIPART }, () => (action as unknown as (...args: ReadonlyArray<unknown>) => Promise<object>)(...args))
    expect(await call({ type: "x" })).not.toHaveProperty("values")
    expect(await call(formOf(entries))).not.toHaveProperty("values")
    expect(await call(ActionResult.initial, formOf([["type", "1"]]))).toEqual({ _tag: "Success", value: "ok" })
  })

  it("from the state the browser sent, which anyone can write", async () => {
    const App = Seam.make(Layer.empty)
    const action = App.action({ input: Job }, () => Effect.void)
    const forged = { _tag: "Failure", error: { _tag: "InvalidInput", issues: [] }, values: { type: "forged", evil: "x" } }
    const state = await inRequest({ headers: MULTIPART }, () => action(forged as never, formOf(entries)))
    expect((state as ActionResult.Failure<unknown>).values).toEqual({ type: "x" })
  })

  it("when a guard sends the visitor away", async () => {
    class User extends Context.Service<User, string>()("values/User") {}
    const action = Seam.make(Layer.empty).with(User, Nav.redirect("/login")).action({ input: Job }, () => Effect.void)
    const error = await thrown(() => inRequest({ headers: MULTIPART }, () => action(ActionResult.initial, formOf(entries))))
    expect(JSON.stringify(error)).not.toContain("values")
  })
})

describe("never sent back", () => {
  const safe = ["ok", "fine"] as const
  // `null` says a field was sent, so that a box that was on does not come back off.
  const Secret = Schema.RedactedFromValue(Schema.String)
  const File_ = new File(["x"], "me.png")

  it("a file, or the name of one", async () => {
    expect(await posted(Schema.Struct({ ok: Schema.String, avatar: Form.File }), [safe, ["avatar", File_]])).toEqual({ ok: "fine" })
  })

  it("a field the schema does not declare, and React's own", async () => {
    expect(await posted(fields("ok"), [safe, ["other", "x"], ["$ACTION_KEY", "k"], ["__proto__", "x"]])).toEqual({ ok: "fine" })
    const Any = Schema.Record(Schema.String, Schema.String)
    expect(await posted(Any, [safe, ["any", "y"], ["$ACTION_REF_1", "k"], ["__proto__", "x"]])).toEqual({ ok: "fine", any: "y" })
  })

  it("anything, when the schema names no fields", async () => {
    expect(await posted(Schema.Unknown, [safe])).toEqual({})
  })

  it.each([
    ["redacted", Secret],
    ["redacted with a check and a title", Secret.check(Schema.makeFilter(() => true)).annotate({ title: "Key" })],
    ["optional", Schema.optional(Secret)],
    ["nullable", Schema.NullOr(Secret)],
    ["a list", Schema.Array(Secret)],
    ["a struct that holds one", Schema.Struct({ a: Schema.String, b: Secret })],
    ["JSON text that holds one", Schema.fromJsonString(Schema.Struct({ b: Secret }))],
    ["a record of them", Schema.Record(Schema.String, Secret)],
  ])("a field that is %s", async (_name, schema) => {
    const input = Schema.Struct({ ok: Schema.String, hidden: schema as Schema.Codec<unknown, unknown> })
    expect(await posted(input, [safe, ["hidden", "s3cret"], ["hidden[b]", "s3cret"], ["hidden.b", "s3cret"]])).toEqual({ ok: "fine", hidden: null, "hidden[b]": null })
  })

  it("a redacted field of a class, a union, a recursive schema and an outer transformation", async () => {
    class Login extends Schema.Class<Login>("Login")({ ok: Schema.String, key: Secret }) {}
    expect(await posted(Login, [safe, ["key", "s3cret"]])).toEqual({ ok: "fine", key: null })
    class Longer extends Login.extend<Longer>("Longer")({ more: Schema.String }) {}
    expect(await posted(Longer, [safe, ["key", "s3cret"], ["more", "x"]])).toEqual({ ok: "fine", key: null, more: "x" })
    const Either = Schema.Union([Schema.Struct({ ok: Schema.String, key: Schema.String }), Schema.Struct({ ok: Schema.String, key: Secret })])
    expect(await posted(Either, [safe, ["key", "s3cret"]])).toEqual({ ok: "fine", key: null })
    interface Tree {
      readonly ok: string
      readonly next?: Tree | undefined
    }
    const Tree: Schema.Codec<Tree> = Schema.Struct({ ok: Schema.String, next: Schema.optional(Schema.suspend((): Schema.Codec<Tree> => Tree)) })
    expect(await posted(Tree, [safe, ["next[ok]", "deep"]])).toEqual({ ok: "fine", "next[ok]": "deep" })
  })

  const Plain = Schema.Struct({ ok: Schema.String, key: Schema.String })
  const KeyIsK = Schema.Struct({ ok: Schema.String, key: Secret }).pipe(Schema.encodeKeys({ key: "k" }))
  it.each([
    ["has another name in the form", KeyIsK],
    ["swaps its name with a plain one", Schema.Struct({ key: Secret, k: Schema.String, ok: Schema.String }).pipe(Schema.encodeKeys({ key: "k", k: "key" }))],
    ["is renamed in one member of a union", Schema.Union([KeyIsK, Plain])],
    ["is the whole input", Schema.RedactedFromValue(Schema.Struct({ ok: Schema.String, k: Schema.String }))],
    ["is a whole member of a union", Schema.Union([Schema.RedactedFromValue(Schema.Struct({ ok: Schema.String, k: Schema.String })), Plain])],
    ["sits in a layer between", Schema.Struct({ ok: Schema.String, k: Schema.String }).pipe(
      Schema.decodeTo(Schema.Struct({ key: Secret }), SchemaTransformation.transform({ decode: ({ k }) => ({ key: k }), encode: ({ key }) => ({ ok: "", k: key }) })),
      Schema.decodeTo(Schema.Struct({ done: Schema.String }), SchemaTransformation.transform({ decode: () => ({ done: "" }), encode: () => ({ key: Redacted.make("") }) })),
    )],
  ])("anything, when a redacted field %s", async (_name, schema) => {
    const values = await posted(schema, [safe, ["k", "s3cret"], ["key", "s3cret"]])
    expect(JSON.stringify(values)).not.toMatch(/s3cret|fine/)
  })

  it("but a renamed field is fine when nothing is redacted", async () => {
    const Renamed = Schema.Struct({ ok: Schema.String, title: Schema.String }).pipe(Schema.encodeKeys({ title: "t" }))
    expect(await posted(Renamed, [safe, ["t", "x"]])).toEqual({ ok: "fine", t: "x" })
  })

  it.each([
    "password", "newPassword", "password_confirm", "confirm-password", "PASSWORD", "passwd", "passphrase", "passcode", "pwd", "userPwd",
    "secret", "clientSecret", "cardnumber", "cardNumber", "credit_card_number", "apiKey", "api_key", "privateKey",
    "creditCard", "securityCode",
    "pin", "pinCode", "SIMPin", "pin2", "otp", "cvc", "cvv", "card[cvc]", "ssn", "token", "accessToken", "accesstoken", "CSRFToken", "csrftoken",
    "login[password]", "login.pin",
  ])("a field named %s", async (name) => {
    const top = /^[^.[]+/.exec(name)![0]
    const values = await posted(fields("ok", top), [safe, [name, "s3cret"]])
    expect(Object.values(values!)).toEqual(["fine", null])
  })

  it.each(["shipping", "spinach", "opinion", "description", "discard", "company", "passenger", "card", "number"])(
    "but %s goes back",
    async (name) => {
      expect(await posted(fields(name), [[name, "x"]])).toEqual({ [name]: "x" })
    },
  )
})

// A review found three ways past the rules above, each a way to read a schema. So this asks the schema itself: it
// posts a word of its own in each field, sees which words the handler gets redacted, and looks for those.
describe("whatever reaches the handler redacted", () => {
  type Any = Schema.Codec<any, any>
  const Secret = Schema.RedactedFromValue(Schema.String)
  const any = (schema: Schema.Top) => schema as unknown as Any
  const plain = (word: string) => (name: string) => [[name, word]] as const
  /** A secret field's schema, and what a form sends for it. */
  const kinds: Record<string, readonly [Any, (word: string) => (name: string) => ReadonlyArray<readonly [string, string]>]> = {
    "plain": [any(Secret), plain],
    "optional": [any(Schema.optional(Secret)), plain],
    "nullable": [any(Schema.NullOr(Secret)), plain],
    "checked and named": [any(Secret.check(Schema.makeFilter(() => true)).annotate({ identifier: "Key" })), plain],
    "in a struct": [any(Schema.Struct({ b: Secret })), (word) => (name) => [[`${name}[b]`, word]]],
    "in a list": [any(Schema.Array(Secret)), (word) => (name) => [[name, word], [name, `${word}2`]]],
    "in JSON": [any(Schema.fromJsonString(Schema.Struct({ b: Secret }))), (word) => (name) => [[name, JSON.stringify({ b: word })]]],
    "of an optional form field": [any(Form.Optional(Secret)), plain],
  }
  const swap = { key: "k", k: "key" } as const
  /** An input with the secret in `key` and plain text in `k` and `ok`. The form may call them otherwise. */
  const shapes: Record<string, (secret: Any) => Any> = {
    "a struct": (key) => any(Schema.Struct({ key, k: Schema.String, ok: Schema.String })),
    "a struct with a check": (key) => any(Schema.Struct({ key, k: Schema.String, ok: Schema.String }).check(Schema.makeFilter(() => true))),
    "a struct with a name": (key) => any(Schema.Struct({ key, k: Schema.String, ok: Schema.String }).annotate({ identifier: "Input" })),
    "a renamed secret": (key) => any(Schema.Struct({ key, ok: Schema.String }).pipe(Schema.encodeKeys({ key: "k" }))),
    "swapped names": (key) => any(Schema.Struct({ key, k: Schema.String, ok: Schema.String }).pipe(Schema.encodeKeys(swap))),
    "names swapped twice": (key) => {
      const turn = SchemaTransformation.transform({ decode: (v: any) => ({ ...v, key: v.k, k: v.key }), encode: (v: any) => ({ ...v, key: v.k, k: v.key }) }) as never
      const loose = any(Schema.Struct({ key: Schema.Unknown, k: Schema.Unknown, ok: Schema.String }))
      return any(Schema.Struct({ key, k: Schema.String, ok: Schema.String }).pipe(Schema.decodeTo(loose, turn), Schema.decodeTo(loose, turn)))
    },
    "a class": (key) => any(class Input extends Schema.Class<Input>("Input")({ key, k: Schema.String, ok: Schema.String }) {}),
    "a renamed class": (key) => any((class Input extends Schema.Class<Input>("Input")({ key, k: Schema.String, ok: Schema.String }) {}).pipe(Schema.encodeKeys(swap) as never)),
    "a union's first member": (key) => any(Schema.Union([Schema.Struct({ key, ok: Schema.String }), Schema.Struct({ k: Schema.Int })])),
    "a union's second member": (key) => any(Schema.Union([Schema.Struct({ k: Schema.Int }), Schema.Struct({ key, ok: Schema.String })])),
    "a renamed member of a union": (key) => any(Schema.Union([Schema.Struct({ key, ok: Schema.String }).pipe(Schema.encodeKeys({ key: "k" })), Schema.Struct({ key: Schema.Int })])),
    "a recursive schema": (key) => {
      const Input: Any = any(Schema.Struct({ key, ok: Schema.String, next: Schema.optional(Schema.suspend((): Any => Input)) }))
      return Input
    },
    "a schema given later": (key) => any(Schema.suspend((): Any => any(Schema.Struct({ key, ok: Schema.String })))),
    "a layer on top": (key) =>
      any(Schema.Struct({ k: key, ok: Schema.String }).pipe(Schema.decodeTo(
        any(Schema.Struct({ key: Schema.Unknown, ok: Schema.String })),
        SchemaTransformation.transform({ decode: (v: any) => ({ key: v.k, ok: v.ok }), encode: (v: any) => ({ k: v.key, ok: v.ok }) }) as never,
      ))),
    "a whole that is redacted": (_key) => any(Schema.RedactedFromValue(Schema.Struct({ k: Schema.String, ok: Schema.String }))),
    "a record": (key) => any(Schema.Record(Schema.String, key)),
  }

  const redactedIn = (value: unknown): ReadonlyArray<unknown> =>
    Redacted.isRedacted(value) ? [Redacted.value(value)]
      : typeof value === "object" && value !== null ? Object.values(value).flatMap(redactedIn) : []

  // A record's values can't be optional.
  const pairs = Object.keys(shapes).flatMap((shape) =>
    Object.keys(kinds).filter((kind) => shape !== "a record" || !kind.includes("optional")).map((kind) => [shape, kind] as const))
  it.each(pairs)(
    "stays here, for %s with one that is %s",
    async (shape, kind) => {
      const [secret, send] = kinds[kind]!
      const App = Seam.make(Layer.empty)
      let got: unknown
      const action = App.action({ input: shapes[shape]!(secret), errors: [Busy] }, (input) => {
        got = input
        return Effect.fail(new Busy())
      })
      // The secret may have either name in the form, so each way is tried. One of them fits the schema.
      let hidden = 0
      for (const [secretName, plainName] of [["key", "k"], ["k", "key"]] as const) {
        got = undefined
        const others = [["ok", "fine-word"], [plainName, "second-word"]] as const
        const entries = [...send("first-word")(secretName), ...(shape === "a record" ? [] : others)]
        const state = await inRequest({ headers: MULTIPART }, () => action(ActionResult.initial, formOf(entries)))
        const back = JSON.stringify((state as ActionResult.Failure<unknown>).values)
        const secrets = redactedIn(got).flatMap((value) => JSON.stringify(value).match(/[a-z]+-word\d?/g) ?? [])
        hidden += secrets.length
        expect(secrets.filter((word) => back.includes(word)), back).toEqual([])
      }
      // Else the schema took neither form, and this proved nothing.
      expect(hidden).toBeGreaterThan(0)
    },
  )
})

describe("the size of it", () => {
  it("is at most 256 KB, in the form's order, and dev names what was left out", async () => {
    vi.stubEnv("NODE_ENV", "development")
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    // Three bytes each in UTF-8, one in a count of characters.
    const long = "€".repeat(80_000)
    expect(await posted(fields("a", "b", "c"), [["a", long], ["b", long], ["c", "short"]])).toEqual({ a: long, b: null, c: "short" })
    const said = warn.mock.calls.map(String).join("\n")
    expect(said).toContain("b")
    expect(said).toContain("256 KB")
    expect(said).not.toContain("€")
  })

  it("counts the names too, also of fields whose text stays here", async () => {
    const names = Array.from({ length: 3_200 }, (_, i) => `token${i}${"x".repeat(185)}`)
    const values = await posted(Schema.Record(Schema.String, Schema.String), names.map((name) => [name, "s3cret"]))
    expect(JSON.stringify(values).length).toBeLessThanOrEqual(256 * 1024)
    expect(Object.keys(values!).length).toBeGreaterThan(1_000)
  })

  it("does not read a name nested past the limit, which takes long", async () => {
    const started = performance.now()
    expect(await posted(fields("title"), [["title", "x"], [`title${".a".repeat(495_000)}`, "y"]])).toEqual({ title: "x" })
    // It took 170 ms or more, and the plain decode of such a name takes 20.
    expect(performance.now() - started).toBeLessThan(100)
  })
})
