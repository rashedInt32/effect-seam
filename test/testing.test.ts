// Audit B3: effect-seam/testing calls pages, layouts, actions and routes in a
// unit test, with a fake request and no Next.js server.
import { afterEach, describe, expect, it } from "@effect/vitest"
import { vi } from "vitest"
import { Context, Effect, Layer, Schema } from "effect"
import * as Runtime from "../src/internal/runtime.ts"
import { ActionResult, Nav, Seam } from "../src/index.ts"
import { SeamTest } from "../src/testing.ts"

// The real next/headers, as a user's test would load it. It throws outside a request.
vi.unmock("next/headers")

afterEach(() => Runtime.resetAll())

class Greeter extends Context.Service<Greeter, { readonly greet: (name: string) => string }>()("test/Greeter") {}
const GreeterLive = Layer.succeed(Greeter, Greeter.of({ greet: (name) => `hello ${name}` }))
class QueueFull extends Schema.TaggedError<QueueFull>()("QueueFull", { retryAfterMs: Schema.Number }) {}

describe("SeamTest.page", () => {
  it("renders with decoded params, search params and request data", async () => {
    const App = Seam.make(GreeterLive)
    const Page = App.page(
      { params: Schema.Struct({ id: Schema.Int }), searchParams: Schema.Struct({ tab: Schema.String }) },
      ({ params, searchParams }) =>
        Effect.gen(function*() {
          const greeter = yield* Greeter
          const user = yield* Seam.cookie("user")
          const agent = yield* Seam.header("user-agent")
          return `${greeter.greet(user ?? "?")} ${params.id + 1} ${searchParams.tab} ${agent}`
        }),
    )
    const outcome = await SeamTest.page(Page, {
      params: { id: "1" },
      searchParams: { tab: "log" },
      cookies: { user: "ada" },
      headers: { "user-agent": "vitest" },
    })
    expect(outcome).toEqual({ _tag: "Rendered", node: "hello ada 2 log vitest" })
  })

  it("returns navigation as a value", async () => {
    const App = Seam.make(GreeterLive)
    const Page = App.page(() => Nav.redirect("/login"))
    const outcome = await SeamTest.page(Page)
    expect(outcome).toMatchObject({ _tag: "Navigated", navigation: { kind: "redirect", url: "/login" } })
  })

  it("returns a params mismatch as notFound", async () => {
    const App = Seam.make(GreeterLive)
    const Page = App.page({ params: Schema.Struct({ id: Schema.Int }) }, () => Effect.succeed("x"))
    const outcome = await SeamTest.page(Page, { params: { id: "nope" } })
    expect(outcome).toMatchObject({ _tag: "Navigated", navigation: { kind: "notFound" } })
  })

  it("rethrows a failure nobody handled", async () => {
    const App = Seam.make(GreeterLive)
    const Page = App.page(() => Effect.die(new Error("boom")))
    await expect(SeamTest.page(Page)).rejects.toThrow("boom")
  })
})

describe("SeamTest.layout", () => {
  it("renders with children and slots", async () => {
    const App = Seam.make(GreeterLive)
    const Layout = App.layout({ slots: ["team"] }, ({ children, team }) => Effect.succeed(`${String(children)}|${String(team)}`))
    expect(await SeamTest.layout(Layout, { children: "main", slots: { team: "T" } })).toEqual({
      _tag: "Rendered",
      node: "main|T",
    })
  })
})

describe("SeamTest.action", () => {
  const NewJob = Schema.Struct({ count: Schema.Int })

  it("returns the result and the cookies the action set", async () => {
    const App = Seam.make(GreeterLive)
    const create = App.action({ input: NewJob, errors: [QueueFull] }, (input) =>
      Effect.gen(function*() {
        yield* Seam.setCookie("last", String(input.count))
        yield* Seam.deleteCookie("draft")
        return input.count
      }))
    const outcome = await SeamTest.action(create, { count: 2 }, { cookies: { draft: "x", keep: "y" } })
    expect(outcome).toEqual({ _tag: "Result", result: ActionResult.success(2), cookies: { keep: "y", last: "2" }, cache: [] })
  })

  it("decodes a FormData like a form post", async () => {
    const App = Seam.make(GreeterLive)
    const create = App.action({ input: NewJob }, (input) => Effect.succeed(input.count))
    const form = new FormData()
    form.append("count", "3")
    const outcome = await SeamTest.action(create, form)
    expect(outcome).toMatchObject({ _tag: "Result", result: ActionResult.success(3) })
  })

  it("returns a declared error and bad input as results", async () => {
    const App = Seam.make(GreeterLive)
    const create = App.action({ input: NewJob, errors: [QueueFull] }, () => Effect.fail(new QueueFull({ retryAfterMs: 5 })))
    expect(await SeamTest.action(create, { count: 1 })).toMatchObject({
      result: { _tag: "Failure", error: { _tag: "QueueFull", retryAfterMs: 5 } },
    })
    expect(await SeamTest.action(create, { count: "x" } as never)).toMatchObject({
      result: { _tag: "Failure", error: { _tag: "InvalidInput" } },
    })
  })

  it("returns a redirect as navigation, with the cookies set before it", async () => {
    const App = Seam.make(GreeterLive)
    const signIn = App.action(Effect.gen(function*() {
      yield* Seam.setCookie("session", "s1")
      return yield* Nav.redirect("/home")
    }))
    const outcome = await SeamTest.action(signIn)
    expect(outcome).toMatchObject({ _tag: "Navigated", navigation: { kind: "redirect", url: "/home" }, cookies: { session: "s1" } })
  })
})

