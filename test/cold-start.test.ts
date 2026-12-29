// SPEC D1 and D24: the runtime slot under concurrency: cold starts, failed
// builds, reloads during a build, and dispose during a build.
import { afterEach, describe, expect, it } from "@effect/vitest"
import { vi } from "vitest"
import { Context, Deferred, Effect, Layer } from "effect"
import * as Runtime from "../src/internal/runtime.ts"
import { Seam } from "../src/index.ts"
import { inRequest, requestStore } from "./helpers.ts"

afterEach(() => {
  vi.unstubAllEnvs()
  return Runtime.resetAll()
})

class Probe extends Context.Service<Probe, { readonly id: number }>()("test/ColdStartProbe") {}

const settle = (ms = 20) => new Promise((resolve) => setTimeout(resolve, ms))

describe("cold start under concurrency", () => {
  it("production: 40 concurrent first calls across pages and routes build the layer once", async () => {
    vi.stubEnv("NODE_ENV", "production")
    let builds = 0
    const Slow = Layer.effect(Probe, Effect.gen(function*() {
      builds++
      yield* Effect.sleep(20)
      return Probe.of({ id: builds })
    }))
    const App = Seam.make(Slow, { key: "cold" })
    const Page = App.page(Effect.map(Probe, (p) => `page ${p.id}`))
    const GET = App.route(Effect.map(Probe, (p) => new Response(`route ${p.id}`)))
    const props = { params: Promise.resolve({}), searchParams: Promise.resolve({}) }
    const results = await Promise.all(Array.from({ length: 40 }, (_, i) =>
      inRequest({}, () =>
        i % 2 === 0 ? Page(props) as Promise<unknown> : GET(new Request("http://x/"), { params: Promise.resolve({}) }).then((r) => r.text()))))
    expect(builds).toBe(1)
    expect(new Set(results.map((r) => String(r).split(" ")[1]))).toEqual(new Set(["1"]))
  })

  it("production: a failed build fails every waiting call with the layer error, runs the partial finalizers, then rebuilds once", async () => {
    vi.stubEnv("NODE_ENV", "production")
    const events: Array<string> = []
    let attempts = 0
    const Partial = Layer.effectDiscard(Effect.addFinalizer(() => Effect.sync(() => events.push("partial released"))))
    const Flaky = Layer.effect(Probe, Effect.gen(function*() {
      const attempt = ++attempts
      yield* Effect.sleep(10)
      if (attempt === 1) return yield* Effect.fail("database down")
      return Probe.of({ id: attempt })
    }))
    const App = Seam.make(Layer.merge(Partial, Flaky), { key: "flaky" })
    const run = () => App.run(Effect.map(Probe, (p) => p.id)).then((id) => `ok ${id}`, (e: unknown) => `failed: ${String(e)}`)
    const first = await Promise.all(Array.from({ length: 10 }, run))
    expect(new Set(first)).toEqual(new Set(["failed: Error: Unhandled failure: database down"]))
    await settle()
    expect(events).toEqual(["partial released"])
    const second = await Promise.all(Array.from({ length: 10 }, run))
    expect(new Set(second)).toEqual(new Set(["ok 2"]))
    expect(attempts).toBe(2)
  })

  it("development: a reload during the first build lets the in-flight call finish on the old runtime, then disposes it", async () => {
    const events: Array<string> = []
    const gate = Effect.runSync(Deferred.make<void>())
    const layer = (label: string) =>
      Layer.effect(Probe, Effect.gen(function*() {
        events.push(`build ${label}`)
        yield* Effect.addFinalizer(() => Effect.sync(() => events.push(`dispose ${label}`)))
        if (label === "a") yield* Deferred.await(gate)
        return Probe.of({ id: label === "a" ? 1 : 2 })
      }))
    Runtime.install("reload-build", layer("a"), "development")
    const inflight = Runtime.withSlot("reload-build", (_slot, runtime) =>
      runtime.runPromise(Effect.map(Probe, (p) => p.id) as Effect.Effect<number, never, unknown>))
    await settle()
    Runtime.install("reload-build", layer("b"), "development")
    Effect.runSync(Deferred.succeed(gate, undefined))
    expect(await inflight).toBe(1)
    await settle()
    expect(events).toEqual(["build a", "dispose a"])
  })
})

