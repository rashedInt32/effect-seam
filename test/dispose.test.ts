import { afterEach, describe, expect, it, vi } from "@effect/vitest"
import { Context, Deferred, Effect, Layer, Schema, Stream } from "effect"
import { HttpRouter, HttpServerResponse } from "effect/http"
import { holdForBody } from "../src/internal/heldBody.ts"
import * as Runtime from "../src/internal/runtime.ts"
import { Seam } from "../src/index.ts"
import { inRequest } from "./helpers.ts"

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
      holdForBody(slot, new Response(stream, { headers: { "content-type": "text/event-stream" } })))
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

// Review of V1.3: next start runs in production, where bodies were never held.
describe("App.dispose deadlines and earlier runtimes (audit 2026-12-13)", () => {
  const blocked = (key: string) => {
    const gate = Effect.runSync(Deferred.make<void>())
    const inflight = Runtime.withSlot(key, (_slot, runtime) =>
      runtime.runPromise(Effect.gen(function*() {
        yield* Probe
        yield* Deferred.await(gate)
        return "done"
      }) as Effect.Effect<string, never, unknown>))
    return { open: () => Effect.runSync(Deferred.succeed(gate, undefined)), inflight }
  }

  it("with a timeout, runs the finalizers once it passes, though a call never ends", async () => {
    const { events, layer } = tracked()
    Runtime.install("k", layer("a"), "production")
    const call = blocked("k")
    await settle()
    const started = performance.now()
    await Runtime.dispose("k", 50)
    expect(performance.now() - started).toBeGreaterThanOrEqual(45)
    expect(events).toEqual(["build a", "dispose a"])
    await expect(call.inflight).rejects.toThrow(/interrupted/)
  })

  it("with a timeout, still resolves as soon as the work ends", async () => {
    const { events, layer } = tracked()
    Runtime.install("k", layer("a"), "production")
    const call = blocked("k")
    await settle()
    const disposing = Runtime.dispose("k", 60_000)
    call.open()
    await disposing
    expect(events).toEqual(["build a", "dispose a"])
  })

  it("development: waits for a runtime an earlier reload left draining", async () => {
    const { events, layer } = tracked()
    Runtime.install("k", layer("a"), "development")
    const call = blocked("k")
    await settle()
    Runtime.install("k", layer("b"), "development")
    await useProbe("k")
    let resolved = false
    const disposing = Runtime.dispose("k").then(() => void (resolved = true))
    await settle()
    expect(resolved).toBe(false)
    expect(events).toEqual(["build a", "build b", "dispose b"])
    call.open()
    await disposing
    expect(events).toEqual(["build a", "build b", "dispose b", "dispose a"])
  })

  it("development: the timeout covers the earlier runtime too", async () => {
    const { events, layer } = tracked()
    Runtime.install("k", layer("a"), "development")
    const call = blocked("k")
    await settle()
    Runtime.install("k", layer("b"), "development")
    await Runtime.dispose("k", 30)
    expect(events).toEqual(["build a", "dispose a"])
    await expect(call.inflight).rejects.toThrow(/interrupted/)
  })

  it("App.dispose takes the timeout as an Effect duration", async () => {
    const { events, layer } = tracked()
    const App = Seam.make(layer("a"), { key: "dispose-timeout" })
    await App.run(Effect.asVoid(Probe))
    const gate = Effect.runSync(Deferred.make<void>())
    const stuck = App.run(Deferred.await(gate))
    await settle()
    await App.dispose({ timeout: "20 millis" })
    expect(events).toEqual(["build a", "dispose a"])
    Effect.runSync(Deferred.succeed(gate, undefined))
    await stuck.catch(() => undefined)
  })

  it("App.dispose rejects a timeout it cannot read, rather than throwing", async () => {
    const App = Seam.make(Layer.empty, { key: "dispose-bad-timeout" })
    // A plain JS caller can build this from an unset environment variable.
    const timeout = `${process.env.SEAM_UNSET_GRACE} seconds` as "1 second"
    let disposing: Promise<void> | undefined
    expect(() => (disposing = App.dispose({ timeout }))).not.toThrow()
    await expect(disposing).rejects.toThrow()
  })

  it("App.dispose rejects a bare number, which Effect would read as milliseconds", async () => {
    const App = Seam.make(Layer.empty, { key: "dispose-number-timeout" })
    await expect(App.dispose({ timeout: 10 as never })).rejects.toThrow(/timeout must be a duration such as "10 seconds"/)
  })
})

