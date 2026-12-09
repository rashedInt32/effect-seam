// Audit C3: in dev, an action that returns a class instance fails with a
// message that says what to do, and a plain form post that drops a Failure warns.
import { afterEach, describe, expect, it } from "@effect/vitest"
import { vi } from "vitest"
import { DateTime, Effect, Layer, Option, Schema } from "effect"
import * as Runtime from "../src/internal/runtime.ts"
import { ActionResult, Seam } from "../src/index.ts"

afterEach(() => {
  Runtime.resetAll()
  vi.unstubAllEnvs()
})

class Point {
  constructor(readonly x: number) {}
}
class Busy extends Schema.TaggedError<Busy>()("Busy", {}) {}

const returning = (value: unknown) => Seam.make(Layer.empty).action(Effect.succeed(value))

describe("in dev, an action's return value", () => {
  it.each([
    ["an Option", Option.some(1), "an Option at the top level"],
    ["a class instance", new Point(1), "a Point at the top level"],
    ["a nested Option", { items: [1, Option.none()] }, "an Option at items[1]"],
    ["a DateTime", { at: DateTime.makeUnsafe(0) }, "at at"],
  ])("fails clearly for %s", async (_label, value, where) => {
    const error = await returning(value)().then(() => undefined, (e: unknown) => e)
    expect(String(error)).toContain("seam: the action returned")
    expect(String(error)).toContain(where)
    expect(String(error)).toContain("output")
  })

  it.each([
    ["plain data", { id: "j1", tags: ["a"], nested: { n: 1, empty: null, missing: undefined } }],
    ["built-ins React can send", { at: new Date(0), map: new Map([["a", 1]]), set: new Set([1]), big: 1n }],
    ["an object with no prototype", Object.assign(Object.create(null), { a: 1 })],
  ])("passes %s", async (_label, value) => {
    expect(await returning(value)()).toEqual(ActionResult.success(value))
  })

  it("is not checked when an output schema encodes it", async () => {
    const App = Seam.make(Layer.empty)
    const act = App.action({ output: Schema.Option(Schema.Number) }, Effect.succeed(Option.some(1)))
    expect(await act()).toMatchObject({ _tag: "Success" })
  })

  it("is not checked in production", async () => {
    vi.stubEnv("NODE_ENV", "production")
    expect(await returning(Option.some(1))()).toEqual(ActionResult.success(Option.some(1)))
  })
})

describe("in dev, a plain form post", () => {
  const failing = () => Seam.make(Layer.empty).action({ errors: [Busy] }, Effect.fail(new Busy()))

  it("warns when it drops a Failure", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    try {
      await failing()(new FormData() as never)
      expect(warn).toHaveBeenCalledTimes(1)
      expect(String(warn.mock.calls[0]![0])).toContain("seam: a plain <form action> dropped a Failure (Busy)")
      expect(String(warn.mock.calls[0]![0])).toContain("useActionState")
    } finally {
      warn.mockRestore()
    }
  })

  it("stays quiet for data calls, useActionState, and in production", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    try {
      const act = failing()
      await act()
      await act(ActionResult.initial as never, new FormData() as never)
      vi.stubEnv("NODE_ENV", "production")
      await act(new FormData() as never)
      expect(warn).not.toHaveBeenCalled()
    } finally {
      warn.mockRestore()
    }
  })
})
