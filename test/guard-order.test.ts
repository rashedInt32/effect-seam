// SPEC D23: App.with guards across every entry kind. Each entry must run each
// guard exactly once, before the handler and before input decoding.
import { afterEach, describe, expect, it } from "@effect/vitest"
import { Context, Effect, Layer, Schema } from "effect"
import * as Runtime from "../src/internal/runtime.ts"
import { Nav, Seam } from "../src/index.ts"
import { inRequest, thrown } from "./helpers.ts"

afterEach(() => Runtime.resetAll())

class CurrentUser extends Context.Service<CurrentUser, { readonly name: string }>()("test/GuardOrderUser") {}

const setup = () => {
  const ran: Array<string> = []
  const App = Seam.make(Layer.empty, { key: "guard-order" })
  const SignedIn = App.with(CurrentUser, Effect.sync(() => {
    ran.push("outer")
    return CurrentUser.of({ name: "ada" })
  })).with(Effect.gen(function*() {
    const user = yield* CurrentUser
    ran.push(`inner:${user.name}`)
  }))
  return { ran, SignedIn }
}

const props = { params: Promise.resolve({ id: "1" }), searchParams: Promise.resolve({}) }

describe("every entry runs each guard once, outer first", () => {
  it("page, layout, component, fn, fn with options, run, action, route", async () => {
    const { ran, SignedIn } = setup()
    const mark = (label: string) => Effect.sync(() => void ran.push(label))
    const page = SignedIn.page(Effect.as(mark("page"), "x"))
    const layout = SignedIn.layout(Effect.as(mark("layout"), "x"))
    const component = SignedIn.component(Effect.as(mark("component"), "x"))
    const fn = SignedIn.fn(() => mark("fn"))
    const fnOptions = SignedIn.fn({ params: Schema.Struct({ id: Schema.String }) }, () => mark("fnOptions"))
    const action = SignedIn.action(mark("action"))
    const route = SignedIn.route(Effect.as(mark("route"), new Response("ok")))

    const steps: Array<[string, () => Promise<unknown>]> = [
      ["page", () => page(props)],
      ["layout", () => layout({ params: props.params, children: null })],
      ["component", () => component({})],
      ["fn", () => fn()],
      ["fnOptions", () => fnOptions(props)],
      ["run", () => SignedIn.run(mark("run"))],
      ["action", () => action()],
      ["route", () => route(new Request("http://x/"), { params: Promise.resolve({}) })],
    ]
    for (const [label, call] of steps) {
      ran.length = 0
      await inRequest({}, call)
      expect([label, ...ran]).toEqual([label, "outer", "inner:ada", label])
    }
  })

  it("a failing inner guard stops the handler and never decodes the route body", async () => {
    const App = Seam.make(Layer.empty, { key: "guard-order-body" })
    const ran: Array<string> = []
    const Admin = App.with(Effect.andThen(Effect.sync(() => void ran.push("guard")), Nav.forbidden))
    const POST = Admin.route({ body: Schema.Struct({ n: Schema.Number }), maxBodySize: 1 }, () =>
      Effect.sync(() => {
        ran.push("handler")
        return new Response("ok")
      }))
    const response = await inRequest({}, () =>
      POST(
        new Request("http://x/", { method: "POST", body: JSON.stringify({ n: 1 }), headers: { "content-type": "application/json" } }),
        { params: Promise.resolve({}) },
      ))
    expect(response.status).toBe(403)
    expect(ran).toEqual(["guard"])
  })

  it("a guard's Next.js redirect thrown as a defect still reaches Next untouched", async () => {
    const { redirect } = await import("next/navigation.js")
    const App = Seam.make(Layer.empty, { key: "guard-order-next" })
    const Guarded = App.with(Effect.sync(() => redirect("/login")))
    const save = Guarded.action(Effect.succeed("saved"))
    const error = await thrown(() => inRequest({}, () => save()))
    expect(String((error as { digest?: unknown }).digest)).toMatch(/^NEXT_REDIRECT;replace;\/login;307;/)
  })
})
