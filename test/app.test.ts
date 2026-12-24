import { afterEach, describe, expect, it, vi } from "@effect/vitest"
import { Context, Effect, Layer, Schema } from "effect"
import * as Runtime from "../src/internal/runtime.ts"
import { ActionResult, Nav, Seam } from "../src/index.ts"
import { digestOf, inRequest, thrown } from "./helpers.ts"

class Greeter extends Context.Service<Greeter, { readonly greet: (name: string) => string }>()("test/Greeter") {}
const GreeterLive = Layer.succeed(Greeter, Greeter.of({ greet: (name) => `hello ${name}` }))

class QueueFull extends Schema.TaggedError<QueueFull>()("QueueFull", { retryAfterMs: Schema.Number }) {}
// A second copy of the same error class, like Next.js's second module copy.
class QueueFullCopy extends Schema.TaggedError<QueueFullCopy>()("QueueFull", { retryAfterMs: Schema.Number }) {}
class Secret extends Schema.TaggedError<Secret>()("Secret", { detail: Schema.String }) {}

const NewJob = Schema.Struct({ type: Schema.Literals(["email", "sms"]), count: Schema.Int })

const pageProps = (params: object = {}, searchParams: object = {}) => ({
  params: Promise.resolve(params),
  searchParams: Promise.resolve(searchParams),
})

afterEach(() => Runtime.resetAll())

describe("App.page", () => {
  it("runs a function handler with app services", async () => {
    const App = Seam.make(GreeterLive)
    const Page = App.page(Effect.fn(function*() {
      const greeter = yield* Greeter
      return greeter.greet("page")
    }))
    expect(await Page(pageProps())).toBe("hello page")
  })

  it("accepts a bare Effect", async () => {
    const App = Seam.make(GreeterLive)
    const Page = App.page(Effect.succeed("static"))
    expect(await Page(pageProps())).toBe("static")
  })

  it("decodes params from strings with the schema's own types", async () => {
    const App = Seam.make(GreeterLive)
    const Page = App.page(
      { params: Schema.Struct({ id: Schema.Int }) },
      ({ params }) => Effect.succeed(`id+1=${params.id + 1}`),
    )
    expect(await Page(pageProps({ id: "41" }))).toBe("id+1=42")
  })

  it("a param that fails its schema renders not-found", async () => {
    const App = Seam.make(GreeterLive)
    const Page = App.page({ params: Schema.Struct({ id: Schema.Int }) }, () => Effect.succeed("never"))
    const error = await thrown(() => Page(pageProps({ id: "abc" })))
    expect(digestOf(error)).toBe("NEXT_HTTP_ERROR_FALLBACK;404")
  })

  it("decodes search params only when declared", async () => {
    const App = Seam.make(GreeterLive)
    const Page = App.page(
      { searchParams: Schema.Struct({ page: Schema.optional(Schema.Int) }) },
      ({ searchParams }) => Effect.succeed(`page=${searchParams.page ?? 1}`),
    )
    expect(await Page(pageProps({}, { page: "3" }))).toBe("page=3")
    expect(await Page(pageProps({}, {}))).toBe("page=1")
  })

  it("an unhandled typed failure is thrown as the original error", async () => {
    const App = Seam.make(GreeterLive)
    const secret = new Secret({ detail: "x" })
    const Page = App.page(Effect.fail(secret))
    expect(await thrown(() => Page(pageProps()))).toBe(secret)
  })

  it("reads request headers lazily", async () => {
    const App = Seam.make(GreeterLive)
    const Page = App.page(Effect.fn(function*() {
      return (yield* Seam.header("x-user")) ?? "anon"
    }))
    expect(await inRequest({ headers: { "x-user": "ada" } }, () => Page(pageProps()))).toBe("ada")
  })
})

describe("App.layout", () => {
  it("passes children and decoded params", async () => {
    const App = Seam.make(GreeterLive)
    const Layout = App.layout(
      { params: Schema.Struct({ team: Schema.String }) },
      ({ children, params }) => Effect.succeed(`${params.team}:${String(children)}`),
    )
    expect(await Layout({ params: Promise.resolve({ team: "core" }), children: "kids" })).toBe("core:kids")
  })
})

