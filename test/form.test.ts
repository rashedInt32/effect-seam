// Audit B4: Form.Checkbox and Form.Optional, and an untouched file input
// counts as absent.
import { afterEach, describe, expect, it } from "@effect/vitest"
import { Effect, Layer, Schema } from "effect"
import * as Runtime from "../src/internal/runtime.ts"
import { ActionResult, Form, Seam } from "../src/index.ts"
import { inRequest } from "./helpers.ts"

afterEach(() => Runtime.resetAll())

const submit = async (input: Schema.Top, form: FormData | object) => {
  const App = Seam.make(Layer.empty)
  const action = App.action({ input: input as Schema.Codec<unknown, unknown> }, (value) => Effect.succeed(value))
  return inRequest({}, () => action(form as never))
}

const formOf = (entries: Record<string, string | File>) => {
  const form = new FormData()
  for (const [name, value] of Object.entries(entries)) form.append(name, value)
  return form
}

/** As the browser posts it, and as it arrives when React's client sent the form. */
const untouched = (name = "") => new File([], name, { type: "application/octet-stream" })

describe("Form.Checkbox", () => {
  const Terms = Schema.Struct({ agree: Form.Checkbox })

  it("is true when the box is checked", async () => {
    expect(await submit(Terms, formOf({ agree: "on" }))).toEqual(ActionResult.success({ agree: true }))
  })

  it("is false when the box is unchecked, so the field is missing", async () => {
    expect(await submit(Terms, formOf({}))).toEqual(ActionResult.success({ agree: false }))
  })

  it("takes a boolean from plain data", async () => {
    expect(await submit(Terms, { agree: true })).toEqual(ActionResult.success({ agree: true }))
    expect(await submit(Terms, {})).toEqual(ActionResult.success({ agree: false }))
  })

})

describe("Form.Optional", () => {
  const Profile = Schema.Struct({ age: Form.Optional(Schema.Int), nick: Form.Optional(Schema.NonEmptyString) })

  it("treats an empty field as absent", async () => {
    expect(await submit(Profile, formOf({ age: "", nick: "" }))).toEqual(ActionResult.success({ age: undefined, nick: undefined }))
  })

  it("decodes a filled field", async () => {
    expect(await submit(Profile, formOf({ age: "42", nick: "ada" }))).toEqual(ActionResult.success({ age: 42, nick: "ada" }))
  })

  it("still rejects a bad value, at the field's path", async () => {
    const state = await submit(Profile, formOf({ age: "x" }))
    expect(state).toMatchObject({ _tag: "Failure", error: { _tag: "InvalidInput", issues: [{ path: ["age"] }] } })
  })

  it("allows the field to be missing", async () => {
    expect(await submit(Profile, formOf({}))).toEqual(ActionResult.success({}))
  })
})

describe.each([[""], ["undefined"]])("an untouched file input, named %j", (name) => {
  it("fails a required Form.File", async () => {
    const state = await submit(Schema.Struct({ avatar: Form.File }), formOf({ avatar: untouched(name) }))
    expect(state).toMatchObject({ _tag: "Failure", error: { _tag: "InvalidInput", issues: [{ path: ["avatar"] }] } })
  })

  it("is absent for Form.Optional(Form.File)", async () => {
    const state = await submit(Schema.Struct({ avatar: Form.Optional(Form.File) }), formOf({ avatar: untouched(name) }))
    expect(state).toEqual(ActionResult.success({ avatar: undefined }))
  })

  it("leaves a real empty file alone", async () => {
    const empty = new File([], "empty.txt")
    const state = await submit(Schema.Struct({ doc: Form.File }), formOf({ doc: empty }))
    expect(state).toMatchObject({ _tag: "Success", value: { doc: { name: "empty.txt" } } })
  })
})
