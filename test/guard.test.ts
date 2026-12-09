// SPEC D23: App.with runs a guard before every entry of a derived app. Each
// abuse case from the threat model is a test here.
import { afterEach, describe, expect, it } from "@effect/vitest"
import { Context, Effect, Layer, Schema } from "effect"
import * as Runtime from "../src/internal/runtime.ts"
import { ActionResult, Nav, Seam } from "../src/index.ts"
import { SeamTest } from "../src/testing.ts"
import { digestOf, inRequest, thrown } from "./helpers.ts"

afterEach(() => Runtime.resetAll())

class Greeter extends Context.Service<Greeter, { readonly greet: (name: string) => string }>()("test/GuardGreeter") {}
const GreeterLive = Layer.succeed(Greeter, Greeter.of({ greet: (name) => `hello ${name}` }))
class CurrentUser extends Context.Service<CurrentUser, { readonly name: string }>()("test/CurrentUser") {}

/** The app, a guarded app, and a log of what ran, in order. */
const setup = () => {
  const ran: Array<string> = []
  const signedIn = Effect.gen(function*() {
    ran.push("guard")
    const name = yield* Seam.cookie("user")
    if (name === undefined) return yield* Nav.redirect("/login")
    return CurrentUser.of({ name })
  })
  const App = Seam.make(GreeterLive)
  const SignedIn = App.with(CurrentUser, signedIn)
  const handler = (label: string) =>
    Effect.gen(function*() {
      ran.push(label)
      const user = yield* CurrentUser
      const greeter = yield* Greeter
      return greeter.greet(user.name)
    })
  return { ran, App, SignedIn, handler }
}

describe("App.with: pages, layouts and components", () => {
  it("provides the guard's service to the handler", async () => {
    const { SignedIn, handler, ran } = setup()
    const Page = SignedIn.page(handler("page"))
    expect(await SeamTest.page(Page, { cookies: { user: "ada" } })).toEqual({ _tag: "Rendered", node: "hello ada" })
    expect(ran).toEqual(["guard", "page"])
  })

  it("navigates when the guard does, and the handler never runs", async () => {
    const { SignedIn, handler, ran } = setup()
    const Page = SignedIn.page(handler("page"))
    expect(await SeamTest.page(Page)).toMatchObject({ _tag: "Navigated", navigation: { kind: "redirect", url: "/login" } })
    expect(ran).toEqual(["guard"])
  })

  it("runs before params decode, so an anonymous caller never learns which params are valid", async () => {
    const { SignedIn, ran } = setup()
    const Page = SignedIn.page({ params: Schema.Struct({ id: Schema.Int }) }, () => Effect.succeed("x"))
    expect(await SeamTest.page(Page, { params: { id: "nope" } })).toMatchObject({ navigation: { kind: "redirect" } })
    expect(ran).toEqual(["guard"])
  })

  it("guards layouts and components too", async () => {
    const { SignedIn, handler } = setup()
    const Layout = SignedIn.layout(({ children }) => Effect.map(handler("layout"), (text) => `${text}|${String(children)}`))
    const Card = SignedIn.component(handler("component"))
    expect(await SeamTest.layout(Layout, { children: "main", cookies: { user: "ada" } }))
      .toEqual({ _tag: "Rendered", node: "hello ada|main" })
    expect(await SeamTest.layout(Layout, { children: "main" })).toMatchObject({ _tag: "Navigated" })
    expect(await SeamTest.component(Card, {}, { cookies: { user: "bo" } })).toEqual({ _tag: "Rendered", node: "hello bo" })
  })

  it("fails closed: a guard defect throws, and the handler never runs", async () => {
    const App = Seam.make(GreeterLive)
    const ran: Array<string> = []
    const Broken = App.with(CurrentUser, Effect.die(new Error("session store down")))
    const Page = Broken.page(Effect.sync(() => {
      ran.push("page")
      return "x"
    }))
    await expect(SeamTest.page(Page)).rejects.toThrow("session store down")
    expect(ran).toEqual([])
  })
})

describe("App.with: actions", () => {
  const Input = Schema.Struct({ count: Schema.Int })

  it("runs before the input decodes: an anonymous caller gets the redirect, never InvalidInput", async () => {
    const { SignedIn, ran } = setup()
    const create = SignedIn.action({ input: Input }, (input) => Effect.succeed(input.count))
    expect(await SeamTest.action(create, { count: "x" } as never)).toMatchObject({
      _tag: "Navigated",
      navigation: { kind: "redirect", url: "/login" },
    })
    expect(ran).toEqual(["guard"])
    expect(await SeamTest.action(create, { count: "x" } as never, { cookies: { user: "ada" } })).toMatchObject({
      result: { _tag: "Failure", error: { _tag: "InvalidInput" } },
    })
  })

  it("gives the handler the user, and the action can write cookies as usual", async () => {
    const { SignedIn } = setup()
    const rename = SignedIn.action({ input: Input }, (input) =>
      Effect.gen(function*() {
        const user = yield* CurrentUser
        yield* Seam.setCookie("last", `${user.name}:${input.count}`)
        return user.name
      }))
    expect(await SeamTest.action(rename, { count: 2 }, { cookies: { user: "ada" } })).toEqual({
      _tag: "Result",
      result: ActionResult.success("ada"),
      cookies: { user: "ada", last: "ada:2" },
      cache: [],
    })
  })

  it("keeps the redirect even when the handler catches every failure", async () => {
    const { SignedIn } = setup()
    const greedy = SignedIn.action(Effect.catchCause(Effect.map(CurrentUser, (user) => user.name), () => Effect.succeed("swallowed")))
    expect(await SeamTest.action(greedy)).toMatchObject({ _tag: "Navigated", navigation: { kind: "redirect" } })
  })
})