// Audit 2026-12-24: Next.js gives a page and a layout its params percent-encoded,
// and gives generateMetadata and routes the same params decoded.
describe("percent-encoded params", () => {
  const params = Schema.Struct({ slug: Schema.String, rest: Schema.optional(Schema.Array(Schema.String)) })
  const show = (props: { readonly params: typeof params.Type }) => Effect.succeed(JSON.stringify(props.params))

  it.each([
    [{ slug: "a%20b%C5%81" }, { slug: "a bŁ" }],
    [{ slug: "x", rest: ["a%2Fb", "c%20d"] }, { slug: "x", rest: ["a/b", "c d"] }],
    [{ slug: "100%25" }, { slug: "100%" }],
    // Decoded once only, and a malformed escape stays as it came.
    [{ slug: "%2525" }, { slug: "%25" }],
    [{ slug: "%E0%A4%A" }, { slug: "%E0%A4%A" }],
  ])("a page and a layout decode %j", async (raw, decoded) => {
    const App = Seam.make(Layer.empty)
    const Page = App.page({ params }, show)
    const Layout = App.layout({ params }, show)
    expect(JSON.parse(String(await Page({ params: Promise.resolve(raw), searchParams: Promise.resolve({}) })))).toEqual(decoded)
    expect(JSON.parse(String(await Layout({ params: Promise.resolve(raw), children: null })))).toEqual(decoded)
  })

  it("App.fn and App.route leave them alone, since Next.js already decoded them", async () => {
    const App = Seam.make(Layer.empty)
    const raw = { params: Promise.resolve({ slug: "%25" }) }
    expect(JSON.parse(await App.fn({ params }, show)(raw))).toEqual({ slug: "%25" })
    const GET = App.route({ params }, (_request, { params }) => Effect.succeed(Response.json(params)))
    expect(await (await GET(new Request("http://x/"), raw)).json()).toEqual({ slug: "%25" })
  })
})

describe("App.action", () => {
  const make = () => {
    const App = Seam.make(GreeterLive)
    return App.action(
      { input: NewJob, errors: [QueueFull] },
      Effect.fn(function*(input) {
        if (input.count > 10) return yield* new QueueFullCopy({ retryAfterMs: 500 })
        if (input.count === 7) return yield* Effect.die(new Secret({ detail: "internal" }))
        if (input.count === 9) return yield* Nav.redirect("/jobs")
        const greeter = yield* Greeter
        return greeter.greet(`${input.type} x${input.count}`)
      }),
    )
  }

  it("takes plain input", async () => {
    const createJob = make()
    expect(await createJob({ type: "email", count: 2 })).toEqual({ _tag: "Success", value: "hello email x2" })
  })

  it("takes a FormData and decodes strings to the schema's types", async () => {
    const createJob = make()
    const form = new FormData()
    form.append("type", "sms")
    form.append("count", "3")
    expect(await createJob(form)).toEqual({ _tag: "Success", value: "hello sms x3" })
  })

  it("takes the useActionState shape (previous state, FormData)", async () => {
    const createJob = make()
    const form = new FormData()
    form.append("type", "email")
    form.append("count", "1")
    expect(await createJob(ActionResult.initial, form)).toEqual({ _tag: "Success", value: "hello email x1" })
  })

  it("returns InvalidInput with field paths", async () => {
    const createJob = make()
    const form = new FormData()
    form.append("type", "fax")
    form.append("count", "two")
    const state = await createJob(ActionResult.initial, form)
    expect(state._tag).toBe("Failure")
    const errors = ActionResult.fieldErrors(state)
    expect(Object.keys(errors).sort()).toEqual(["count", "type"])
  })

  it("returns a declared error as a plain encoded object, even from another class copy", async () => {
    const createJob = make()
    const result = await createJob({ type: "email", count: 11 })
    expect(result).toEqual({ _tag: "Failure", error: { _tag: "QueueFull", retryAfterMs: 500 } })
    expect(Object.getPrototypeOf((result as ActionResult.Failure<object>).error)).toBe(Object.prototype)
  })

  it("rethrows an undeclared error so Next.js hides it", async () => {
    const createJob = make()
    const error = await thrown(() => createJob({ type: "email", count: 7 }))
    expect((error as { _tag?: string })._tag).toBe("Secret")
  })

  it("navigates through Next.js", async () => {
    const createJob = make()
    const error = await thrown(() => createJob({ type: "email", count: 9 }))
    expect(digestOf(error)).toMatch(/^NEXT_REDIRECT;(push|replace);\/jobs;307;/)
  })

  it("encodes the value with an output schema", async () => {
    const App = Seam.make(GreeterLive)
    const total = App.action({ output: Schema.NumberFromString }, Effect.succeed(42))
    expect(await total()).toEqual({ _tag: "Success", value: "42" })
  })

  it("sets cookies on the request it runs in", async () => {
    const App = Seam.make(GreeterLive)
    const remember = App.action(
      { input: Schema.Struct({ theme: Schema.String }) },
      (input) => Seam.setCookie("theme", input.theme),
    )
    const jar = await inRequest({}, async () => {
      await remember({ theme: "dark" })
      return App.run(Seam.cookie("theme"))
    })
    expect(jar).toBe("dark")
  })
})

