import { describe, expect, it } from "@effect/vitest"
import { vi } from "vitest"
import { Effect, Layer, Tracer } from "effect"
import * as Request from "../src/Request.ts"
import * as Runtime from "../src/internal/runtime.ts"
import { snapshot } from "../src/internal/snapshot.ts"
import { Seam } from "../src/index.ts"
import { inRequest } from "./helpers.ts"

describe("testLayer", () => {
  it.effect("reads headers and cookies, and cookie writes are visible to later reads", () =>
    Effect.gen(function*() {
      expect(yield* Request.header("x-id")).toBe("7")
      expect(yield* Request.header("missing")).toBeUndefined()
      expect(yield* Request.cookie("theme")).toBe("dark")
      yield* Request.setCookie("theme", "light")
      expect(yield* Request.cookie("theme")).toBe("light")
      yield* Request.deleteCookie("theme")
      expect(yield* Request.cookie("theme")).toBeUndefined()
    }).pipe(Effect.provide(Request.testLayer({ headers: { "x-id": "7" }, cookies: { theme: "dark" } }))))
})

describe("live request context", () => {
  // SPEC D4: an eager read would make every seam page dynamic, since headers()
  // throws during a static prerender. A spy sees any call, sync or async.
  it("reads lazily: an entry that reads nothing never calls next/headers, with or without a tracer", async () => {
    const nextHeaders = await import("next/headers")
    const headers = vi.spyOn(nextHeaders, "headers")
    const cookies = vi.spyOn(nextHeaders, "cookies")
    const spans = Layer.succeed(Tracer.Tracer, Tracer.make({ span: (options) => new Tracer.NativeSpan(options) }))
    for (const layer of [Layer.empty, spans]) {
      const App = Seam.make(layer, { key: "lazy" })
      const Page = App.page(Effect.succeed("static"))
      expect(await Page({ params: Promise.resolve({}), searchParams: Promise.resolve({}) })).toBe("static")
      await Runtime.resetAll()
    }
    expect(headers).not.toHaveBeenCalled()
    expect(cookies).not.toHaveBeenCalled()
    const reads = Seam.make(Layer.empty, { key: "reads" }).page(Effect.map(Seam.header("x"), (x) => x ?? "none"))
    await inRequest({}, () => reads({ params: Promise.resolve({}), searchParams: Promise.resolve({}) }))
    expect(headers).toHaveBeenCalled()
    headers.mockRestore()
    cookies.mockRestore()
  })

  it("50 concurrent requests each read their own header through fibers that yield and sleep", async () => {
    const results = await Promise.all(Array.from({ length: 50 }, (_, i) =>
      inRequest({ headers: { "x-id": String(i) } }, () => {
        const snap = snapshot()
        return Effect.runPromise(Effect.gen(function*() {
          yield* Effect.yieldNow
          yield* Effect.sleep(Math.floor(Math.random() * 5))
          return yield* Request.header("x-id")
        }).pipe(Effect.provideService(Request.RequestContext, Request.liveRequestContext(snap, () => Effect.void))))
      })))
    expect(results).toEqual(Array.from({ length: 50 }, (_, i) => String(i)))
  })

  it("cookie writes land in the request that started the call", async () => {
    const jar = await inRequest({ cookies: { a: "1" } }, async () => {
      const snap = snapshot()
      await Effect.runPromise(Effect.gen(function*() {
        yield* Effect.sleep(1)
        yield* Request.setCookie("b", "2")
      }).pipe(Effect.provideService(Request.CookieWriter, Request.liveCookieWriter(snap))))
      return Effect.runPromise(
        Request.cookies.pipe(Effect.provideService(Request.RequestContext, Request.liveRequestContext(snap, () => Effect.void))),
      )
    })
    expect(jar).toEqual([{ name: "a", value: "1" }, { name: "b", value: "2" }])
  })
})
