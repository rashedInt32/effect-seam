// Review R1: the decoders are their own module, testable without an app,
// a runtime or a request.
import { describe, expect, it } from "@effect/vitest"
import { Effect, Exit, Schema } from "effect"
import * as Decode from "../src/internal/decode.ts"
import { isNavigation } from "../src/Nav.ts"

const failureOf = async (effect: Effect.Effect<unknown, unknown>) => {
  const exit = await Effect.runPromiseExit(effect)
  return Exit.isFailure(exit) ? Exit.findErrorOption(exit) : undefined
}

describe("Decode", () => {
  it("paramsDecoder decodes from strings and fails a mismatch with notFound", async () => {
    const decode = Decode.paramsDecoder(Schema.Struct({ id: Schema.Int }), "params")
    expect(await Effect.runPromise(decode({ id: "7" }))).toEqual({ id: 7 })
    const failure = await failureOf(decode({ id: "x" }))
    expect(failure?._tag === "Some" && isNavigation(failure.value) && failure.value.kind).toBe("notFound")
  })

  it("inputDecoder reads a FormData from strings and plain data as written", async () => {
    const decode = Decode.inputDecoder(Schema.Struct({ count: Schema.Int, tags: Schema.Array(Schema.String) }))
    const form = new FormData()
    form.append("count", "3")
    form.append("tags", "a")
    expect(await Effect.runPromise(decode(form))).toEqual({ count: 3, tags: ["a"] })
    expect(await Effect.runPromise(decode({ count: 3, tags: [] }))).toEqual({ count: 3, tags: [] })
    const lookAlike = { getAll: () => [], append: () => {} }
    expect(await failureOf(decode(lookAlike))).toMatchObject({ value: { _tag: "InvalidInput" } })
  })

  it("caps issues at 100, and reports one issue for input over 1,000 values", async () => {
    const decode = Decode.inputDecoder(Schema.Array(Schema.Int))
    const issues = async (raw: unknown) => {
      const failure = await failureOf(decode(raw))
      return failure?._tag === "Some" ? (failure.value as Decode.InvalidInputFailure).issues.length : 0
    }
    expect(await issues(Array.from({ length: 150 }, () => "x"))).toBe(100)
    expect(await issues(Array.from({ length: 1001 }, () => "x"))).toBe(1)
  })

  it("queryDecoder lets one value fill an array field", async () => {
    const decode = Decode.queryDecoder(Schema.Struct({ tag: Schema.Array(Schema.String) }))
    expect(await Effect.runPromise(decode({ tag: "a" }))).toEqual({ tag: ["a"] })
  })
})
