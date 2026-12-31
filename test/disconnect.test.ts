// SPEC D35: a client that leaves must not stop a route between two writes. A
// Next.js handler runs to its end, so seam's does too, unless it only reads.
import { afterEach, describe, expect, it, vi } from "@effect/vitest"
import { Data, Deferred, Effect, Layer, Schema } from "effect"
import * as Runtime from "../src/internal/runtime.ts"
import { type TestRequest, testRequests } from "../src/internal/testStore.ts"
import { Seam } from "../src/index.ts"
import { inRequest } from "./helpers.ts"

afterEach(() => {
  vi.restoreAllMocks()
  return Runtime.resetAll()
})

const context = { params: Promise.resolve({}) }

/** A route that writes twice. The client leaves during the first write. */
const twoWrites = (options?: Seam.RouteOptions) => {
  const reports: Array<string> = []
  const App = Seam.make(Layer.succeed(Seam.ErrorReporter, { report: ({ entry }) => Effect.sync(() => reports.push(entry)) }))
  const client = new AbortController()
  const writes: Array<string> = []
  const ended = Deferred.makeUnsafe<void>()
  const handler = Effect.gen(function*() {
    yield* Effect.promise(async () => {
      writes.push("vote")
      client.abort()
      await new Promise((resolve) => setTimeout(resolve, 10))
    })
    writes.push("counter")
    return new Response("saved")
  }).pipe(Effect.ensuring(Deferred.succeed(ended, undefined)))
  const route = options === undefined ? App.route(handler) : App.route(options, () => handler)
  const call = async (method: string) => {
    const response = await inRequest({}, () => route(new Request("http://x/a", { method, signal: client.signal }), context))
    await Effect.runPromise(Deferred.await(ended))
    return { status: response.status, writes, reports }
  }
  return { App, client, call }
}

describe("a client that leaves", () => {
  it.each(["POST", "PUT", "PATCH", "DELETE"])("does not stop a %s", async (method) => {
    expect(await twoWrites().call(method)).toEqual({ status: 200, writes: ["vote", "counter"], reports: [] })
  })

  it.each(["GET", "HEAD"])("stops a %s", async (method) => {
    expect(await twoWrites().call(method)).toEqual({ status: 499, writes: ["vote"], reports: [] })
  })

  it("stops any method with onDisconnect: interrupt, and none with finish", async () => {
    expect((await twoWrites({ onDisconnect: "interrupt" }).call("POST")).writes).toEqual(["vote"])
    expect((await twoWrites({ onDisconnect: "finish" }).call("GET")).writes).toEqual(["vote", "counter"])
  })

  it("does not stop a POST it left before it began", async () => {
    const { App } = twoWrites()
    let ran = false
    const POST = App.route(Effect.sync(() => {
      ran = true
      return new Response("saved")
    }))
    await inRequest({}, () => POST(new Request("http://x/a", { method: "POST", signal: AbortSignal.abort() }), context))
    expect(ran).toBe(true)
  })

  it("does not hide that the rest of a POST failed", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    const reports: Array<string> = []
    const App = Seam.make(Layer.succeed(Seam.ErrorReporter, { report: ({ entry }) => Effect.sync(() => reports.push(entry)) }))
    const client = new AbortController()
    const POST = App.route(Effect.andThen(Effect.sync(() => client.abort()), Effect.die(new Error("db down"))))
    await inRequest({}, () => POST(new Request("http://x/a", { method: "POST", signal: client.signal }), context))
    expect(reports).toEqual(["route"])
  })
})

/** What Node gives whoever reads the body of a request whose client is gone. */
const cutOff = () => Object.assign(new Error("aborted"), { code: "ECONNRESET" })

class BadUpload extends Data.TaggedError("BadUpload")<{ readonly cause: unknown }> {}