describe("App.with: routes", () => {
  const unauthorized = Effect.gen(function*() {
    const name = yield* Seam.cookie("user")
    if (name === undefined) return yield* Nav.unauthorized
    return CurrentUser.of({ name })
  })

  it("answers 401 through Nav.unauthorized, and serves the user otherwise", async () => {
    const App = Seam.make(GreeterLive)
    const Api = App.with(CurrentUser, unauthorized)
    const GET = Api.route(Effect.map(CurrentUser, (user) => Response.json({ name: user.name })))
    expect((await SeamTest.route(GET, "http://x/me")).response.status).toBe(401)
    const { response } = await SeamTest.route(GET, "http://x/me", { cookies: { user: "ada" } })
    expect(await response.json()).toEqual({ name: "ada" })
  })

  it("runs before the body is read: an anonymous caller gets 401, never 400, 413 or 415", async () => {
    const App = Seam.make(GreeterLive)
    const Api = App.with(CurrentUser, unauthorized)
    let read = false
    const POST = Api.route({ body: Schema.Struct({ n: Schema.Int }), maxBodySize: 16 }, (_request, { body }) =>
      Effect.sync(() => {
        read = true
        return Response.json(body.n)
      }))
    const huge = new Request("http://x/", { method: "POST", body: "x".repeat(100), headers: { "content-type": "text/plain" } })
    expect((await SeamTest.route(POST, huge)).response.status).toBe(401)
    expect(read).toBe(false)
    const ok = new Request("http://x/", { method: "POST", body: "{\"n\":1}", headers: { "content-type": "application/json" } })
    expect((await SeamTest.route(POST, ok, { cookies: { user: "ada" } })).response.status).toBe(200)
  })

  it("fails closed with a 500 when the guard dies, and the handler never runs", async () => {
    const App = Seam.make(GreeterLive)
    const Broken = App.with(CurrentUser, Effect.die(new Error("session store down")))
    let ran = false
    const GET = Broken.route(Effect.sync(() => {
      ran = true
      return new Response("x")
    }))
    expect((await SeamTest.route(GET, "http://x/")).response.status).toBe(500)
    expect(ran).toBe(false)
  })
})

describe("App.with: chains, checks and requests", () => {
  it("chains: the first guard runs first, and the second can use its service", async () => {
    const { SignedIn, ran } = setup()
    const Admin = SignedIn.with(Effect.gen(function*() {
      ran.push("admin")
      const user = yield* CurrentUser
      if (user.name !== "root") return yield* Nav.forbidden
    }))
    const Page = Admin.page(Effect.map(CurrentUser, (user) => `admin ${user.name}`))
    expect(await SeamTest.page(Page, { cookies: { user: "root" } })).toEqual({ _tag: "Rendered", node: "admin root" })
    expect(await SeamTest.page(Page, { cookies: { user: "ada" } })).toMatchObject({ navigation: { kind: "forbidden" } })
    ran.length = 0
    expect(await SeamTest.page(Page)).toMatchObject({ navigation: { kind: "redirect" } })
    expect(ran).toEqual(["guard"])
  })

  it("runs the guard afresh on every call, so concurrent requests each see their own user", async () => {
    const { SignedIn, handler, ran } = setup()
    const Page = SignedIn.page(handler("page"))
    const names = Array.from({ length: 20 }, (_, i) => `user${i}`)
    const outcomes = await Promise.all(names.map((name) => SeamTest.page(Page, { cookies: { user: name } })))
    expect(outcomes.map((outcome) => outcome._tag === "Rendered" ? outcome.node : undefined)).toEqual(
      names.map((name) => `hello ${name}`),
    )
    expect(ran.filter((step) => step === "guard")).toHaveLength(20)
  })

  it("guards App.run and App.fn", async () => {
    const { SignedIn } = setup()
    const whoAmI = Effect.map(CurrentUser, (user) => user.name)
    expect(await inRequest({ cookies: { user: "ada" } }, () => SignedIn.run(whoAmI))).toBe("ada")
    expect(digestOf(await thrown(() => inRequest({}, () => SignedIn.run(whoAmI))))).toContain("/login")
    const metadata = SignedIn.fn(() => Effect.map(CurrentUser, (user) => ({ title: user.name })))
    expect(await inRequest({ cookies: { user: "bo" } }, () => metadata())).toEqual({ title: "bo" })
  })

  it("shares the base app's runtime and key, and has no api or dispose", () => {
    const { App, SignedIn } = setup()
    expect(SignedIn.key).toBe(App.key)
    const typeOnly = () => {
      // @ts-expect-error a derived app has no api: an HttpApi has its own middleware
      SignedIn.api
      // @ts-expect-error disposing would shut down the base app, so only the base app has dispose
      SignedIn.dispose
    }
    expect(typeOnly).toBeTypeOf("function")
    expect("api" in SignedIn).toBe(false)
    expect("dispose" in SignedIn).toBe(false)
  })

  it("turns a guard failure that is not a navigation into a defect, even when an action declares that error", async () => {
    class Boom extends Schema.TaggedError<Boom>()("Boom", {}) {}
    const App = Seam.make(GreeterLive)
    // The types reject this guard. A wrongly typed service could still fail this way at run time.
    const Leaky = App.with(CurrentUser, Effect.fail(new Boom()) as unknown as Effect.Effect<CurrentUser["Service"]>)
    let ran = false
    const act = Leaky.action({ errors: [Boom] }, Effect.sync(() => {
      ran = true
      return "x"
    }))
    await expect(SeamTest.action(act)).rejects.toThrow()
    const Page = Leaky.page(Effect.succeed("x"))
    await expect(SeamTest.page(Page)).rejects.toThrow()
    expect(ran).toBe(false)
  })
})