describe("App.route", () => {
  // Next always passes a context; routes without segments get empty params.
  const noParams = { params: Promise.resolve({}) }

  it("returns the handler's Response", async () => {
    const App = Seam.make(GreeterLive)
    const GET = App.route((request) =>
      Effect.gen(function*() {
        const greeter = yield* Greeter
        return Response.json({ msg: greeter.greet(new URL(request.url).pathname) })
      })
    )
    const response = await GET(new Request("http://x/route"), noParams)
    expect(await response.json()).toEqual({ msg: "hello /route" })
  })

  it("navigation becomes a plain response", async () => {
    const App = Seam.make(GreeterLive)
    const GET = App.route(Nav.redirect("/elsewhere"))
    const response = await GET(new Request("http://x/"), noParams)
    expect(response.status).toBe(307)
    expect(response.headers.get("Location")).toBe("/elsewhere")
  })

  it("a bad param answers 404", async () => {
    const App = Seam.make(GreeterLive)
    const GET = App.route({ params: Schema.Struct({ id: Schema.Int }) }, () => Effect.succeed(new Response("ok")))
    const response = await GET(new Request("http://x/"), { params: Promise.resolve({ id: "nope" }) })
    expect(response.status).toBe(404)
  })

  it("an unhandled failure answers 500 without internal detail", async () => {
    const App = Seam.make(GreeterLive)
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined)
    const GET = App.route(Effect.fail(new Secret({ detail: "db password" })))
    const response = await GET(new Request("http://x/"), noParams)
    expect(response.status).toBe(500)
    expect(await response.text()).not.toContain("db password")
    expect(spy).toHaveBeenCalled()
    spy.mockRestore()
  })

  it("an aborted request interrupts the Effect", async () => {
    const App = Seam.make(GreeterLive)
    let finished = false
    const GET = App.route(Effect.sleep(5_000).pipe(
      Effect.tap(() => Effect.sync(() => (finished = true))),
      Effect.as(new Response("late")),
    ))
    const controller = new AbortController()
    const pending = GET(new Request("http://x/", { signal: controller.signal }), noParams)
    setTimeout(() => controller.abort(), 20)
    const response = await pending
    expect(response.status).toBe(499)
    expect(finished).toBe(false)
  })
})

describe("App.fn and App.run", () => {
  it("fn wraps any async export", async () => {
    const App = Seam.make(GreeterLive)
    const generateMetadata = App.fn((props: { readonly title: string }) =>
      Effect.map(Effect.service(Greeter), (g) => ({ title: g.greet(props.title) }))
    )
    expect(await generateMetadata({ title: "x" })).toEqual({ title: "hello x" })
  })

  it("run throws navigation like a page", async () => {
    const App = Seam.make(GreeterLive)
    const error = await thrown(() => App.run(Nav.notFound))
    expect(digestOf(error)).toBe("NEXT_HTTP_ERROR_FALLBACK;404")
  })
})

describe("ActionResult helpers", () => {
  it("match folds every state", () => {
    const cases = { onIdle: () => "idle", onSuccess: (n: number) => `ok ${n}`, onFailure: (e: string) => `err ${e}` }
    expect(ActionResult.match(ActionResult.initial, cases)).toBe("idle")
    expect(ActionResult.match({ _tag: "Success", value: 1 }, cases)).toBe("ok 1")
    expect(ActionResult.match({ _tag: "Failure", error: "x" }, cases)).toBe("err x")
    expect(ActionResult.match(null, cases)).toBe("idle")
  })

  it("fieldErrors keeps fields named like Object.prototype keys (review B8)", () => {
    const issues = ["constructor", "toString", "__proto__"].map((name) => ({ path: [name], message: `bad ${name}` }))
    const errors = ActionResult.fieldErrors({ _tag: "Failure", error: { _tag: "InvalidInput", issues } })
    expect(errors["constructor"]).toEqual(["bad constructor"])
    expect(errors["toString"]).toEqual(["bad toString"])
    expect(Object.getOwnPropertyDescriptor(errors, "__proto__")?.value).toEqual(["bad __proto__"])
    expect(ActionResult.fieldErrors({ _tag: "Failure", error: { _tag: "InvalidInput", issues: [] } })["constructor"])
      .toBe(undefined)
  })

  it("fieldErrors groups messages by form field name and ignores other failures", () => {
    const state: ActionResult.ActionState<never, ActionResult.InvalidInput> = {
      _tag: "Failure",
      error: {
        _tag: "InvalidInput",
        issues: [
          { path: ["address", "zip"], message: "a" },
          { path: ["address", "zip"], message: "b" },
          { path: [], message: "form" },
        ],
      },
    }
    expect(ActionResult.fieldErrors(state)).toEqual({ "address[zip]": ["a", "b"], "": ["form"] })
    expect(ActionResult.fieldErrors({ _tag: "Failure", error: { _tag: "QueueFull" } })).toEqual({})
  })
})