describe("SeamTest.fn", () => {
  const App = () => Seam.make(GreeterLive)

  it("returns what an App.fn export returns, with its fake request", async () => {
    const generateMetadata = App().fn(
      { params: Schema.Struct({ name: Schema.String }) },
      Effect.fn(function*({ params }) {
        const greeter = yield* Greeter
        return { title: `${greeter.greet(params.name)} from ${yield* Seam.header("x-site")}` }
      }),
    )
    const outcome = await SeamTest.fn(generateMetadata, [{ params: Promise.resolve({ name: "ada" }) }], {
      headers: { "x-site": "seam" },
    })
    expect(outcome).toEqual({ _tag: "Returned", value: { title: "hello ada from seam" } })
  })

  it("gives a navigation back as a value", async () => {
    const generateMetadata = App().fn({ params: Schema.Struct({ id: Schema.Int }) }, () => Effect.succeed({ title: "x" }))
    const outcome = await SeamTest.fn(generateMetadata, [{ params: Promise.resolve({ id: "nope" }) }])
    expect(outcome).toMatchObject({ _tag: "Navigated", navigation: { kind: "notFound" } })
  })

  it("passes every argument through", async () => {
    const sum = App().fn((a: number, b: number) => Effect.succeed(a + b))
    expect(await SeamTest.fn(sum, [1, 2])).toEqual({ _tag: "Returned", value: 3 })
  })
})

describe("SeamTest.route", () => {
  it("answers a request, with params and cookies", async () => {
    const App = Seam.make(GreeterLive)
    const GET = App.route({ params: Schema.Struct({ id: Schema.Int }) }, (request, { params }) =>
      Effect.gen(function*() {
        yield* Seam.setCookie("seen", String(params.id))
        const user = yield* Seam.cookie("user")
        return Response.json({ id: params.id, user, method: request.method })
      }))
    const { response, cookies } = await SeamTest.route(GET, "http://x/jobs/7", { params: { id: "7" }, cookies: { user: "ada" } })
    expect(await response.json()).toEqual({ id: 7, user: "ada", method: "GET" })
    expect(cookies).toEqual({ user: "ada", seen: "7" })
  })

  it("reads headers from the request it is given", async () => {
    const App = Seam.make(GreeterLive)
    const GET = App.route(Effect.map(Seam.header("x-id"), (id) => new Response(id ?? "none")))
    const { response } = await SeamTest.route(GET, new Request("http://x/", { headers: { "x-id": "42" } }))
    expect(await response.text()).toBe("42")
  })

  it("decodes a body", async () => {
    const App = Seam.make(GreeterLive)
    const POST = App.route({ body: Schema.Struct({ n: Schema.Int }) }, (_request, { body }) => Effect.succeed(Response.json(body.n + 1)))
    const request = new Request("http://x/", { method: "POST", body: JSON.stringify({ n: 1 }), headers: { "content-type": "application/json" } })
    const { response } = await SeamTest.route(POST, request)
    expect(await response.json()).toBe(2)
  })
})

describe("SeamTest.route headers", () => {
  it("adds init headers to the request the handler and body parser see", async () => {
    const App = Seam.make(Layer.empty)
    const POST = App.route({ body: Schema.Struct({ a: Schema.String }) }, (request, { body }) =>
      Effect.gen(function*() {
        const seen = yield* Seam.header("x-a")
        return Response.json({ body, handler: request.headers.get("x-a"), seen })
      }))
    const request = new Request("http://x/", { method: "POST", body: JSON.stringify({ a: "1" }) })
    const { response } = await SeamTest.route(POST, request, {
      headers: { "content-type": "application/json", "x-a": "yes" },
    })
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ body: { a: "1" }, handler: "yes", seen: "yes" })
  })

  it("hands the handler the caller's own Request when init adds no headers", async () => {
    const App = Seam.make(Layer.empty)
    let seen: Request | undefined
    const POST = App.route((request) => Effect.sync(() => (seen = request, new Response("ok"))))
    const request = new Request("http://x/", { method: "POST", body: "a=1" })
    await SeamTest.route(POST, request)
    expect(seen).toBe(request)
  })

  it("applies a cross-site origin from init headers to a form post", async () => {
    const App = Seam.make(Layer.empty)
    const POST = App.route({ body: Schema.Struct({ a: Schema.String }) }, () => Effect.succeed(new Response("ok")))
    const request = new Request("http://x/", { method: "POST", body: "a=1" })
    const { response } = await SeamTest.route(POST, request, {
      headers: { "content-type": "application/x-www-form-urlencoded", origin: "https://evil.test" },
    })
    expect(response.status).toBe(403)
  })
})

