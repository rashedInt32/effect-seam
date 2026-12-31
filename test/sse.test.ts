// Audit B9: server-sent events from a Stream and a schema, decoded in the
// browser with the same schema.
import { afterEach, beforeEach, describe, expect, it } from "@effect/vitest"
import { vi } from "vitest"
import { Effect, Layer, Option, PubSub, Schema, type Scope, Stream } from "effect"
import * as Runtime from "../src/internal/runtime.ts"
import { Nav, Seam } from "../src/index.ts"
import { Sse } from "../src/client.ts"
import { inRequest } from "./helpers.ts"

afterEach(() => Runtime.resetAll())

const Job = Schema.Struct({ id: Schema.String, createdAt: Schema.Date })
const job = { id: "j1", createdAt: new Date("2026-12-09T00:00:00.000Z") }
const context = { params: Promise.resolve({}) }
const text = new TextDecoder()

const serve = async <E>(
  events: Stream.Stream<typeof Job.Type, E> | Effect.Effect<Stream.Stream<typeof Job.Type, E>, never, Scope.Scope>,
  layer: Layer.Layer<never> = Layer.empty,
) => {
  const App = Seam.make(layer)
  const GET = App.route(Stream.isStream(events) ? Seam.sse(events, Job) : Seam.sse(events, Job))
  return inRequest({}, () => GET(new Request("http://x/stream"), context))
}

const frames = async (response: Response) => {
  const out: Array<string> = []
  const reader = response.body!.getReader()
  for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) out.push(text.decode(chunk.value))
  return out.join("")
}

describe("Seam.sse", () => {
  it("answers an event stream with one JSON data frame per value", async () => {
    const response = await serve(Stream.make(job, { ...job, id: "j2" }))
    expect(response.headers.get("content-type")).toBe("text/event-stream; charset=utf-8")
    expect(response.headers.get("cache-control")).toBe("no-cache, no-transform")
    expect(await frames(response)).toBe(
      ": connected\n\n" +
        `data: {"id":"j1","createdAt":"2026-12-09T00:00:00.000Z"}\n\n` +
        `data: {"id":"j2","createdAt":"2026-12-09T00:00:00.000Z"}\n\n`,
    )
  })

  it("sends the opening comment only once a subscription has run", async () => {
    const log: Array<string> = []
    const subscribe = Effect.promise(() => new Promise((resolve) => setTimeout(resolve, 10))).pipe(
      Effect.tap(() => Effect.sync(() => log.push("subscribed"))),
      Effect.as(Stream.never),
    )
    const response = await serve(subscribe)
    const reader = response.body!.getReader()
    expect(text.decode((await reader.read()).value)).toBe(": connected\n\n")
    expect(log).toEqual(["subscribed"])
    await reader.cancel()
  })

  it("delivers what a PubSub publishes once the client is connected", async () => {
    const pubsub = await Effect.runPromise(PubSub.unbounded<typeof Job.Type>())
    const log: Array<string> = []
    const subscribe = Effect.map(PubSub.subscribe(pubsub), Stream.fromSubscription).pipe(
      Effect.tap(() => Effect.addFinalizer(() => Effect.sync(() => log.push("unsubscribed")))),
    )
    const response = await serve(subscribe)
    const reader = response.body!.getReader()
    await reader.read()
    await Effect.runPromise(PubSub.publish(pubsub, job))
    expect(text.decode((await reader.read()).value)).toBe(`data: {"id":"j1","createdAt":"2026-12-09T00:00:00.000Z"}\n\n`)
    await reader.cancel()
    await vi.waitFor(() => expect(log).toEqual(["unsubscribed"]))
  })

  it("stops the stream and runs its finalizers when the client leaves", async () => {
    const log: Array<string> = []
    const updates = Stream.never.pipe(Stream.ensuring(Effect.sync(() => log.push("closed"))))
    const response = await serve(updates)
    const reader = response.body!.getReader()
    await reader.read()
    await reader.cancel()
    await vi.waitFor(() => expect(log).toEqual(["closed"]))
  })

  it("reports a failed stream and ends the response cleanly", async () => {
    const reports: Array<string> = []
    const Reporter = Layer.succeed(Seam.ErrorReporter, { report: ({ entry }) => Effect.sync(() => reports.push(entry)) })
    const error = vi.spyOn(console, "error").mockImplementation(() => {})
    try {
      const response = await serve(Stream.make(job).pipe(Stream.concat(Stream.fail("feed down"))), Reporter)
      expect(await frames(response)).toBe(`: connected\n\ndata: {"id":"j1","createdAt":"2026-12-09T00:00:00.000Z"}\n\n`)
      expect(reports).toEqual(["route"])
    } finally {
      error.mockRestore()
    }
  })
})

