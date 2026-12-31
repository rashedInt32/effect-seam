import { afterEach, describe, expect, it } from "@effect/vitest"
import { Context, Deferred, Effect, Layer } from "effect"
import { makeDrain } from "../src/internal/drain.ts"
import * as Runtime from "../src/internal/runtime.ts"

class Probe extends Context.Service<Probe, { readonly id: number }>()("test/Probe") {}

const tracked = () => {
  const events: Array<string> = []
  let next = 0
  const layer = (label: string) =>
    Layer.effect(
      Probe,
      Effect.gen(function*() {
        const id = ++next
        events.push(`build ${label}`)
        yield* Effect.addFinalizer(() => Effect.sync(() => events.push(`dispose ${label}`)))
        return Probe.of({ id })
      }),
    )
  return { events, layer }
}

const useProbe = (key: string) =>
  Runtime.withSlot(key, (_slot, runtime) => runtime.runPromise(Effect.gen(function*() {
    return yield* Probe
  }) as Effect.Effect<Probe["Service"], never, unknown>))

const settle = () => new Promise((resolve) => setTimeout(resolve, 10))

afterEach(() => Runtime.resetAll())

describe("runtime slot", () => {
  it("builds lazily", async () => {
    const { events, layer } = tracked()
    Runtime.install("k", layer("a"), "development")
    expect(events).toEqual([])
    await useProbe("k")
    expect(events).toEqual(["build a"])
  })

  it("development: the latest install wins and the idle previous runtime is disposed", async () => {
    const { events, layer } = tracked()
    Runtime.install("k", layer("a"), "development")
    await useProbe("k")
    Runtime.install("k", layer("b"), "development")
    await settle()
    expect(events).toEqual(["build a", "dispose a"])
    await useProbe("k")
    expect(events).toEqual(["build a", "dispose a", "build b"])
  })

  it("development: a replaced runtime drains in-flight calls before disposal", async () => {
    const { events, layer } = tracked()
    Runtime.install("k", layer("a"), "development")
    const gate = Effect.runSync(Deferred.make<void>())
    const inflight = Runtime.withSlot("k", (_slot, runtime) =>
      runtime.runPromise(Effect.gen(function*() {
        const probe = yield* Probe
        yield* Deferred.await(gate)
        return probe.id
      }) as Effect.Effect<number, never, unknown>))
    await settle()
    Runtime.install("k", layer("b"), "development")
    await settle()
    expect(events).toEqual(["build a"])
    Effect.runSync(Deferred.succeed(gate, undefined))
    expect(await inflight).toBe(1)
    await settle()
    expect(events).toEqual(["build a", "dispose a"])
  })

  it("production: the first install wins and later layers are never built", async () => {
    const { events, layer } = tracked()
    Runtime.install("k", layer("a"), "production")
    Runtime.install("k", layer("b"), "production")
    const first = await useProbe("k")
    const second = await useProbe("k")
    expect(first.id).toBe(second.id)
    expect(events).toEqual(["build a"])
  })

  it("keys are independent", async () => {
    const { events, layer } = tracked()
    Runtime.install("one", layer("a"), "development")
    Runtime.install("two", layer("b"), "development")
    await useProbe("one")
    await useProbe("two")
    expect(events).toEqual(["build a", "build b"])
  })

  it("an unknown key fails with a clear message", async () => {
    await expect(useProbe("missing")).rejects.toThrow(/no app is registered under the key "missing"/)
  })
})

describe("drain (review R7)", () => {
  it("disposes once, at retirement when nothing holds it", () => {
    let disposed = 0
    const drain = makeDrain(() => disposed++)
    drain.retire()
    drain.retire()
    expect(disposed).toBe(1)
  })

  it("waits for the last holder, and a release counts once", () => {
    let disposed = 0
    const drain = makeDrain(() => disposed++)
    const first = drain.hold()
    const second = drain.hold()
    drain.retire()
    first()
    first()
    expect(disposed).toBe(0)
    second()
    expect(disposed).toBe(1)
  })

  it("never disposes while not retired", () => {
    let disposed = 0
    const drain = makeDrain(() => disposed++)
    drain.hold()()
    expect(disposed).toBe(0)
  })

  it("keeps the slot opaque outside runtime.ts", async () => {
    Runtime.install("k", Layer.empty, "development")
    await Runtime.withSlot("k", async (slot) => {
      // @ts-expect-error Slot exposes no fields outside runtime.ts
      void slot.runtime
    })
  })
})
