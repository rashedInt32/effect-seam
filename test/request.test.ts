import { describe, expect, it } from "@effect/vitest"
import { Effect } from "effect"
import * as Request from "../src/Request.ts"
import { snapshot } from "../src/internal/snapshot.ts"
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
  it("reads lazily: nothing touches next/headers until asked", async () => {
    // Outside a request the mock throws, so building the context must not read it.
    const snap = snapshot()
    const context = Request.liveRequestContext(snap, () => Effect.void)
    expect(context).toBeDefined()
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