// Audit 2026-12-24: the response used to start before the subscription ran, so
// a failed one was an empty 200 that the browser kept reconnecting to.
describe("a Seam.sse subscription that fails", () => {
  const open = (
    subscribe: Effect.Effect<Stream.Stream<typeof Job.Type>, unknown, Scope.Scope>,
    signal?: AbortSignal,
  ) => {
    const reports: Array<string> = []
    const App = Seam.make(Layer.succeed(Seam.ErrorReporter, { report: ({ entry }) => Effect.sync(() => reports.push(entry)) }))
    const GET = App.route(Seam.sse(subscribe, Job))
    const request = new Request("http://x/stream", signal === undefined ? {} : { signal })
    return { reports, response: inRequest({}, () => GET(request, context)) }
  }

  it("answers its navigation, and runs its finalizers", async () => {
    const log: Array<string> = []
    const { reports, response } = open(
      Effect.andThen(Effect.addFinalizer(() => Effect.sync(() => log.push("closed"))), Nav.unauthorized),
    )
    expect((await response).status).toBe(401)
    expect(reports).toEqual([])
    await vi.waitFor(() => expect(log).toEqual(["closed"]))
  })

  it("answers 500 for any other failure, reported once", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {})
    try {
      const { reports, response } = open(Effect.fail("feed down"))
      expect((await response).status).toBe(500)
      expect(reports).toEqual(["route"])
    } finally {
      error.mockRestore()
    }
  })

  it("lets the handler catch it, since the failure is in its type", async () => {
    const App = Seam.make(Layer.empty)
    const GET = App.route(
      Seam.sse(Effect.fail("busy" as const) as Effect.Effect<Stream.Stream<typeof Job.Type>, "busy">, Job).pipe(
        Effect.catch((busy: "busy") => Effect.succeed(new Response(busy, { status: 503 }))),
      ),
    )
    expect((await inRequest({}, () => GET(new Request("http://x/stream"), context))).status).toBe(503)
  })

  it("does not hang when the subscription interrupts itself", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {})
    try {
      expect((await open(Effect.interrupt).response).status).toBe(500)
    } finally {
      error.mockRestore()
    }
  })

  it("stops the subscription when the client leaves while it runs", async () => {
    const log: Array<string> = []
    const controller = new AbortController()
    const { response } = open(
      Effect.andThen(Effect.addFinalizer(() => Effect.sync(() => log.push("closed"))), Effect.never),
      controller.signal,
    )
    setTimeout(() => controller.abort(), 10)
    expect((await response).status).toBe(499)
    await vi.waitFor(() => expect(log).toEqual(["closed"]))
  })

  it("keeps a fiber the subscription forks alive for as long as the stream", async () => {
    const { response } = open(Effect.gen(function*() {
      const pubsub = yield* PubSub.unbounded<typeof Job.Type>()
      const events = yield* PubSub.subscribe(pubsub)
      yield* Effect.forkChild(Effect.andThen(Effect.sleep(30), PubSub.publish(pubsub, job)))
      return Stream.fromSubscription(events)
    }))
    const reader = (await response).body!.getReader()
    await reader.read()
    expect(text.decode((await reader.read()).value)).toContain("data: ")
    await reader.cancel()
  })
})

it("Seam.sse keeps every Set-Cookie header it is given", async () => {
  const App = Seam.make(Layer.empty)
  const headers = new Headers([["Set-Cookie", "a=1"], ["Set-Cookie", "b=2"], ["Cache-Control", "no-store"]])
  const GET = App.route(Seam.sse(Stream.make(job), Job, { headers }))
  const response = await inRequest({}, () => GET(new Request("http://x/stream"), context))
  expect(response.headers.getSetCookie()).toEqual(["a=1", "b=2"])
  expect(response.headers.get("cache-control")).toBe("no-store")
  await response.body!.cancel()
})

