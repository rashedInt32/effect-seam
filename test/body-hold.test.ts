// SPEC D1 and D24: how a route's response body holds the slot, and how it lets go.
import { afterEach, describe, expect, it } from "@effect/vitest"
import { vi } from "vitest"
import { Cause, Context, Effect, Layer, PubSub, Schema, Stream } from "effect"
import { cancelGrace } from "../src/internal/heldBody.ts"
import * as Runtime from "../src/internal/runtime.ts"
import { Seam } from "../src/index.ts"
import { inRequest } from "./helpers.ts"

afterEach(() => {
  vi.unstubAllEnvs()
  return Runtime.resetAll()
})

const context = { params: Promise.resolve({}) }
const settle = (ms = 20) => new Promise((resolve) => setTimeout(resolve, ms))

class Bus extends Context.Service<Bus, PubSub.PubSub<number>>()("test/BodyHoldBus") {}

describe("a HEAD request to a Seam.sse route", () => {
  // Next answers HEAD with the GET handler, then never reads or cancels the body.
  const setup = (key: string) => {
    const log: Array<string> = []
    const App = Seam.make(Layer.effect(Bus, PubSub.bounded<number>(2)), { key })
    const GET = App.route(Effect.gen(function*() {
      const bus = yield* Bus
      return yield* Seam.sse(
        Effect.gen(function*() {
          yield* Effect.addFinalizer(() => Effect.sync(() => log.push("unsubscribed")))
          const subscription = yield* PubSub.subscribe(bus)
          log.push("subscribed")
          return Stream.fromSubscription(subscription)
        }),
        Schema.Number,
      )
    }))
    return { App, GET, log }
  }

  it("releases the subscription", async () => {
    const { GET, log } = setup("head-sse")
    const response = await inRequest({}, () => GET(new Request("http://x/events", { method: "HEAD" }), context))
    expect(response.status).toBe(200)
    expect(response.headers.get("content-type")).toMatch(/^text\/event-stream/)
    await vi.waitFor(() => expect(log).toEqual(["subscribed", "unsubscribed"]))
  })

  it("leaves no subscriber to stall a bounded PubSub", async () => {
    const { App, GET } = setup("head-pubsub")
    await inRequest({}, () => GET(new Request("http://x/events", { method: "HEAD" }), context))
    await settle()
    const published = await App.run(
      Effect.forEach([1, 2, 3, 4, 5], (n) => Effect.flatMap(Bus, (bus) => PubSub.publish(bus, n))).pipe(
        Effect.timeoutOption(300),
        Effect.map((done) => done._tag === "Some"),
      ),
    )
    expect(published).toBe(true)
  })

  it("a GET whose body is cancelled unsubscribes too", async () => {
    const { GET, log } = setup("get-cancel")
    const response = await inRequest({}, () => GET(new Request("http://x/events"), context))
    await response.body!.cancel()
    await vi.waitFor(() => expect(log).toEqual(["subscribed", "unsubscribed"]))
  })
})

describe("a held body the client leaves during App.dispose", () => {
  // The stream's own cleanup must run while the layer's services are still open.
  const setup = (key: string) => {
    const log: Array<string> = []
    class Pool extends Context.Service<Pool, { readonly open: Array<boolean> }>()("test/BodyHoldPool") {}
    const PoolLive = Layer.effect(
      Pool,
      Effect.gen(function*() {
        const open = [true]
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            open[0] = false
            log.push("layer finalized")
          })
        )
        return Pool.of({ open })
      }),
    )
    const App = Seam.make(PoolLive, { key })
    const GET = App.route(Effect.gen(function*() {
      const pool = yield* Pool
      const body = yield* Stream.toReadableStreamEffect(
        Stream.concat(Stream.make("chunk"), Stream.never).pipe(
          Stream.encodeText,
          Stream.ensuring(Effect.sync(() => log.push(pool.open[0] ? "stream cleanup, pool open" : "pool closed"))),
        ),
      )
      return new Response(body)
    }))
    return { App, GET, log }
  }

  it("ends the stream before the layer's finalizers when the body is cancelled", async () => {
    vi.stubEnv("NODE_ENV", "production")
    const { App, GET, log } = setup("cancel-order")
    const response = await inRequest({}, () => GET(new Request("http://x/download"), context))
    const reader = response.body!.getReader()
    await reader.read()
    const disposing = App.dispose()
    await settle()
    await reader.cancel("client left")
    await disposing
    expect(log).toEqual(["stream cleanup, pool open", "layer finalized"])
  })

  it("does the same when the request's signal aborts", async () => {
    vi.stubEnv("NODE_ENV", "production")
    const { App, GET, log } = setup("abort-order")
    const controller = new AbortController()
    const response = await inRequest({}, () => GET(new Request("http://x/download", { signal: controller.signal }), context))
    const reader = response.body!.getReader()
    await reader.read()
    const disposing = App.dispose()
    await settle()
    controller.abort()
    await disposing
    expect(log).toEqual(["stream cleanup, pool open", "layer finalized"])
  })
})

