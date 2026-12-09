// Audit B7: typed cache helpers. revalidatePath and revalidateTag work in
// actions and routes, updateTag and refresh in actions only.
import { afterEach, describe, expect, it } from "@effect/vitest"
import { Effect, Layer } from "effect"
import * as Runtime from "../src/internal/runtime.ts"
import { ActionResult, Seam } from "../src/index.ts"
import { SeamTest } from "../src/testing.ts"
import { cacheCalls, inRequest } from "./helpers.ts"

afterEach(() => {
  Runtime.resetAll()
  cacheCalls.length = 0
})

describe("in Next.js", () => {
  it("an action calls all four", async () => {
    const App = Seam.make(Layer.empty)
    const save = App.action(Effect.gen(function*() {
      yield* Seam.revalidatePath("/jobs")
      yield* Seam.revalidatePath("/jobs/[id]", "page")
      yield* Seam.revalidateTag("jobs")
      yield* Seam.revalidateTag("jobs", { expire: 0 })
      yield* Seam.updateTag("job-1")
      yield* Seam.refresh
      return "ok"
    }))
    expect(await inRequest({}, () => save())).toEqual(ActionResult.success("ok"))
    expect(cacheCalls).toEqual([
      ["revalidatePath", "/jobs"],
      ["revalidatePath", "/jobs/[id]", "page"],
      ["revalidateTag", "jobs", "max"],
      ["revalidateTag", "jobs", { expire: 0 }],
      ["updateTag", "job-1"],
      ["refresh"],
    ])
  })

  it("a route revalidates", async () => {
    const App = Seam.make(Layer.empty)
    const POST = App.route(Effect.as(Seam.revalidateTag("jobs"), new Response("ok")))
    const response = await inRequest({}, () => POST(new Request("http://x/", { method: "POST" }), { params: Promise.resolve({}) }))
    expect(response.status).toBe(200)
    expect(cacheCalls).toEqual([["revalidateTag", "jobs", "max"]])
  })
})

describe("in SeamTest", () => {
  it("records the calls instead of reaching Next.js", async () => {
    const App = Seam.make(Layer.empty)
    const save = App.action(Effect.gen(function*() {
      yield* Seam.updateTag("job-1")
      yield* Seam.revalidatePath("/jobs")
      yield* Seam.refresh
    }))
    const outcome = await SeamTest.action(save)
    expect(outcome.cache).toEqual([
      { _tag: "updateTag", tag: "job-1" },
      { _tag: "revalidatePath", path: "/jobs" },
      { _tag: "refresh" },
    ])
    expect(cacheCalls).toEqual([])
  })

  it("records a route's calls", async () => {
    const App = Seam.make(Layer.empty)
    const POST = App.route(Effect.as(Seam.revalidateTag("jobs", "hours"), new Response("ok")))
    const { cache } = await SeamTest.route(POST, new Request("http://x/", { method: "POST" }))
    expect(cache).toEqual([{ _tag: "revalidateTag", tag: "jobs", profile: "hours" }])
  })
})

describe("Seam.testLayer", () => {
  it.effect("provides the cache services as no-ops", () =>
    Effect.gen(function*() {
      yield* Seam.revalidatePath("/jobs")
      yield* Seam.updateTag("t")
      yield* Seam.refresh
    }).pipe(Effect.provide(Seam.testLayer())))
})

// Type checks: the compiler enforces where each one may run.
export const typeChecks = () => {
  const App = Seam.make(Layer.empty)
  // @ts-expect-error updateTag works only in actions
  App.route(Effect.as(Seam.updateTag("t"), new Response()))
  // @ts-expect-error refresh works only in actions
  App.route(Effect.as(Seam.refresh, new Response()))
  // @ts-expect-error a page cannot revalidate while it renders
  App.page(Effect.as(Seam.revalidatePath("/"), null))
  App.route(Effect.as(Seam.revalidatePath("/"), new Response()))
  App.action(Effect.andThen(Seam.updateTag("t"), Seam.refresh))
}
