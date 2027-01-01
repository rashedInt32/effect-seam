// SPEC D42 and D43: in `next dev`, a failure shows the user's file, line and
// steps, and what a typed error holds. Everywhere else an error stays as it is.
import { inspect } from "node:util"
import { afterEach, describe, expect, it, vi } from "@effect/vitest"
import { Cause, Effect, Exit, Layer, Logger, Redacted, Schema } from "effect"
import { readable } from "../src/internal/devErrors.ts"
import { toThrowable } from "../src/internal/exit.ts"
import * as Runtime from "../src/internal/runtime.ts"
import { Seam } from "../src/index.ts"
import { SeamTest } from "../src/testing.ts"
import { inRequest } from "./helpers.ts"
import { HttpRouter, HttpServerResponse } from "effect/http"

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  return Runtime.resetAll()
})

class NotFound extends Schema.TaggedError<NotFound>()("NotFound", { id: Schema.String }) {}
class Refused extends Schema.TaggedError<Refused>()("Refused", { message: Schema.String, retryAfter: Schema.Int }) {}
class Empty extends Schema.TaggedError<Empty>()("Empty", {}) {}
class Secret extends Schema.TaggedError<Secret>()("Secret", { key: Schema.Redacted(Schema.String) }) {}

const find = Effect.fn("Shop.find")(function*(id: string) {
  return yield* new NotFound({ id })
})
const checkout = Effect.fn("checkout")(function*() {
  return yield* find("p1")
})
const causeOf = async (effect: Effect.Effect<unknown, unknown>) => {
  const exit = await Effect.runPromiseExit(effect)
  if (Exit.isSuccess(exit)) throw new Error("expected a failure")
  return exit.cause
}
/** The stack a logger prints for a cause. */
const shown = async (effect: Effect.Effect<unknown, unknown>) => Cause.pretty(readable(await causeOf(effect)))
/** `at name` and the line of this file each frame points at. */
const frames = (text: string) => [...text.matchAll(/^ +at (?:(.+?) \()?.*dev-errors\.test\.ts:(\d+):\d+\)?$/gm)].map(([, name, line]) => ({ name, code: source[Number(line) - 1]?.trim() }))
const source = (await import("node:fs")).readFileSync(new URL(import.meta.url), "utf8").split("\n")