describe("a route that returns a Response whose body was already read", () => {
  it("answers 500, and still lets App.dispose finish", async () => {
    vi.stubEnv("NODE_ENV", "production")
    const App = Seam.make(Layer.empty, { key: "locked-body" })
    const GET = App.route(Effect.promise(async () => {
      const upstream = new Response("upstream")
      await upstream.text()
      return upstream
    }))
    expect((await inRequest({}, () => GET(new Request("http://x/"), context))).status).toBe(500)
    const finished = await Promise.race([App.dispose().then(() => "disposed"), settle(300).then(() => "waiting")])
    expect(finished).toBe("disposed")
  })
})

describe("a HEAD request whose stream cleanup takes a while", () => {
  // Next never reads a HEAD body, so seam cancels it. Disposal waits for that cleanup.
  it("keeps the layer open until the cleanup ends", async () => {
    vi.stubEnv("NODE_ENV", "production")
    const log: Array<string> = []
    class Pool extends Context.Service<Pool, { readonly open: Array<boolean> }>()("test/BodyHoldSlowPool") {}
    const PoolLive = Layer.effect(
      Pool,
      Effect.gen(function*() {
        const open = [true]
        yield* Effect.addFinalizer(() => Effect.sync(() => (open[0] = false, log.push("layer finalized"))))
        return Pool.of({ open })
      }),
    )
    const App = Seam.make(PoolLive, { key: "head-slow-cleanup" })
    const GET = App.route(Effect.gen(function*() {
      const pool = yield* Pool
      const body = yield* Stream.toReadableStreamEffect(
        Stream.concat(Stream.make("chunk"), Stream.never).pipe(
          Stream.encodeText,
          Stream.ensuring(Effect.sleep(30).pipe(
            Effect.andThen(Effect.sync(() => log.push(pool.open[0] ? "stream cleanup, pool open" : "pool closed"))),
          )),
        ),
      )
      return new Response(body)
    }))
    await inRequest({}, () => GET(new Request("http://x/download", { method: "HEAD" }), context))
    await App.dispose()
    expect(log).toEqual(["stream cleanup, pool open", "layer finalized"])
  })
})

describe("a body whose source never finishes cancelling", () => {
  // A source's cancel that never settles must not hold the slot forever.
  const grace = cancelGrace.ms
  afterEach(() => {
    cancelGrace.ms = grace
  })

  const setup = (key: string) => {
    const App = Seam.make(Layer.empty, { key })
    const GET = App.route(Effect.sync(() =>
      new Response(
        new ReadableStream<Uint8Array>({
          pull: (controller) => controller.enqueue(new TextEncoder().encode("chunk")),
          cancel: () => new Promise<void>(() => {}),
        }),
      )
    ))
    return { App, GET }
  }

  it("lets App.dispose finish after the grace when the client leaves", async () => {
    vi.stubEnv("NODE_ENV", "production")
    cancelGrace.ms = 20
    const { App, GET } = setup("cancel-never-abort")
    const controller = new AbortController()
    const response = await inRequest({}, () => GET(new Request("http://x/", { signal: controller.signal }), context))
    await response.body!.getReader().read()
    controller.abort()
    const finished = await Promise.race([App.dispose().then(() => "disposed"), settle(300).then(() => "waiting")])
    expect(finished).toBe("disposed")
  })

  it("does the same when the body is cancelled", async () => {
    vi.stubEnv("NODE_ENV", "production")
    cancelGrace.ms = 20
    const { App, GET } = setup("cancel-never-body")
    const response = await inRequest({}, () => GET(new Request("http://x/"), context))
    const reader = response.body!.getReader()
    await reader.read()
    void reader.cancel("client left")
    const finished = await Promise.race([App.dispose().then(() => "disposed"), settle(300).then(() => "waiting")])
    expect(finished).toBe("disposed")
  })

  it("does the same for a HEAD request", async () => {
    vi.stubEnv("NODE_ENV", "production")
    cancelGrace.ms = 20
    const { App, GET } = setup("cancel-never-head")
    await inRequest({}, () => GET(new Request("http://x/", { method: "HEAD" }), context))
    const finished = await Promise.race([App.dispose().then(() => "disposed"), settle(300).then(() => "waiting")])
    expect(finished).toBe("disposed")
  })
})

