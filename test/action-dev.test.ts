// Audit C3: in dev, an action that returns a class instance fails with a
// message that says what to do, and a plain form post that drops a Failure warns.
import { afterEach, describe, expect, it } from "@effect/vitest"
import { vi } from "vitest"
import { DateTime, Effect, Layer, Option, Schema } from "effect"
import * as Runtime from "../src/internal/runtime.ts"
import { ActionResult, Seam } from "../src/index.ts"

afterEach(() => {
  vi.unstubAllEnvs()
  return Runtime.resetAll()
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

  it("is walked at most 8 levels deep and 2000 values, so a huge result stays cheap", async () => {
    const fails = (value: unknown) => returning(value)().then(() => "passed", String)
    const nest = (depth: number): unknown => depth === 0 ? Option.none() : { a: nest(depth - 1) }
    expect(await fails(nest(8))).toContain("seam: the action returned")
    expect(await fails(nest(9))).toBe("passed")
    const wide = (n: number) => [...Array.from({ length: n }, () => ({})), Option.none()]
    expect(await fails(wide(1998))).toContain("seam: the action returned")
    expect(await fails(wide(1999))).toBe("passed")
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

// Audit 2026-12-21: `action.bind(null, id)` puts `id` before the form, where
// useActionState puts the last state. seam reads the form and drops the rest.
describe("in dev, an argument bound before the form", () => {
  const echo = () =>
    Seam.make(Layer.empty).action({ input: Schema.Struct({ name: Schema.String }) }, (input) => Effect.succeed(input.name))
  const form = () => {
    const data = new FormData()
    data.set("name", "ada")
    return data
  }

  it("warns that it was dropped, and still reads the form", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    try {
      const act = echo() as unknown as (...args: ReadonlyArray<unknown>) => Promise<unknown>
      expect(await act("job-1", form())).toEqual(ActionResult.success("ada"))
      expect(warn).toHaveBeenCalledTimes(1)
      expect(String(warn.mock.calls[0]![0])).toMatch(/dropped it.*\.bind are not supported.*hidden field/)
    } finally {
      warn.mockRestore()
    }
  })

  it("reads the form, not the bound value, when useActionState passes a state too (audit 2026-12-24)", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    try {
      const act = echo() as unknown as (...args: ReadonlyArray<unknown>) => Promise<unknown>
      expect(await act("job-1", ActionResult.initial, form())).toEqual(ActionResult.success("ada"))
      // A bound value that fits the schema must not win over the form.
      expect(await act({ name: "bound" }, ActionResult.initial, form())).toEqual(ActionResult.success("ada"))
      expect(await act(null, ActionResult.initial, form())).toEqual(ActionResult.success("ada"))
      expect(warn).toHaveBeenCalledTimes(3)
    } finally {
      warn.mockRestore()
    }
  })

  it("warns when a data call passes more than one argument, since only the first is read", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    try {
      const act = echo() as unknown as (...args: ReadonlyArray<unknown>) => Promise<unknown>
      expect(await act({ name: "ada" }, "extra")).toEqual(ActionResult.success("ada"))
      expect(String(warn.mock.calls[0]?.[0])).toMatch(/reads only the first/)
    } finally {
      warn.mockRestore()
    }
  })

  it("stays quiet for every state useActionState passes, and in production", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    try {
      const act = echo() as unknown as (...args: ReadonlyArray<unknown>) => Promise<unknown>
      for (const state of [ActionResult.initial, ActionResult.success("x"), ActionResult.failure({ _tag: "Busy" }), null, undefined]) {
        await act(state, form())
      }
      vi.stubEnv("NODE_ENV", "production")
      await act("job-1", form())
      expect(warn).not.toHaveBeenCalled()
    } finally {
      warn.mockRestore()
    }
  })
})

describe("in dev, a declared error with a field that can hold anything (review B3)", () => {
  class DatabaseError extends Schema.TaggedError<DatabaseError>()("DatabaseError", { cause: Schema.Defect() }) {}
  class Opaque extends Schema.TaggedError<Opaque>()("Opaque", {
    detail: Schema.optional(Schema.Struct({ raw: Schema.Unknown })),
  }) {}
  class Safe extends Schema.TaggedError<Safe>()("Safe", { message: Schema.String, retryAfterMs: Schema.Number }) {}

  const warnings = () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    return { calls: () => warn.mock.calls.map((args) => String(args[0])), restore: () => warn.mockRestore() }
  }

  it("warns once, when the action is defined, naming the error and the field", () => {
    const seen = warnings()
    const App = Seam.make(Layer.empty)
    App.action({ errors: [DatabaseError, Opaque, Safe] }, Effect.succeed(1))
    const calls = seen.calls()
    seen.restore()
    expect(calls).toHaveLength(2)
    expect(calls[0]).toContain("seam: the declared error DatabaseError has a field `cause`")
    expect(calls[0]).toContain("reaches the browser")
    expect(calls[1]).toContain("Opaque has a field `detail`")
  })

  it("stays quiet for plain fields, and in production", () => {
    const seen = warnings()
    Seam.make(Layer.empty).action({ errors: [Safe] }, Effect.succeed(1))
    vi.stubEnv("NODE_ENV", "production")
    Seam.make(Layer.empty, { key: "prod" }).action({ errors: [DatabaseError] }, Effect.succeed(1))
    const calls = seen.calls()
    seen.restore()
    expect(calls).toEqual([])
  })
})