describe("App.dispose under concurrency", () => {
  it("is idempotent and waits for a slow first build that a call is waiting on", async () => {
    vi.stubEnv("NODE_ENV", "production")
    const events: Array<string> = []
    const gate = Effect.runSync(Deferred.make<void>())
    const Slow = Layer.effect(Probe, Effect.gen(function*() {
      yield* Deferred.await(gate)
      yield* Effect.addFinalizer(() => Effect.sync(() => events.push("disposed")))
      return Probe.of({ id: 1 })
    }))
    const App = Seam.make(Slow, { key: "dispose-build" })
    const call = App.run(Effect.map(Probe, (p) => p.id))
    await settle()
    const one = App.dispose()
    const two = App.dispose()
    expect(two).toBe(one)
    await settle()
    expect(events).toEqual([])
    Effect.runSync(Deferred.succeed(gate, undefined))
    expect(await call).toBe(1)
    await one
    expect(events).toEqual(["disposed"])
  })
})

// Audit 2026-12-21, E2. The first call starts the layer build, and a fiber
// the layer forks keeps the async context it was built in.
describe("the async context the layer builds in", () => {
  it("is the one Seam.make ran in, so a layer's fiber never reads the first request's stores", async () => {
    vi.stubEnv("NODE_ENV", "production")
    const seen: Array<string | undefined> = []
    const Background = Layer.effectDiscard(
      Effect.sync(() => seen.push(requestStore.getStore()?.headers.get("x-id") ?? undefined)).pipe(
        Effect.andThen(Effect.sleep(5)),
        Effect.forever,
        Effect.forkScoped,
      ),
    )
    const App = Seam.make(Background, { key: "outside" })
    const GET = App.route(Effect.map(Seam.header("x-id"), (id) => new Response(id)))
    const context = { params: Promise.resolve({}) }
    const first = await inRequest({ headers: { "x-id": "first" } }, () => GET(new Request("http://x/"), context))
    // The request still reads its own store.
    expect(await first.text()).toBe("first")
    await vi.waitFor(() => expect(seen.length).toBeGreaterThan(2))
    expect(new Set(seen)).toEqual(new Set([undefined]))
  })
})

// SPEC D26.
describe("App.ready", () => {
  it("builds the layer before any request", async () => {
    vi.stubEnv("NODE_ENV", "production")
    let builds = 0
    const App = Seam.make(Layer.effect(Probe, Effect.sync(() => Probe.of({ id: ++builds }))), { key: "ready" })
    expect(builds).toBe(0)
    await App.ready()
    expect(builds).toBe(1)
    expect(await App.run(Effect.map(Probe, (probe) => probe.id))).toBe(1)
  })

  it("rejects with the layer's error, and the next call builds again", async () => {
    vi.stubEnv("NODE_ENV", "production")
    let attempts = 0
    const Flaky = Layer.effect(Probe, Effect.suspend(() => ++attempts === 1 ? Effect.fail(new Error("database down")) : Effect.succeed(Probe.of({ id: attempts }))))
    const App = Seam.make(Flaky, { key: "ready-flaky" })
    await expect(App.ready()).rejects.toThrow(/database down/)
    await App.ready()
    expect(attempts).toBe(2)
    await App.ready()
    expect(attempts).toBe(2)
  })

  it("is not on a guarded app, whose runtime is the base app's", () => {
    const App = Seam.make(Layer.empty, { key: "ready-guarded" })
    expect("ready" in App.with(Effect.void)).toBe(false)
  })
})