describe("App.dispose: response bodies", () => {
  afterEach(() => vi.unstubAllEnvs())

  const context = { params: Promise.resolve({}) }
  const encode = (text: string) => new TextEncoder().encode(text)
  const decode = new TextDecoder()

  /** Reads a body to its end, and fails the test if it never ends. */
  const readAll = async (reader: ReadableStreamDefaultReader<Uint8Array>) => {
    let out = ""
    for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) out += decode.decode(chunk.value)
    return out
  }

  const openEventStream = () =>
    new Response(
      new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(encode(": open\n\n"))
        },
      }),
      { headers: { "content-type": "text/event-stream" } },
    )

  it("production: waits for a route's streaming body, then runs the finalizers", async () => {
    vi.stubEnv("NODE_ENV", "production")
    const { events, layer } = tracked()
    const App = Seam.make(layer("a"), { key: "dispose-body" })
    let source: ReadableStreamDefaultController<Uint8Array> | undefined
    const GET = App.route(Effect.map(Probe, () =>
      new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            source = controller
          },
        }),
      )))
    const response = await inRequest({}, () => GET(new Request("http://x/"), context))
    let resolved = false
    const disposing = App.dispose().then(() => {
      resolved = true
    })
    await settle()
    expect(resolved).toBe(false)
    expect(events).toEqual(["build a"])
    source!.enqueue(encode("done"))
    source!.close()
    expect(await response.text()).toBe("done")
    await disposing
    expect(events).toEqual(["build a", "dispose a"])
  })

  it("production: ends an open Seam.sse stream, then runs the finalizers", async () => {
    vi.stubEnv("NODE_ENV", "production")
    const { events, layer } = tracked()
    const App = Seam.make(layer("a"), { key: "dispose-sse" })
    const GET = App.route(Seam.sse(Stream.concat(Stream.make(1), Stream.never), Schema.Number))
    const response = await inRequest({}, () => GET(new Request("http://x/"), context))
    const reader = response.body!.getReader()
    await reader.read()
    await App.dispose()
    await readAll(reader)
    expect(events).toEqual(["build a", "dispose a"])
  })

  it("production: waits for an App.api streaming body", async () => {
    vi.stubEnv("NODE_ENV", "production")
    const { events, layer } = tracked()
    const gate = Effect.runSync(Deferred.make<void>())
    const body = Stream.make(encode("a")).pipe(
      Stream.concat(Stream.fromEffect(Deferred.await(gate).pipe(Effect.as(encode("b"))))),
    )
    const App = Seam.make(layer("a"), { key: "dispose-api" })
    const { GET } = App.api(HttpRouter.add("GET", "/*", HttpServerResponse.stream(body)))
    const response = await inRequest({}, () =>
      GET(new Request("http://x/v1/x"), { params: Promise.resolve({ path: ["x"] }) }))
    let resolved = false
    const disposing = App.dispose().then(() => {
      resolved = true
    })
    await settle()
    expect(resolved).toBe(false)
    Effect.runSync(Deferred.succeed(gate, undefined))
    expect(await response.text()).toBe("ab")
    await disposing
    expect(events).toEqual(["build a", "dispose a"])
  })

  for (const mode of ["development", "production"] as const) {
    it(`${mode}: ends an event stream that a call returns after dispose started`, async () => {
      vi.stubEnv("NODE_ENV", mode)
      const { layer } = tracked()
      Runtime.install("k", layer("a"), mode)
      const gate = Effect.runSync(Deferred.make<void>())
      const pending = Runtime.withSlot("k", async (slot, runtime) => {
        await runtime.runPromise(Deferred.await(gate) as Effect.Effect<void, never, unknown>)
        return holdForBody(slot, openEventStream())
      })
      await settle()
      const disposing = Runtime.dispose("k")
      Effect.runSync(Deferred.succeed(gate, undefined))
      await readAll((await pending).body!.getReader())
      await disposing
    })
  }
})

// SPEC D24, since the 2026-12-21 audit: a load balancer reads a 503 as "try
// another instance". A rejection became Next's 500.
describe("a route called after App.dispose", () => {
  const context = { params: Promise.resolve({}) }

  it("answers 503, and never runs the handler", async () => {
    const App = Seam.make(Layer.empty, { key: "closed-route" })
    let ran = false
    const GET = App.route(Effect.sync(() => {
      ran = true
      return new Response("ok")
    }))
    await App.dispose()
    const response = await inRequest({}, () => GET(new Request("http://x/"), context))
    expect(response.status).toBe(503)
    expect(await response.text()).toBe("Service Unavailable")
    expect(ran).toBe(false)
  })

  it("answers 503 from App.api when the disposal cuts off the layer build", async () => {
    const App = Seam.make(Layer.effectDiscard(Effect.never), { key: "cold-api" })
    const { GET } = App.api(HttpRouter.add("GET", "/*", Effect.succeed(HttpServerResponse.text("ok"))))
    const waiting = GET(new Request("http://x/api/a"), { params: Promise.resolve({}) })
    await new Promise((resolve) => setTimeout(resolve, 10))
    await App.dispose({ timeout: "10 millis" })
    expect((await waiting).status).toBe(503)
  })

  it("answers 503 from App.api too", async () => {
    const App = Seam.make(Layer.empty, { key: "closed-api" })
    const { GET } = App.api(HttpRouter.add("GET", "/*", HttpServerResponse.text("ok")))
    await App.dispose()
    const response = await inRequest({}, () => GET(new Request("http://x/v1"), context))
    expect(response.status).toBe(503)
  })

  it("a page still throws, so Next.js renders its error page", async () => {
    const App = Seam.make(Layer.empty, { key: "closed-page" })
    const Page = App.page(Effect.succeed("ok"))
    await App.dispose()
    await expect(Page({ params: Promise.resolve({}), searchParams: Promise.resolve({}) })).rejects.toThrow(/was disposed/)
  })
})