// Audit 2026-12-24: in Next.js the jar is the cookie header, parsed.
describe("cookies and the cookie header", () => {
  const read = Effect.gen(function*() {
    return { jar: yield* Seam.cookies, header: yield* Seam.header("cookie") }
  })
  const route = () =>
    Seam.make(Layer.empty).route((request) =>
      Effect.map(read, (seen) => Response.json({ ...seen, request: request.headers.get("cookie") })))

  it("fills the jar from a cookie header", async () => {
    const request = new Request("http://x/", { headers: { cookie: "a=1; b=x%20y; bad=%E0%A4%A; flag" } })
    const { response, cookies } = await SeamTest.route(route(), request)
    expect((await response.json()).jar).toEqual([
      { name: "a", value: "1" },
      { name: "b", value: "x y" },
      { name: "flag", value: "true" },
    ])
    expect(cookies).toEqual({ a: "1", b: "x y", flag: "true" })
  })

  it("puts init.cookies in the header the handler sees, over the header's own", async () => {
    const { response } = await SeamTest.route(route(), "http://x/", { headers: { cookie: "a=1; b=2" }, cookies: { b: "x y" } })
    expect(await response.json()).toEqual({
      jar: [{ name: "a", value: "1" }, { name: "b", value: "x y" }],
      header: "a=1; b=x%20y",
      request: "a=1; b=x%20y",
    })
  })

  it("does the same for a page and for Seam.testLayer", async () => {
    const expected = { jar: [{ name: "s", value: "1" }], header: "s=1" }
    const Page = Seam.make(Layer.empty).page(Effect.map(read, (seen) => JSON.stringify(seen)))
    const outcome = await SeamTest.page(Page, { cookies: { s: "1" } })
    expect(outcome._tag === "Rendered" && JSON.parse(String(outcome.node))).toEqual(expected)
    expect(await Effect.runPromise(Effect.provide(read, Seam.testLayer({ headers: { cookie: "s=1" } })))).toEqual(expected)
  })
})

it("SeamTest.page and SeamTest.layout take params as plain values", async () => {
  const App = Seam.make(Layer.empty)
  const params = Schema.Struct({ slug: Schema.String })
  const init = { params: { slug: "100%25 a/b" } }
  const node = { _tag: "Rendered", node: "100%25 a/b" }
  expect(await SeamTest.page(App.page({ params }, ({ params }) => Effect.succeed(params.slug)), init)).toEqual(node)
  expect(await SeamTest.layout(App.layout({ params }, ({ params }) => Effect.succeed(params.slug)), init)).toEqual(node)
})

describe("Seam.after work under SeamTest, as in Next.js", () => {
  const reporting = () => {
    const reports: Array<string> = []
    const Reporter = Layer.succeed(Seam.ErrorReporter, {
      report: ({ entry, cause }) => Effect.sync(() => reports.push(`${entry}: ${String(cause).split("\n")[0]}`)),
    })
    return { reports, App: Seam.make(Reporter) }
  }

  it("cannot set a cookie or refresh, and the failure is reported", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined)
    const { reports, App } = reporting()
    const act = App.action(Effect.gen(function*() {
      yield* Seam.after(Seam.setCookie("late", "1"))
      yield* Seam.after(Seam.refresh)
      yield* Seam.after(Seam.updateTag("jobs"))
      return "ok"
    }))
    const outcome = await SeamTest.action(act)
    error.mockRestore()
    expect(outcome).toMatchObject({ _tag: "Result", result: ActionResult.success("ok") })
    expect(outcome.cookies).toEqual({})
    expect(outcome.cache).toEqual([{ _tag: "updateTag", tag: "jobs" }])
    expect(reports).toHaveLength(2)
    expect(reports.every((r) => r.startsWith("after: "))).toBe(true)
  })

  it("can read the request after an action, but not after a page", async () => {
    const seen: Array<string | undefined> = []
    const record = Seam.after(Effect.flatMap(Seam.header("x-a"), (value) => Effect.sync(() => seen.push(value))))
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined)
    const { reports, App } = reporting()
    await SeamTest.action(App.action(Effect.as(record, "ok")), undefined, { headers: { "x-a": "action" } })
    await SeamTest.page(App.page(Effect.as(record, "page")), { headers: { "x-a": "page" } })
    error.mockRestore()
    expect(seen).toEqual(["action"])
    expect(reports).toHaveLength(1)
  })
})

describe("without SeamTest", () => {
  it("a page that reads a header fails the way Next.js does outside a request", async () => {
    const App = Seam.make(GreeterLive)
    const Page = App.page(() => Effect.map(Seam.header("x"), (x) => x ?? ""))
    await expect(Page({ params: Promise.resolve({}), searchParams: Promise.resolve({}) })).rejects.toThrow(/outside a request scope/)
  })
})