describe("a body that never ends, in dev, after a reload", () => {
  // It would keep the old runtime and its services alive until the client left.
  const grace = Runtime.staleBodyGrace.ms
  afterEach(() => {
    Runtime.staleBodyGrace.ms = grace
  })

  class Probe extends Context.Service<Probe, { readonly label: string }>()("test/BodyHoldStaleProbe") {}
  const setup = (key: string, events: Array<string>) => (label: string) => {
    const layer = Layer.effect(
      Probe,
      Effect.gen(function*() {
        yield* Effect.addFinalizer(() => Effect.sync(() => events.push(`dispose ${label}`)))
        return Probe.of({ label })
      }),
    )
    const App = Seam.make(layer, { key })
    return App.route(Effect.gen(function*() {
      const probe = yield* Probe
      const body = yield* Stream.toReadableStreamEffect(
        Stream.concat(Stream.make(probe.label), Stream.never).pipe(Stream.encodeText),
      )
      return new Response(body, { headers: { "content-type": "application/x-ndjson" } })
    }))
  }

  it("errors after the grace, so the old runtime is disposed", async () => {
    Runtime.staleBodyGrace.ms = 20
    const events: Array<string> = []
    const make = setup("stale-body", events)
    const GET = make("a")
    const response = await inRequest({}, () => GET(new Request("http://x/feed"), context))
    const reader = response.body!.getReader()
    await reader.read()
    make("b")
    const next = await Promise.race([
      reader.read().then(() => "ended", (error: Error) => error.message),
      settle(300).then(() => "still open"),
    ])
    expect(next).toMatch(/replaced the app runtime/)
    await vi.waitFor(() => expect(events).toEqual(["dispose a"]))
  })

  it("keeps serving until the grace passes", async () => {
    Runtime.staleBodyGrace.ms = 200
    const events: Array<string> = []
    const make = setup("stale-body-grace", events)
    const GET = make("a")
    const response = await inRequest({}, () => GET(new Request("http://x/feed"), context))
    const reader = response.body!.getReader()
    await reader.read()
    make("b")
    await settle(50)
    expect(events).toEqual([])
    await reader.cancel()
    await vi.waitFor(() => expect(events).toEqual(["dispose a"]))
  })
})

describe("a route that returns one Response object on every call", () => {
  it("says what went wrong when the second call reuses its body", async () => {
    vi.stubEnv("NODE_ENV", "production")
    const errors: Array<string> = []
    const App = Seam.make(
      Layer.succeed(Seam.ErrorReporter, { report: ({ cause }) => Effect.sync(() => void errors.push(String(Cause.squash(cause)))) }),
      { key: "shared-response" },
    )
    // Built once, when the module loads. A Response's body can be sent once.
    const GET = App.route(Effect.succeed(new Response("hi")))
    const first = await inRequest({}, () => GET(new Request("http://x/"), context))
    expect(await first.text()).toBe("hi")
    expect((await inRequest({}, () => GET(new Request("http://x/"), context))).status).toBe(500)
    expect(errors).toHaveLength(1)
    expect(errors[0]).toMatch(/already read or locked.*Effect\.sync/)
  })
})

// Audit 2026-12-21, E1: the deadline ran the finalizers but left such a body streaming.
describe("a body that is not an event stream, still open when App.dispose's timeout passes", () => {
  it("ends with an error and cancels its source, so nothing streams on closed services", async () => {
    vi.stubEnv("NODE_ENV", "production")
    const events: Array<string> = []
    const Closing = Layer.effectDiscard(Effect.addFinalizer(() => Effect.sync(() => events.push("finalizer"))))
    const App = Seam.make(Closing, { key: "deadline-body" })
    const GET = App.route(Effect.sync(() =>
      new Response(
        new ReadableStream<Uint8Array>({
          pull: async (controller) => {
            await settle(5)
            controller.enqueue(new TextEncoder().encode("{}\n"))
          },
          cancel: () => void events.push("source cancelled"),
        }),
        { headers: { "content-type": "application/x-ndjson" } },
      )))
    const response = await inRequest({}, () => GET(new Request("http://x/"), context))
    const reader = response.body!.getReader()
    await reader.read()
    await App.dispose({ timeout: "20 millis" })
    expect(events).toEqual(["source cancelled", "finalizer"])
    // An error, not a close, so the client cannot take the cut-short body as complete.
    const drain = async () => {
      for (;;) if ((await reader.read()).done) return "closed"
    }
    await expect(drain()).rejects.toThrow(/shut the app down/)
  })
})

// Audit 2026-12-21, E4 and E5: a response seam cannot send is a fault of the
// route, so it is logged and reported like one, and answers 500.
describe("a route whose response cannot be sent", () => {
  const reporting = (key: string) => {
    const reports: Array<string> = []
    const App = Seam.make(
      Layer.succeed(Seam.ErrorReporter, {
        report: ({ entry, cause }) => Effect.sync(() => void reports.push(`${entry}: ${String(Cause.squash(cause))}`)),
      }),
      { key },
    )
    return { App, reports }
  }

  it("names what the handler returned when it is not a Response", async () => {
    const { App, reports } = reporting("not-a-response")
    const GET = App.route(Effect.succeed({ ok: true } as unknown as Response))
    const response = await inRequest({}, () => GET(new Request("http://x/"), context))
    expect(response.status).toBe(500)
    expect(reports).toHaveLength(1)
    expect(reports[0]).toMatch(/^route: Error: seam: the route returned an object, not a Response/)
    expect(reports[0]).not.toMatch(/locked/)
  })

  it("reports a body that was already read", async () => {
    const { App, reports } = reporting("reported-locked-body")
    const GET = App.route(Effect.succeed(new Response("hi")))
    await (await inRequest({}, () => GET(new Request("http://x/"), context))).text()
    const second = await inRequest({}, () => GET(new Request("http://x/"), context))
    expect(second.status).toBe(500)
    expect(reports).toHaveLength(1)
    expect(reports[0]).toMatch(/already read or locked/)
  })
})
