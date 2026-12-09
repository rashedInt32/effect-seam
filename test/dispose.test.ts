import { afterEach, describe, expect, it } from "@effect/vitest"
import { Context, Deferred, Effect, Layer } from "effect"
import * as Runtime from "../src/internal/runtime.ts"
import { Seam } from "../src/index.ts"

class Probe extends Context.Service<Probe, { readonly id: number }>()("test/DisposeProbe") {}

const tracked = () => {
  const events: Array<string> = []
  const layer = (label: string) =>
    Layer.effect(
      Probe,
      Effect.gen(function*() {
        events.push(`build ${label}`)
        yield* Effect.addFinalizer(() => Effect.sync(() => events.push(`dispose ${label}`)))
        return Probe.of({ id: 1 })
      }),
    )
  return { events, layer }
}

const useProbe = (key: string) =>
  Runtime.withSlot(key, (_slot, runtime) =>
    runtime.runPromise(Effect.gen(function*() {
      return yield* Probe
    }) as Effect.Effect<Probe["Service"], never, unknown>))

const settle = () => new Promise((resolve) => setTimeout(resolve, 10))

afterEach(() => Runtime.resetAll())

describe("App.dispose (SPEC D24)", () => {
  it("waits for an in-flight call, runs the finalizers, then resolves", async () => {
    const { events, layer } = tracked()
    Runtime.install("k", layer("a"), "production")
    const gate = Effect.runSync(Deferred.make<void>())
    const inflight = Runtime.withSlot("k", (_slot, runtime) =>
      runtime.runPromise(Effect.gen(function*() {
        yield* Probe
        yield* Deferred.await(gate)
        return "done"
      }) as Effect.Effect<string, never, unknown>))
    await settle()
    let resolved = false
    const disposing = Runtime.dispose("k").then(() => {
      resolved = true
      events.push("resolved")
    })
    await settle()
    expect(resolved).toBe(false)
    expect(events).toEqual(["build a"])
    Effect.runSync(Deferred.succeed(gate, undefined))
    expect(await inflight).toBe("done")
    await disposing
    expect(events).toEqual(["build a", "dispose a", "resolved"])
  })

  it("waits for anything else that holds the slot, such as an after task", async () => {
    const { events, layer } = tracked()
    Runtime.install("k", layer("a"), "production")
    await useProbe("k")
    const release = await Runtime.withSlot("k", async (slot) => Runtime.hold(slot))
    let resolved = false
    const disposing = Runtime.dispose("k").then(() => {
      resolved = true
    })
    await settle()
    expect(resolved).toBe(false)
    release()
    await disposing
    expect(events).toEqual(["build a", "dispose a"])
  })

  it("refuses calls that start after it, naming the key", async () => {
    const { layer } = tracked()
    Runtime.install("k", layer("a"), "production")
    await Runtime.dispose("k")
    await expect(useProbe("k")).rejects.toThrow(/seam: the app "k" was disposed/)
  })

  it("refuses calls that start while it waits", async () => {
    const { layer } = tracked()
    Runtime.install("k", layer("a"), "production")
    const gate = Effect.runSync(Deferred.make<void>())
    const inflight = Runtime.withSlot("k", (_slot, runtime) =>
      runtime.runPromise(Deferred.await(gate) as Effect.Effect<void, never, unknown>))
    await settle()
    const disposing = Runtime.dispose("k")
    await expect(useProbe("k")).rejects.toThrow(/was disposed/)
    Effect.runSync(Deferred.succeed(gate, undefined))
    await inflight
    await disposing
  })

  it("returns the same wait when called twice", async () => {
    const { layer } = tracked()
    Runtime.install("k", layer("a"), "production")
    const first = Runtime.dispose("k")
    expect(Runtime.dispose("k")).toBe(first)
    await first
  })

  it("never builds a layer that was never used", async () => {
    const { events, layer } = tracked()
    Runtime.install("k", layer("a"), "production")
    await Runtime.dispose("k")
    expect(events).toEqual([])
  })

  it("does nothing for an unknown key", async () => {
    await expect(Runtime.dispose("missing")).resolves.toBeUndefined()
  })

  it("production: a module copy that installs later still sees the app disposed", async () => {
    const { layer } = tracked()
    Runtime.install("k", layer("a"), "production")
    await Runtime.dispose("k")
    Runtime.install("k", layer("b"), "production")
    await expect(useProbe("k")).rejects.toThrow(/was disposed/)
  })

  it("development: a reload after it installs a fresh runtime", async () => {
    const { events, layer } = tracked()
    Runtime.install("k", layer("a"), "development")
    await useProbe("k")
    await Runtime.dispose("k")
    Runtime.install("k", layer("b"), "development")
    await useProbe("k")
    expect(events).toEqual(["build a", "dispose a", "build b"])
  })

  it("ends a held event stream, which would otherwise never finish", async () => {
    const { layer } = tracked()
    Runtime.install("k", layer("a"), "development")
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(": open\n\n"))
      },
    })
    const response = await Runtime.withSlot("k", async (slot) =>
      Runtime.holdForBody(slot, new Response(stream, { headers: { "content-type": "text/event-stream" } })))
    const reader = response.body!.getReader()
    await reader.read()
    await Runtime.dispose("k")
    expect((await reader.read()).done).toBe(true)
  })

  it("is App.dispose on the app Seam.make returns", async () => {
    const { events, layer } = tracked()
    const App = Seam.make(layer("a"), { key: "dispose-app" })
    expect(await App.run(Effect.map(Probe, (probe) => probe.id))).toBe(1)
    await App.dispose()
    expect(events).toEqual(["build a", "dispose a"])
    await expect(App.run(Effect.void)).rejects.toThrow(/the app "dispose-app" was disposed/)
  })
})
