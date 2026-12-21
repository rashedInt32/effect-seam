// Audit B9: server-sent events from a Stream and a schema, decoded in the
// browser with the same schema.
import { afterEach, describe, expect, it } from "@effect/vitest"
import { vi } from "vitest"
import { Effect, Layer, Option, PubSub, Schema, type Scope, Stream } from "effect"
import * as Runtime from "../src/internal/runtime.ts"
import { Seam } from "../src/index.ts"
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

// SPEC D27: a proxy drops a connection that stays silent past its idle timeout.
describe("Seam.sse keep-alive", () => {
  const beats = (body: string) => body.split("\n\n").filter((frame) => frame === ": keep-alive").length
  const read = async (response: Response, ms: number) => {
    const out: Array<string> = []
    const reader = response.body!.getReader()
    const done = new Promise<"done">((resolve) => setTimeout(() => resolve("done"), ms))
    for (;;) {
      const chunk = await Promise.race([reader.read(), done])
      if (chunk === "done" || chunk.done) break
      out.push(text.decode(chunk.value))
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
    const body = await read(await serveWith(Stream.never, { keepAlive: "20 millis" }), 110)
    expect(body.startsWith(": connected\n\n")).toBe(true)
    expect(beats(body)).toBeGreaterThanOrEqual(3)
    expect(beats(body)).toBeLessThanOrEqual(6)
  })

  it("sends none with keepAlive false", async () => {
    expect(await read(await serveWith(Stream.never, { keepAlive: false }), 60)).toBe(": connected\n\n")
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
    onmessage: ((event: { data: string }) => void) | null = null
    onerror: ((event: unknown) => void) | null = null
    closed = false
    constructor(readonly url: string, readonly init?: { withCredentials?: boolean }) {
      FakeEventSource.last = this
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
})
