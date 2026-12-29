// Audit B10: Seam.cached memoizes per render, Seam.connection defers to
// request time, and Seam.prerenderClock keeps Effect off Date.now.
import { afterEach, describe, expect, it } from "@effect/vitest"
import { vi } from "vitest"
import { Clock, Effect, Fiber, Layer } from "effect"
import * as Runtime from "../src/internal/runtime.ts"
import { Seam } from "../src/index.ts"
import { SeamTest } from "../src/testing.ts"
import { connections, inRequest } from "./helpers.ts"

// React's server cache, scoped like the real one: one memo per request, and
// no memo outside a request. Arguments key a tree of Maps, as React's do, so
// primitives match by value and objects by identity.
vi.mock("react", async (importOriginal) => {
  const react = await importOriginal<typeof import("react")>()
  const { requestStore } = await import("./helpers.ts")
  return {
    ...react,
    cache: <A extends Array<unknown>, R>(fn: (...args: A) => R) => {
      interface Node {
        readonly children: Map<unknown, Node>
        hit: boolean
        value?: R
      }
      const node = (): Node => ({ children: new Map(), hit: false })
      const perRequest = new WeakMap<object, Node>()
      return (...args: A): R => {
        const store = requestStore.getStore()
        if (store === undefined) return fn(...args)
        let at = perRequest.get(store) ?? node()
        perRequest.set(store, at)
        for (const arg of args) {
          const next = at.children.get(arg) ?? node()
          at.children.set(arg, next)
          at = next
        }
        if (!at.hit) {
          at.value = fn(...args)
          at.hit = true
        }
        return at.value!
      }
    },
  }
})

afterEach(() => {
  connections.length = 0
  return Runtime.resetAll()
})

const props = { params: Promise.resolve({}), searchParams: Promise.resolve({}) }

const counted = () => {
  const runs: Array<number> = []
  const load = Seam.cached((id: number) =>
    Effect.gen(function*() {
      runs.push(id)
      yield* Effect.sleep(5)
      return { id, title: `Item ${id}` }
    })
  )
  return { runs, load }
}

describe("Seam.cached", () => {
  it("runs once per request and arguments, across a page and its metadata", async () => {
    const { runs, load } = counted()
    const App = Seam.make(Layer.empty)
    const Page = App.page(Effect.map(load(42), (item) => item.title))
    const generateMetadata = App.fn(() => Effect.map(load(42), (item) => ({ title: item.title })))
    await inRequest({}, async () => {
      const [page, metadata] = await Promise.all([Page(props), generateMetadata()])
      expect(page).toBe("Item 42")
      expect(metadata).toEqual({ title: "Item 42" })
      await App.run(load(7))
    })
    expect(runs).toEqual([42, 7])
    await inRequest({}, () => Page(props))
    expect(runs).toEqual([42, 7, 42])
  })

  it("shares a failure with every caller in the request", async () => {
    let runs = 0
    const load = Seam.cached((id: number) => Effect.suspend(() => (runs++, Effect.fail(`missing ${id}`))))
    const App = Seam.make(Layer.empty)
    await inRequest({}, async () => {
      expect(await App.run(Effect.flip(load(1)))).toBe("missing 1")
      expect(await App.run(Effect.flip(load(1)))).toBe("missing 1")
    })
    expect(runs).toBe(1)
  })

  it("shares a throw that happens before the Effect exists, instead of hanging", async () => {
    // Review B1: the slot was claimed before f ran, so a sync throw left it pending forever.
    const load = Seam.cached((raw: string) => Effect.succeed(JSON.parse(raw) as unknown))
    const App = Seam.make(Layer.empty)
    const outcomes = await inRequest({}, async () => {
      const settle = (p: Promise<unknown>) => p.then(() => "resolved", () => "rejected")
      const first = await settle(App.run(load("{bad")))
      const second = await Promise.race([
        settle(App.run(load("{bad"))),
        new Promise((resolve) => setTimeout(() => resolve("hung"), 500)),
      ])
      return [first, second]
    })
    expect(outcomes).toEqual(["rejected", "rejected"])
  })

  it("reruns for a waiter when the first caller is interrupted", async () => {
    const runs: Array<number> = []
    // The first run ends only when it is interrupted.
    const load = Seam.cached((id: number) =>
      Effect.suspend(() => runs.push(id) === 1 ? Effect.never : Effect.succeed({ id, title: `Item ${id}` })))
    const App = Seam.make(Layer.empty)
    const item = await inRequest({}, () =>
      App.run(Effect.gen(function*() {
        const first = yield* Effect.forkChild(load(3))
        yield* Effect.yieldNow
        const second = yield* Effect.forkChild(load(3))
        yield* Effect.yieldNow
        yield* Fiber.interrupt(first)
        return yield* Fiber.join(second)
      })))
    expect(item).toEqual({ id: 3, title: "Item 3" })
    expect(runs).toEqual([3, 3])
  })

  it("keeps concurrent requests apart while their fibers interleave", async () => {
    const { runs, load } = counted()
    const App = Seam.make(Layer.empty)
    const after = (n: number) => Effect.repeat(Effect.yieldNow, { times: n }).pipe(Effect.andThen(load(1)))
    await Promise.all([inRequest({}, () => App.run(after(3))), inRequest({}, () => App.run(after(3)))])
    expect(runs).toEqual([1, 1])
  })

  it("matches primitives by value and objects by identity, as React does", async () => {
    const runs: Array<string> = []
    const load = Seam.cached((filter: { readonly status: string }) => Effect.sync(() => void runs.push(filter.status)))
    const App = Seam.make(Layer.empty)
    const same = { status: "open" }
    await inRequest({}, () =>
      App.run(Effect.all([load(same), load(same), load({ status: "open" })], { concurrency: "unbounded" })))
    expect(runs).toEqual(["open", "open"])
  })

  it("runs every call outside a React render", async () => {
    const { runs, load } = counted()
    const App = Seam.make(Layer.empty)
    await App.run(load(1))
    await App.run(load(1))
    expect(runs).toEqual([1, 1])
  })
})