describe("what a logger prints", () => {
  it("names each step and the line inside it, like a JavaScript stack", async () => {
    const text = await shown(checkout())
    expect(text.split("\n")[0]).toBe("NotFound: { id: 'p1' }")
    expect(frames(text).slice(0, 2)).toEqual([
      { name: "Shop.find", code: "return yield* new NotFound({ id })" },
      { name: "checkout", code: 'return yield* find("p1")' },
    ])
    expect(text).not.toContain("(definition)")
  })

  it("points a schema error at the function it happened in", async () => {
    const load = Effect.fn("load")(function*() {
      return yield* Schema.decodeUnknownEffect(Schema.Struct({ id: Schema.Int }))({ id: "x" })
    })
    const text = await shown(load())
    expect(text.startsWith('SchemaError: Expected number\n  at ["id"]')).toBe(true)
    expect(frames(text)[0]).toEqual({ name: "load", code: 'const load = Effect.fn("load")(function*() {' })
    expect(text).not.toContain("ast")
  })

  it("keeps an error's own message, its other fields, its cause and an AggregateError's errors", async () => {
    const refused = await shown(Effect.fail(new Refused({ message: "Card refused", retryAfter: 9 })))
    expect(refused).toMatch(/^Refused: Card refused\n/)
    expect(refused).toContain("retryAfter: 9")
    expect(await shown(Effect.die(new Error("outer", { cause: new Error("inner") })))).toMatch(/outer[^]*\[cause\]: Error: inner/)
    expect(await shown(Effect.die(new AggregateError([new Error("one"), new Error("two")], "both")))).toMatch(/both[^]*one[^]*two/)
  })

  it("shows every failure of a cause, and never the text of a Redacted", async () => {
    const two = await shown(Effect.fail(new Empty()).pipe(Effect.ensuring(Effect.die(new Error("cleanup")))))
    expect(two).toMatch(/Empty[^]*cleanup/)
    const secret = await shown(Effect.fail(new Secret({ key: Redacted.make("hunter2") })))
    expect(secret).toContain("Secret")
    expect(secret).not.toContain("hunter2")
  })

  it("keeps a real function's name, and finds the place in a frame that eval or an edit renamed", async () => {
    const readRow = async (): Promise<never> => {
      await Promise.resolve()
      throw new Error("no row")
    }
    const one = Effect.fn("Users.one")(function*() {
      return yield* Effect.promise(() => readRow())
    })
    const text = await shown(one())
    expect(frames(text).slice(0, 2).map(({ name }) => name)).toEqual(["readRow", "Users.one"])
    for (const name of ["eval", "Module.eval", "Repo.<anonymous>", "Module.<anonymous>", "async <unknown>", "module evaluation"]) {
      const error = new Error("edited")
      error.stack = `Error: edited\n    at ${name} (file:///app/.next/server/x.js:24:19)`
      const step = Effect.fn("checkout")(function*() {
        return yield* Effect.die(error)
      })
      expect((await shown(step())).split("\n")[1], name).toBe("    at checkout (file:///app/.next/server/x.js:24:19)")
    }
    const bare = new Error("bare")
    bare.stack = "Error: bare\n    at file:///app/.next/server/x.js:24:19"
    expect((await shown(Effect.fn("checkout")(function*() { return yield* Effect.die(bare) })())).split("\n")[1]).toBe("    at checkout (file:///app/.next/server/x.js:24:19)")
  })

  it("prints a value that is not an Error whole, tag included", async () => {
    expect(await shown(Effect.fail({ _tag: "OutOfStock", sku: "p1" }))).toMatch(/^OutOfStock: \{ sku: 'p1' \}/)
    const text = await shown(Effect.fail({ statusCode: 400, message: ["email must be an email"] }))
    expect(text).toContain("statusCode: 400")
    expect(text).toContain("email must be an email")
    expect(await shown(Effect.fail("just text"))).toMatch(/^Error: just text/)
  })

  it("prints every error inside another, which Effect's logger would cut at a generator's frame", async () => {
    const text = await shown(Effect.gen(function*() {
      const errors = [new Error("first inside"), new Error("second inside")]
      return yield* Effect.die(new AggregateError(errors, "both"))
    }))
    expect(text).toMatch(/both[^]*first inside[^]*second inside/)
    class Held extends Schema.TaggedError<Held>()("Held", { last: Schema.Defect() }) {}
    const held = await shown(Effect.gen(function*() {
      return yield* new Held({ last: new Error("the last one", { cause: new Error("its cause") }) })
    }))
    expect(held).toMatch(/the last one[^]*its cause/)
  })

  it("never loses a failure it can't read", async () => {
    const broken = new Proxy({}, { ownKeys: () => { throw new Error("no keys") } })
    expect(await shown(Effect.fail(broken))).toMatch(/^Error: /)
    const thrower = { get message(): string { throw new Error("no message") } }
    expect(await shown(Effect.fn("reading")(function*() {
      return yield* Effect.fail(thrower)
    })())).toMatch(/^Error: a failure that breaks when it is read\n +at reading \(/)
    const interrupted = await causeOf(Effect.interrupt)
    expect(Cause.pretty(readable(interrupted))).toContain("interrupted")
  })
})

describe("every kind of failure, both ways it reaches the terminal", () => {
  class Tagged extends Schema.TaggedError<Tagged>()("Tagged", { id: Schema.String, inner: Schema.Unknown }) {}
  class Spoken extends Schema.TaggedError<Spoken>()("Spoken", { message: Schema.String, code: Schema.Int }) {}
  class Getter extends Schema.TaggedError<Getter>()("Getter", { cause: Schema.Defect() }) {
    override get message() {
      return `wrapped: ${this.cause}`
    }
  }
  const unread = { _tag: "Odd", get message(): string { throw new Error("unread") } }
  const looped = new Error("looped") as Error & { self?: unknown }
  looped.self = looped
  const chain = new Error("outer", { cause: new Error("middle", { cause: new Error("innermost") }) })
  /** What must show, the first line first. */
  const values: Record<string, readonly [value: () => unknown, first: string, ...also: ReadonlyArray<string>]> = {
    "an Error": [() => new TypeError("plain words"), "TypeError: plain words"],
    "an Error with fields": [() => Object.assign(new Error("with fields"), { code: "E1", detail: { at: 3 } }), "Error: with fields", "E1", "at: 3"],
    "an Error of many lines": [() => new Error("line one\nline two"), "Error: line one", "line two"],
    "an Error with no words": [() => new Error(""), "Error: "],
    "a chain of causes": [() => chain, "Error: outer", "middle", "innermost"],
    "several in one": [() => new AggregateError([new Error("first"), new Error("second")], "both"), "AggregateError: both", "first", "second"],
    "a tagged error": [() => new Tagged({ id: "t1", inner: { deep: "value" } }), "Tagged: { id: 't1', inner: { deep: 'value' } }"],
    "a tagged error with an Error in it": [() => new Tagged({ id: "t1", inner: new Error("held inside") }), "Tagged: ", "t1", "held inside"],
    "a tagged error with a message": [() => new Spoken({ message: "said it", code: 42 }), "Spoken: said it", "42"],
    "an error with a message getter": [() => new Getter({ cause: new Error("root") }), "Getter: wrapped: Error: root", "root"],
    "a tagged value": [() => ({ _tag: "OutOfStock", sku: "p1" }), "OutOfStock: { sku: 'p1' }"],
    "a tagged value with a message and a name": [() => ({ _tag: "NoProduct", message: "no such product", name: "Blue shirt", sku: 1 }), "NoProduct: no such product", "Blue shirt", "sku: 1"],
    "a plain object": [() => ({ message: "boom", statusCode: 400 }), "Error: boom", "400"],
    "an object with a list for a message": [() => ({ statusCode: 400, message: ["one", "two"] }), "Error: { statusCode: 400, message: [ 'one', 'two' ] }"],
    "a text": [() => "just text", "Error: just text"],
    "nothing": [() => undefined, "Error: Unknown error: undefined"],
    "one that holds itself": [() => looped, "Error: looped"],
    "one that can't be read": [() => unread, "Error: "],
  }
  const steps: Record<string, (value: unknown) => Effect.Effect<never, unknown>> = {
    "failed at once": (value) => Effect.fail(value),
    "died at once": (value) => Effect.die(value),
    "failed inside a named step": (value) => Effect.fn("step")(function*() {
      return yield* Effect.fail(value)
    })(),
  }
  const pairs = Object.keys(values).flatMap((value) => Object.keys(steps).map((step) => [value, step] as const))

  it.each(pairs)("%s, %s", async (name, step) => {
    const [make, first, ...also] = values[name]!
    const value = make()
    const cause = await causeOf(steps[step]!(value))
    vi.stubEnv("NODE_ENV", "development")
    const logged = Cause.pretty(readable(cause))
    const thrown = toThrowable(cause) as Error
    const printed = inspect(thrown)
    for (const [way, text] of [["logged", logged], ["printed", printed]] as const) {
      expect(text.startsWith(first), `${way}: ${text.slice(0, 200)}`).toBe(true)
      for (const words of also) expect(text, way).toContain(words)
      expect(text, way).not.toMatch(/Generator\.next|~effect\//)
      if (step.endsWith("named step")) expect(text, way).toMatch(/at step \(/)
    }
    if (value instanceof Error) expect(thrown).toBe(value)
    else expect(thrown).toBeInstanceOf(Error)
  })

  it.each(["production", "test"])("under NODE_ENV=%s none of them changes", async (mode) => {
    vi.stubEnv("NODE_ENV", mode)
    for (const [name, [make]] of Object.entries(values)) {
      const value = make()
      if (!(value instanceof Error)) continue
      const before = [inspect(value), value.message]
      const thrown = toThrowable(Cause.fail(value)) as Error
      expect([inspect(thrown), thrown.message], name).toEqual(before)
    }
  })

  it("the two logs of seam's own that show a cause use it as well", async () => {
    vi.stubEnv("NODE_ENV", "development")
    const told: Array<string> = []
    vi.spyOn(console, "error").mockImplementation((...parts) => void told.push(parts.map(String).join(" ")))
    vi.spyOn(console, "log").mockImplementation((...parts) => void told.push(parts.map(String).join(" ")))
    const Down = Seam.make(Layer.effectDiscard(Effect.die("no layer")), { key: "down", errorResponse: () => { throw new NotFound({ id: "mapper" }) } })
    await Down.route(Effect.sync(() => new Response()))(new Request("http://x/a"), { params: Promise.resolve({}) })
    const App = Seam.make(Layer.empty, { key: "words", messages: () => { throw new NotFound({ id: "words" }) } })
    await SeamTest.action(App.action({ input: Schema.Struct({ a: Schema.String }) }, () => Effect.void), {} as never)
    for (const id of ["mapper", "words"]) expect(told.join("\n")).toMatch(new RegExp(`NotFound: \\{ id: '${id}' \\}\\n +at .*dev-errors\\.test\\.ts`))
  })
})

describe("under next dev", () => {
  const logs = () => {
    const lines: Array<string> = []
    const layer = Logger.layer([Logger.make(({ message, cause }) => void lines.push(`${message} ${Cause.pretty(cause)}`))])
    return { lines, App: Seam.make(layer) }
  }
  const GET = (App: ReturnType<typeof logs>["App"]) => inRequest({}, () => App.route(checkout())(new Request("http://x/api/buy"), { params: Promise.resolve({}) }))

  it("a route's log line shows them, through whichever logger the app has", async () => {
    vi.stubEnv("NODE_ENV", "development")
    const { lines, App } = logs()
    await GET(App)
    expect(lines[0]).toContain("seam: route failed: GET /api/buy NotFound: { id: 'p1' }")
    expect(frames(lines[0]!)[0]?.name).toBe("Shop.find")
  })

  it("the reporter still gets the error itself", async () => {
    vi.stubEnv("NODE_ENV", "development")
    vi.spyOn(console, "log").mockImplementation(() => {})
    vi.spyOn(console, "error").mockImplementation(() => {})
    const seen: Array<unknown> = []
    const App = Seam.make(Layer.succeed(Seam.ErrorReporter, { report: ({ cause }) => Effect.sync(() => seen.push(Cause.squash(cause))) }))
    await GET(App as never)
    expect(seen[0]).toBeInstanceOf(NotFound)
    expect((seen[0] as NotFound).message).toBe("")
  })

  it("what a page throws is the same object, says what it holds and prints the same way", async () => {
    vi.stubEnv("NODE_ENV", "development")
    const cause = await causeOf(checkout())
    const original = Cause.squash(cause)
    const thrown = toThrowable(cause) as Error & { digest?: string }
    expect(thrown).toBe(original)
    expect(thrown.message).toBe("{ id: 'p1' }")
    thrown.digest = "123"
    const text = inspect(thrown)
    expect(text.split("\n")[0]).toBe("NotFound: { id: 'p1' }")
    expect(frames(text)[0]?.name).toBe("Shop.find")
    expect(text).toContain("digest: 123")
    expect(Object.keys(thrown)).not.toContain("message")
  })

  it("a circular error prints and ends", async () => {
    vi.stubEnv("NODE_ENV", "development")
    class JobFailed extends Schema.TaggedError<JobFailed>()("JobFailed", { job: Schema.Unknown }) {}
    const job: Record<string, unknown> = { id: "j1" }
    const error = new JobFailed({ job })
    job.lastError = error
    job.again = { deeper: { error } }
    const thrown = Object.assign(toThrowable(await causeOf(Effect.fail(error))) as Error, { digest: "42" })
    const started = performance.now()
    const text = inspect(thrown, { depth: 5 })
    expect(performance.now() - started).toBeLessThan(500)
    expect(text).toMatch(/^JobFailed: \{ job: /)
    expect(text.match(/id: 'j1'/g)).toHaveLength(1)
    expect(text.match(/digest/g)).toHaveLength(1)
    // Held by something else, it is printed in full once and marked inside itself.
    const held = inspect({ error: thrown, list: [thrown] }, { depth: 6 })
    expect(held.length).toBeLessThan(5_000)
    const looped = Object.assign(new Error("said"), { self: undefined as unknown })
    looped.self = { deeper: looped }
    expect(inspect(toThrowable(Cause.die(looped)))).toContain("[Circular Error]")
  })

  it("prints the error that was thrown first, and the others after it", async () => {
    vi.stubEnv("NODE_ENV", "development")
    const [died, failed] = [new Error("died beside it"), new NotFound({ id: "thrown" })]
    const thrown = toThrowable(Cause.combine(Cause.die(died), Cause.fail(failed)))
    expect(thrown).toBe(failed)
    expect(inspect(thrown)).toMatch(/^NotFound: \{ id: 'thrown' \}[^]*died beside it/)
  })

  it("App.ready() and App.api show a failed layer with its place and fields", async () => {
    vi.stubEnv("NODE_ENV", "development")
    const connect = Effect.fn("Pool.connect")(function*() {
      return yield* new NotFound({ id: "pool.internal" })
    })
    const down = Layer.effectDiscard(connect())
    const booted = await Seam.make(down, { key: "boot" }).ready().catch((error: unknown) => error)
    expect(inspect(booted)).toMatch(/^NotFound: \{ id: 'pool\.internal' \}/)
    expect(frames(inspect(booted))[0]).toEqual({ name: "Pool.connect", code: 'return yield* new NotFound({ id: "pool.internal" })' })
    const { GET } = Seam.make(Layer.empty, { key: "routes" }).api(Layer.mergeAll(HttpRouter.add("GET", "/*", Effect.succeed(HttpServerResponse.text("ok"))), down))
    const built = await inRequest({}, () => GET(new Request("http://x/api/a"), { params: Promise.resolve({}) })).catch((error: unknown) => error)
    expect(built).toBeInstanceOf(NotFound)
    expect(inspect(built)).toMatch(/^NotFound: \{ id: 'pool\.internal' \}\n +at .*dev-errors\.test\.ts/)
  })

  it("leaves a frozen error alone", async () => {
    vi.stubEnv("NODE_ENV", "development")
    const frozen = Object.freeze(new NotFound({ id: "p1" }))
    expect(toThrowable(Cause.fail(frozen))).toBe(frozen)
  })
})

it.each(["production", "test"])("under NODE_ENV=%s nothing changes", async (mode) => {
  vi.stubEnv("NODE_ENV", mode)
  const cause = await causeOf(checkout())
  const before = inspect(Cause.squash(cause))
  const thrown = toThrowable(cause) as Error
  expect(thrown.message).toBe("")
  expect(inspect(thrown)).toBe(before)
  expect(Object.getOwnPropertySymbols(thrown)).not.toContain(Symbol.for("nodejs.util.inspect.custom"))
})
