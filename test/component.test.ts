// Audit B5: App.component for async server components.
import { afterEach, describe, expect, expectTypeOf, it } from "@effect/vitest"
import { Context, Effect, Layer } from "effect"
import type { ReactNode } from "react"
import * as Runtime from "../src/internal/runtime.ts"
import { Nav, Seam } from "../src/index.ts"
import { SeamTest } from "../src/testing.ts"
import { digestOf, inRequest, thrown } from "./helpers.ts"

afterEach(() => Runtime.resetAll())

class Greeter extends Context.Service<Greeter, { readonly greet: (name: string) => string }>()("test/Greeter") {}
const GreeterLive = Layer.succeed(Greeter, Greeter.of({ greet: (name) => `hello ${name}` }))

describe("App.component", () => {
  it("renders from props with app services and request data", async () => {
    const App = Seam.make(GreeterLive)
    const Greeting = App.component(Effect.fn(function*(props: { readonly name: string }) {
      const greeter = yield* Greeter
      const agent = yield* Seam.header("user-agent")
      return `${greeter.greet(props.name)} via ${agent}`
    }))
    expectTypeOf(Greeting).toEqualTypeOf<(props: { readonly name: string }) => Promise<ReactNode>>()
    expect(await inRequest({ headers: { "user-agent": "test" } }, () => Greeting({ name: "ada" }))).toBe("hello ada via test")
  })

  it("takes a plain Effect when it needs no props", async () => {
    const App = Seam.make(GreeterLive)
    const Banner = App.component(Effect.gen(function*() {
      const greeter = yield* Greeter
      return greeter.greet("all")
    }))
    expect(await inRequest({}, () => Banner({}))).toBe("hello all")
  })

  it("navigates through Next.js", async () => {
    const App = Seam.make(GreeterLive)
    const Guard = App.component(() => Nav.notFound)
    expect(digestOf(await thrown(() => inRequest({}, () => Guard({}))))).toContain("404")
  })

  it("works with SeamTest", async () => {
    const App = Seam.make(GreeterLive)
    const Greeting = App.component((props: { readonly name: string }) => Effect.succeed(`hi ${props.name}`))
    expect(await SeamTest.component(Greeting, { name: "ada" })).toEqual({ _tag: "Rendered", node: "hi ada" })
  })
})