// SPEC D27: a proxy drops a connection that stays silent past its idle timeout.
describe("Seam.sse keep-alive", () => {
  const beats = (body: string) => body.split("\n\n").filter((frame) => frame === ": keep-alive").length
  /** Reads for `ms`, or until `enough` says so. */
  const read = async (response: Response, ms: number, enough: (body: string) => boolean = () => false) => {
    const out: Array<string> = []
    const reader = response.body!.getReader()
    const done = new Promise<"done">((resolve) => setTimeout(() => resolve("done"), ms))
    for (;;) {
      const chunk = await Promise.race([reader.read(), done])
      if (chunk === "done" || chunk.done) break
      out.push(text.decode(chunk.value))
      if (enough(out.join(""))) break
    }
    await reader.cancel()
    return out.join("")
  }
  const serveWith = (events: Stream.Stream<typeof Job.Type>, options: Seam.SseOptions) => {
    const App = Seam.make(Layer.empty)
    const GET = App.route(Seam.sse(events, Job, options))
    return inRequest({}, () => GET(new Request("http://x/stream"), context))
  }

  it("sends a comment frame each interval while the stream is quiet", async () => {
    const response = await serveWith(Stream.never, { keepAlive: "20 millis" })
    const started = performance.now()
    const body = await read(response, 2_000, (soFar) => beats(soFar) >= 3)
    expect(body.startsWith(": connected\n\n")).toBe(true)
    expect(beats(body)).toBe(3)
    expect(performance.now() - started).toBeGreaterThan(40)
  })

  it("sends no comment at all with keepAlive false (SPEC D38)", async () => {
    expect(await read(await serveWith(Stream.never, { keepAlive: false }), 60)).toBe("")
  })

  it("defaults to 15 seconds, so a short stream has none", async () => {
    expect(beats(await frames(await serveWith(Stream.make(job), {})))).toBe(0)
  })

  it("ends with the stream, and keeps every event", async () => {
    const slow = Stream.make(job, job).pipe(Stream.mapEffect((value) => Effect.as(Effect.sleep(30), value)))
    const body = await frames(await serveWith(slow, { keepAlive: "10 millis" }))
    expect(body.split("\n\n").filter((frame) => frame.startsWith("data: "))).toHaveLength(2)
    expect(beats(body)).toBeGreaterThanOrEqual(2)
  })

  it("throws for an interval it cannot read", () => {
    const App = Seam.make(Layer.empty)
    expect(() => App.route(Seam.sse(Stream.never, Job, { keepAlive: 15 as never }))).toThrow(/keepAlive must be a duration/)
    expect(() => Seam.sse(Stream.never, Job, { keepAlive: "0 seconds" })).toThrow(/keepAlive must be a duration above zero/)
  })
})

describe("Sse.decoder", () => {
  it("decodes what Seam.sse sent, with the same schema", async () => {
    const response = await serve(Stream.make(job))
    const data = (await frames(response)).split("\n").find((line) => line.startsWith("data: "))!.slice(6)
    expect(Sse.decoder(Job)(data)).toEqual(Option.some(job))
    expect(Sse.decoder(Job)("{\"id\":1}")).toEqual(Option.none())
    expect(Sse.decoder(Job)("not json")).toEqual(Option.none())
  })
})