describe("Seam.connection", () => {
  it("waits for the request through next/server, in the request's context", async () => {
    const App = Seam.make(Layer.empty)
    const Page = App.page(Effect.as(Effect.andThen(Effect.sleep(1), Seam.connection), "live"))
    await Promise.all([
      inRequest({ headers: { "x-request": "a" } }, () => Page(props)),
      inRequest({ headers: { "x-request": "b" } }, () => Page(props)),
    ])
    expect(connections.sort()).toEqual(["a", "b"])
  })

  it("does nothing under SeamTest and Seam.testLayer", async () => {
    const App = Seam.make(Layer.empty)
    const Page = App.page(Effect.as(Seam.connection, "live"))
    expect(await SeamTest.page(Page)).toEqual({ _tag: "Rendered", node: "live" })
    await Effect.runPromise(Effect.provide(Seam.connection, Seam.testLayer()))
    expect(connections).toEqual([])
  })
})

describe("Seam.prerenderClock", () => {
  // Next.js fails a Cache Components prerender that reads Date.now().
  const failOnDateNow = () => vi.spyOn(Date, "now").mockImplementation(() => {
    throw new Error("encountered the unstable value Date.now()")
  })

  const page = Effect.fn("ItemPage")(function*() {
    yield* Effect.log("rendering")
    return yield* Clock.currentTimeMillis
  })

  it("reads wall time without Date.now, for spans, logs and Clock", async () => {
    const App = Seam.make(Seam.prerenderClock, { key: "clock" })
    const Page = App.page(page)
    const before = performance.timeOrigin + performance.now()
    const spy = failOnDateNow()
    try {
      const now = await inRequest({}, () => Page(props)) as unknown as number
      expect(now).toBeGreaterThanOrEqual(Math.floor(before))
      expect(now).toBeLessThan(before + 1000)
    } finally {
      spy.mockRestore()
    }
  })

  it("is needed: without it the same page reads Date.now", async () => {
    const App = Seam.make(Layer.empty, { key: "no-clock" })
    const Page = App.page(page)
    const spy = failOnDateNow()
    try {
      await expect(inRequest({}, () => Page(props))).rejects.toThrow()
    } finally {
      spy.mockRestore()
    }
  })
})