describe("an upload the client breaks off, when the handler reads the body itself", () => {
  /** The client sends half a body, then the connection ends with `error`. */
  const upload = async (read: (request: Request) => Effect.Effect<unknown, unknown>, options: { left: boolean; error?: unknown }) => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {})
    const reports: Array<string> = []
    const App = Seam.make(Layer.succeed(Seam.ErrorReporter, { report: ({ entry }) => Effect.sync(() => reports.push(entry)) }))
    const client = new AbortController()
    const body = new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode("{\"type\":"))
        setTimeout(() => {
          controller.error(options.error ?? cutOff())
          if (options.left) client.abort()
        }, 5)
      },
    })
    const POST = App.route((request) => Effect.as(read(request), new Response("saved")))
    const init = { method: "POST", body, duplex: "half", signal: client.signal, headers: { "content-type": "application/json" } }
    const response = await inRequest({}, () => POST(new Request("http://x/a", init as RequestInit), context))
    return { status: response.status, reports, logged: logged.mock.calls.length }
  }
  const quiet = { status: 499, reports: [], logged: 0 }
  const fault = { status: 500, reports: ["route"], logged: 1 }

  it.each<[string, (request: Request) => Effect.Effect<unknown, unknown>]>([
    ["request.json()", (request) => Effect.promise(() => request.json())],
    ["request.text() through tryPromise", (request) => Effect.tryPromise(() => request.text())],
    ["an error of the app's own around it", (request) =>
      Effect.tryPromise({ try: () => request.arrayBuffer(), catch: (cause) => new BadUpload({ cause }) })],
    ["two reads at once", (request) => {
      const copy = request.clone()
      return Effect.all([Effect.promise(() => request.text()), Effect.promise(() => copy.text())], { concurrency: "unbounded" })
    }],
  ])("answers a quiet 499 for %s", async (_name, read) => {
    expect(await upload(read, { left: true })).toEqual(quiet)
  })

  it("still reports it while the client is there", async () => {
    expect(await upload((request) => Effect.promise(() => request.json()), { left: false })).toEqual(fault)
  })

  it("still reports another failure once the client has left", async () => {
    const dbDown = (request: Request) => Effect.andThen(Effect.exit(Effect.promise(() => request.json())), Effect.die(new Error("db down")))
    expect(await upload(dbDown, { left: true })).toEqual(fault)
  })

  it("still reports a database's lost connection, which has the same code", async () => {
    const reset = Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" })
    expect(await upload((request) => Effect.promise(() => request.json()), { left: true, error: reset })).toEqual(fault)
  })

  it("still reports an upstream that broke off, which fails with the same error", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {})
    const client = new AbortController()
    const POST = Seam.make(Layer.empty).route((request) =>
      Effect.gen(function*() {
        yield* Effect.promise(() => request.text())
        client.abort()
        return yield* Effect.die(cutOff())
      }))
    const response = await POST(new Request("http://x/a", { method: "POST", body: "{}", signal: client.signal }), context)
    expect([response.status, logged.mock.calls.length]).toEqual([500, 1])
  })

  it("does not run on a body Next.js dropped, because the client left before the route began", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {})
    const saved: Array<string> = []
    const App = Seam.make(Layer.empty)
    const save = App.route((request) =>
      Effect.promise(() => request.text()).pipe(Effect.map((text) => {
        saved.push(text)
        return new Response("saved")
      })))
    const decoded = App.route({ body: Schema.UndefinedOr(Schema.String) }, (_request, { body }) => Effect.sync(() => {
      saved.push(String(body))
      return new Response("saved")
    }))
    for (const headers of [{ "content-length": "9" }, { "transfer-encoding": "chunked" }]) {
      for (const POST of [save, decoded]) {
        const response = await POST(new Request("http://x/a", { method: "POST", headers, signal: AbortSignal.abort() }), context)
        expect(response.status).toBe(499)
      }
    }
    expect([saved, logged.mock.calls.length]).toEqual([[], 0])
  })

  it("still reports a fault beside it", async () => {
    const both = (request: Request) => Effect.all([
      Effect.promise(() => request.json()),
      Effect.andThen(Effect.promise(() => new Promise((resolve) => setTimeout(resolve, 5))), Effect.die(new Error("db down"))).pipe(Effect.uninterruptible),
    ], { concurrency: "unbounded" })
    expect(await upload(both, { left: true })).toEqual(fault)
  })
})

describe("a cookie for a client that has left", () => {
  /** Next.js refuses a cookie write once the connection closed and `after` work was scheduled. The fake request refuses in that phase too. */
  const save = async (left: boolean, write: Effect.Effect<void, never, Seam.CookieWriter>) => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    const client = new AbortController()
    const writes: Array<string> = []
    const App = Seam.make(Layer.empty)
    const fake: TestRequest = { headers: new Headers(), jar: new Map(), cache: [], after: [], kind: "act", phase: "call" }
    const POST = App.route(Effect.gen(function*() {
      writes.push("vote")
      fake.phase = "after"
      if (left) client.abort()
      yield* write
      writes.push("counter")
      return new Response("saved")
    }))
    const response = await testRequests.run(fake, () => POST(new Request("http://x/a", { method: "POST", signal: client.signal }), context))
    return { status: response.status, writes }
  }

  it.each([["setCookie", Seam.setCookie("a", "1")], ["deleteCookie", Seam.deleteCookie("a")]])(
    "%s does not stop a POST between two writes",
    async (_name, write) => {
      expect(await save(true, write)).toEqual({ status: 200, writes: ["vote", "counter"] })
      expect(await save(false, write)).toEqual({ status: 500, writes: ["vote"] })
    },
  )
})

it("App.dispose's timeout still stops a POST", async () => {
  const App = Seam.make(Layer.empty)
  let cleaned = false
  const POST = App.route(Effect.never.pipe(Effect.onInterrupt(() => Effect.sync(() => (cleaned = true)))))
  const pending = inRequest({}, () => POST(new Request("http://x/a", { method: "POST" }), context))
  await new Promise((resolve) => setTimeout(resolve, 10))
  await App.dispose({ timeout: "10 millis" })
  expect([(await pending).status, cleaned]).toEqual([503, true])
})

describe("a route export called as its handler allows", () => {
  it("runs with no arguments, and with a request alone", async () => {
    const App = Seam.make(Layer.empty)
    const GET = App.route(Effect.sync(() => new Response("ok")))
    const echo = App.route((request) => Effect.sync(() => new Response(new URL(request.url).pathname)))
    expect(await (await inRequest({}, () => GET())).text()).toBe("ok")
    expect(await (await inRequest({}, () => echo(new Request("http://x/a")))).text()).toBe("/a")
  })
})