describe("Sse.listen", () => {
  class FakeEventSource {
    static last: FakeEventSource | undefined
    static opened = 0
    readyState = 0
    onopen: (() => void) | null = null
    onmessage: ((event: { data: string }) => void) | null = null
    onerror: ((event: unknown) => void) | null = null
    closed = false
    constructor(readonly url: string, readonly init?: { withCredentials?: boolean }) {
      FakeEventSource.last = this
      FakeEventSource.opened++
    }
    /** What a browser does on an answer other than 200: it closes the source for good. */
    refuse() {
      this.readyState = 2
      this.onerror!({ type: "error" })
    }
    close() {
      this.closed = true
    }
  }

  it("calls back with each decoded value, skips bad ones, and closes", () => {
    vi.stubGlobal("EventSource", FakeEventSource)
    try {
      const seen: Array<typeof Job.Type> = []
      const invalid: Array<string> = []
      const stop = Sse.listen("/api/jobs/stream", Job, (value) => seen.push(value), { onInvalid: (data) => invalid.push(data) })
      const source = FakeEventSource.last!
      expect(source.url).toBe("/api/jobs/stream")
      source.onmessage!({ data: `{"id":"j1","createdAt":"2026-12-09T00:00:00.000Z"}` })
      source.onmessage!({ data: "nope" })
      expect(seen).toEqual([job])
      expect(invalid).toEqual(["nope"])
      stop()
      expect(source.closed).toBe(true)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it("calls onError when the connection drops", () => {
    vi.stubGlobal("EventSource", FakeEventSource)
    try {
      const errors: Array<unknown> = []
      Sse.listen("/api/jobs/stream", Job, () => {}, { onError: (event) => errors.push(event) })
      const event = { type: "error" }
      FakeEventSource.last!.onerror!(event)
      expect(errors).toEqual([event])
    } finally {
      vi.unstubAllGlobals()
    }
  })

  describe("after the browser gives up, as it does on a 503", () => {
    beforeEach(() => {
      vi.useFakeTimers()
      // The longest wait each step can have.
      vi.spyOn(Math, "random").mockReturnValue(1)
      vi.stubGlobal("EventSource", FakeEventSource)
      FakeEventSource.opened = 0
    })
    afterEach(() => {
      vi.useRealTimers()
      vi.restoreAllMocks()
      vi.unstubAllGlobals()
    })

    it("opens a new source, and passes its values on", () => {
      const seen: Array<typeof Job.Type> = []
      const errors: Array<unknown> = []
      const stop = Sse.listen("/api/jobs/stream", Job, (value) => seen.push(value), {
        withCredentials: true,
        onError: (event) => errors.push(event),
      })
      FakeEventSource.last!.refuse()
      expect(errors).toHaveLength(1)
      expect(FakeEventSource.opened).toBe(1)
      vi.advanceTimersByTime(1_000)
      expect(FakeEventSource.opened).toBe(2)
      expect(FakeEventSource.last).toMatchObject({ url: "/api/jobs/stream", init: { withCredentials: true } })
      FakeEventSource.last!.onmessage!({ data: `{"id":"j1","createdAt":"2026-12-09T00:00:00.000Z"}` })
      expect(seen).toEqual([job])
      stop()
      expect(FakeEventSource.last!.closed).toBe(true)
    })

    it("waits twice as long after each failed try, up to 30 seconds, and starts over once connected", () => {
      const stop = Sse.listen("/api/jobs/stream", Job, () => {})
      const waitAfterRefusal = () => {
        const before = FakeEventSource.opened
        FakeEventSource.last!.refuse()
        let seconds = 0
        while (FakeEventSource.opened === before && seconds < 100) {
          vi.advanceTimersByTime(1_000)
          seconds++
        }
        return seconds
      }
      expect(Array.from({ length: 7 }, waitAfterRefusal)).toEqual([1, 2, 4, 8, 16, 30, 30])
      FakeEventSource.last!.onopen!()
      expect(waitAfterRefusal()).toBe(1)
      stop()
    })

    it("spreads the tries of many clients over half of each wait", () => {
      vi.mocked(Math.random).mockReturnValue(0)
      const stop = Sse.listen("/api/jobs/stream", Job, () => {})
      FakeEventSource.last!.refuse()
      vi.advanceTimersByTime(499)
      expect(FakeEventSource.opened).toBe(1)
      vi.advanceTimersByTime(1)
      expect(FakeEventSource.opened).toBe(2)
      stop()
    })

    it("leaves a dropped connection to the browser, which reconnects it", () => {
      const stop = Sse.listen("/api/jobs/stream", Job, () => {})
      FakeEventSource.last!.onerror!({ type: "error" })
      vi.advanceTimersByTime(60_000)
      expect(FakeEventSource.opened).toBe(1)
      stop()
    })

    it("stays closed once stopped, from outside or inside onError", () => {
      const outside = Sse.listen("/api/jobs/stream", Job, () => {})
      FakeEventSource.last!.refuse()
      outside()
      const inside: () => void = Sse.listen("/api/jobs/stream", Job, () => {}, { onError: () => inside() })
      FakeEventSource.last!.refuse()
      vi.advanceTimersByTime(60_000)
      expect(FakeEventSource.opened).toBe(2)
    })
  })
})
