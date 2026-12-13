/**
 * Regression tests for the pre-release review. Each block names the finding.
 */
import { afterEach, describe, expect, it, vi } from "@effect/vitest"
import { Context, Deferred, Effect, Layer, Logger, Schema, Stream, Tracer } from "effect"
import { HttpRouter, HttpServerResponse } from "effect/http"
import { routeKey } from "../src/internal/api.ts"
import * as Runtime from "../src/internal/runtime.ts"
import { ActionResult, Form, Seam } from "../src/index.ts"
import { cookieDeletes, inRequest } from "./helpers.ts"

class Greeter extends Context.Service<Greeter, { readonly greet: (name: string) => string }>()("hardening/Greeter") {}
const GreeterLive = Layer.succeed(Greeter, Greeter.of({ greet: (name) => `hello ${name}` }))

afterEach(() => Runtime.resetAll())

describe("declared errors with Error's own fields", () => {
  class NotAllowed extends Schema.TaggedError<NotAllowed>()("NotAllowed", { message: Schema.String }) {}

  it("returns an error whose declared field is `message`", async () => {
    const App = Seam.make(GreeterLive)
    const act = App.action({ errors: [NotAllowed] }, Effect.fail(new NotAllowed({ message: "nope" })))
    const result = await inRequest({}, () => act())
    expect(result).toEqual({ _tag: "Failure", error: { _tag: "NotAllowed", message: "nope" } })
  })
})

describe("file uploads", () => {
  it("Form.File decodes a File from a form post", async () => {
    const App = Seam.make(GreeterLive)
    const upload = App.action(
      { input: Schema.Struct({ title: Schema.String, avatar: Form.File }) },
      ({ avatar, title }) => Effect.succeed(`${title}:${avatar.name}:${avatar.size}`),
    )
    const form = new FormData()
    form.append("title", "me")
    form.append("avatar", new File(["hello"], "me.png", { type: "image/png" }))
    const state = await inRequest({}, () => upload(ActionResult.initial, form))
    expect(state).toEqual({ _tag: "Success", value: "me:me.png:5" })
  })
})

describe("issue cap", () => {
  const issuesFor = async (count: number) => {
    const App = Seam.make(GreeterLive)
    const act = App.action({ input: Schema.Struct({ tags: Schema.Array(Schema.String) }) }, () => Effect.void)
    const tags = Array.from({ length: count }, (_, i) => i)
    const result = await inRequest({}, () => act({ tags } as unknown as { tags: ReadonlyArray<string> }))
    return ActionResult.isFailure(result) && ActionResult.isInvalidInput(result.error) ? result.error.issues : []
  }

  it("returns every issue, up to 100, for input of normal size", async () => {
    expect((await issuesFor(50)).length).toBe(50)
    expect((await issuesFor(500)).length).toBe(100)
  })

  // Audit A1: decoding 500k bad items with every issue cost 160 ms and 200 MB per request.
  // Counting checks, not time, so a busy machine cannot fail it.
  it("returns only the first issue for very large input, and stops at it", async () => {
    let checked = 0
    const Tag = Schema.String.check(Schema.makeFilter(() => (checked++, false)))
    const App = Seam.make(GreeterLive)
    const act = App.action({ input: Schema.Struct({ tags: Schema.Array(Tag) }) }, () => Effect.void)
    const result = await inRequest({}, () => act({ tags: Array.from({ length: 500_000 }, String) }))
    const issues = ActionResult.isFailure(result) && ActionResult.isInvalidInput(result.error) ? result.error.issues : []
    expect(issues.length).toBe(1)
    expect(checked).toBe(1)
  })
})

describe("deleteCookie", () => {
  it("passes path and domain through to Next.js", async () => {
    const App = Seam.make(GreeterLive)
    const act = App.action(Seam.deleteCookie("s", { path: "/admin" }))
    await inRequest({ cookies: { s: "1" } }, () => act())
    expect(cookieDeletes.at(-1)).toEqual({ name: "s", path: "/admin" })
  })
})

describe("a failed layer build", () => {
  it("is retried on the next call, in production too", async () => {
    let attempts = 0
    const Flaky = Layer.effect(
      Greeter,
      Effect.suspend(() =>
        ++attempts === 1
          ? Effect.fail("database down")
          : Effect.succeed(Greeter.of({ greet: (name) => `hello ${name}` }))
      ),
    )
    Runtime.install("flaky", Flaky, "production")
    const greet = () =>
      Runtime.withSlot("flaky", (_slot, runtime) =>
        runtime.runPromise(Effect.gen(function*() {
          const greeter = yield* Greeter
          return greeter.greet("again")
        }) as Effect.Effect<string, never, unknown>))
    await expect(greet()).rejects.toBeDefined()
    expect(await greet()).toBe("hello again")
    expect(attempts).toBe(2)
  })
})

describe("disposal", () => {
  it("a finalizer that dies is logged, not an unhandled rejection", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined)
    const unhandled = vi.fn()
    process.on("unhandledRejection", unhandled)
    const Dying = Layer.effectDiscard(Effect.addFinalizer(() => Effect.die("pool.end failed")))
    Runtime.install("dying", Dying, "development")
    await Runtime.withSlot("dying", (_slot, runtime) => runtime.runPromise(Effect.void))
    Runtime.install("dying", Layer.empty, "development")
    await vi.waitFor(() => expect(spy).toHaveBeenCalledWith("seam: disposing the app runtime failed", expect.anything()))
    await new Promise((resolve) => setTimeout(resolve, 10))
    process.off("unhandledRejection", unhandled)
    spy.mockRestore()
    expect(unhandled).not.toHaveBeenCalled()
  })
})

describe("streaming route bodies in dev", () => {
  it("hold the runtime until the body ends", async () => {
    const events: Array<string> = []
    const Tracked = Layer.effect(
      Greeter,
      Effect.gen(function*() {
        yield* Effect.addFinalizer(() => Effect.sync(() => events.push("disposed")))
        return Greeter.of({ greet: (name) => name })
      }),
    )
    const App = Seam.make(Tracked, { key: "stream" })
    const GET = App.route(Effect.gen(function*() {
      yield* Greeter
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode("a"))
          setTimeout(() => {
            controller.enqueue(new TextEncoder().encode("b"))
            controller.close()
          }, 30)
        },
      })
      return new Response(body)
    }))
    const response = await inRequest({}, () => GET(new Request("http://x/"), { params: Promise.resolve({}) }))
    Seam.make(GreeterLive, { key: "stream" })
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(events).toEqual([])
    expect(await response.text()).toBe("ab")
    await vi.waitFor(() => expect(events).toEqual(["disposed"]))
  })

  it("close an event stream on reload, so the browser reconnects to the new runtime (review B7)", async () => {
    const events: Array<string> = []
    const Tracked = Layer.effect(
      Greeter,
      Effect.gen(function*() {
        yield* Effect.addFinalizer(() => Effect.sync(() => events.push("disposed")))
        return Greeter.of({ greet: (name) => name })
      }),
    )
    const App = Seam.make(Tracked, { key: "sse-reload" })
    const Tick = Schema.Struct({ n: Schema.Number })
    const GET = App.route(Effect.gen(function*() {
      yield* Greeter
      const ticks = Stream.concat(Stream.make({ n: 1 }), Stream.never).pipe(
        Stream.ensuring(Effect.sync(() => events.push("unsubscribed"))),
      )
      return yield* Seam.sse(ticks, Tick)
    }))
    const response = await inRequest({}, () => GET(new Request("http://x/"), { params: Promise.resolve({}) }))
    const reader = response.body!.getReader()
    await reader.read()
    Seam.make(GreeterLive, { key: "sse-reload" })
    const end = await Promise.race([
      (async () => {
        for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {}
        return "closed"
      })(),
      new Promise((resolve) => setTimeout(() => resolve("still open"), 1000)),
    ])
    expect(end).toBe("closed")
    await vi.waitFor(() => expect(events).toEqual(["unsubscribed", "disposed"]))
  })

  it("keep a plain stream open on reload", async () => {
    const App = Seam.make(GreeterLive, { key: "plain-reload" })
    const GET = App.route(Effect.succeed(new Response(new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode("a"))
        setTimeout(() => {
          controller.enqueue(new TextEncoder().encode("b"))
          controller.close()
        }, 30)
      },
    }), { headers: { "content-type": "application/octet-stream" } })))
    const response = await inRequest({}, () => GET(new Request("http://x/"), { params: Promise.resolve({}) }))
    Seam.make(GreeterLive, { key: "plain-reload" })
    expect(await response.text()).toBe("ab")
  })
})

describe("an aborted route", () => {
  it("still logs a failure that is not an interruption", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined)
    const App = Seam.make(GreeterLive)
    const GET = App.route(Effect.uninterruptible(Effect.sleep(40).pipe(Effect.andThen(Effect.die("db down")))))
    const controller = new AbortController()
    const pending = inRequest({}, () => GET(new Request("http://x/", { signal: controller.signal }), { params: Promise.resolve({}) }))
    setTimeout(() => controller.abort(), 5)
    const response = await pending
    expect(response.status).toBe(499)
    expect(spy).toHaveBeenCalled()
    spy.mockRestore()
  })

  it("stays quiet for a plain disconnect", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined)
    const App = Seam.make(GreeterLive)
    const GET = App.route(Effect.sleep(5_000).pipe(Effect.as(new Response("late"))))
    const controller = new AbortController()
    const pending = inRequest({}, () => GET(new Request("http://x/", { signal: controller.signal }), { params: Promise.resolve({}) }))
    setTimeout(() => controller.abort(), 5)
    expect((await pending).status).toBe(499)
    expect(spy).not.toHaveBeenCalled()
    spy.mockRestore()
  })
})

describe("finding 9: a routes-only edit in dev", () => {
  const enc = (text: string) => new TextEncoder().encode(text)

  const routesFor = (events: Array<string>, label: string, body?: Stream.Stream<Uint8Array>) =>
    Layer.merge(
      HttpRouter.add("GET", "/*", body ? HttpServerResponse.stream(body) : HttpServerResponse.text(label)),
      Layer.effectDiscard(Effect.gen(function*() {
        events.push(`build ${label}`)
        yield* Effect.addFinalizer(() => Effect.sync(() => events.push(`dispose ${label}`)))
      })),
    )

  // Next passes the catch-all segments as params. These tests mount at /v1/[...path] and /admin/[...path].
  const get = (handler: (request: Request, context: { params: Promise<unknown> }) => Promise<Response>, path: string) =>
    inRequest({}, () => handler(new Request(`http://x${path}`), { params: Promise.resolve({ path: path.split("/").slice(2) }) }))

  it("disposes the old API handler once the new one serves the same path", async () => {
    const events: Array<string> = []
    const App = Seam.make(GreeterLive, { key: "api-edit" })
    const before = App.api(routesFor(events, "a"))
    expect(await (await get(before.GET, "/v1/hello")).text()).toBe("a")
    const after = App.api(routesFor(events, "b"))
    expect(await (await get(after.GET, "/v1/hello")).text()).toBe("b")
    await vi.waitFor(() => expect(events).toEqual(["build a", "build b", "dispose a"]))
  })

  it("keeps two mounts that serve different paths", async () => {
    const events: Array<string> = []
    const App = Seam.make(GreeterLive, { key: "api-two" })
    const one = App.api(routesFor(events, "a"))
    const two = App.api(routesFor(events, "b"))
    await get(one.GET, "/v1/hello")
    await get(two.GET, "/admin/hello")
    await get(one.GET, "/v1/hello")
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(events).toEqual(["build a", "build b"])
  })

  it("never lets an older mount retire a newer one", async () => {
    const events: Array<string> = []
    const App = Seam.make(GreeterLive, { key: "api-order" })
    const older = App.api(routesFor(events, "a"))
    const newer = App.api(routesFor(events, "b"))
    await get(newer.GET, "/v1/hello")
    await get(older.GET, "/v1/hello")
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(events).toEqual(["build b", "build a"])
  })

  it("disposes the old API handler once the new one serves any path of the same route", async () => {
    const events: Array<string> = []
    const App = Seam.make(GreeterLive, { key: "api-dynamic" })
    const before = App.api(routesFor(events, "a"))
    expect(await (await get(before.GET, "/v1/jobs/1")).text()).toBe("a")
    const after = App.api(routesFor(events, "b"))
    expect(await (await get(after.GET, "/v1/jobs/2")).text()).toBe("b")
    await vi.waitFor(() => expect(events).toEqual(["build a", "build b", "dispose a"]))
  })

  it("holds the old handler until its streaming body ends", async () => {
    const events: Array<string> = []
    const gate = Effect.runSync(Deferred.make<void>())
    const body = Stream.make(enc("a")).pipe(Stream.concat(Stream.fromEffect(Deferred.await(gate).pipe(Effect.as(enc("b"))))))
    const App = Seam.make(GreeterLive, { key: "api-stream" })
    const before = App.api(routesFor(events, "a", body))
    const streaming = await get(before.GET, "/v1/hello")
    const after = App.api(routesFor(events, "b"))
    await get(after.GET, "/v1/hello")
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(events).toEqual(["build a", "build b"])
    Effect.runSync(Deferred.succeed(gate, undefined))
    expect(await streaming.text()).toBe("ab")
    await vi.waitFor(() => expect(events).toEqual(["build a", "build b", "dispose a"]))
  })
})

// Audit A2: a routes layer that failed to build stayed failed until restart.
describe("a routes layer that fails to build", () => {
  it("is built again on the next request", async () => {
    let attempts = 0
    const Flaky = Layer.merge(
      HttpRouter.add("GET", "/*", HttpServerResponse.text("ok")),
      Layer.effectDiscard(Effect.suspend(() => {
        attempts++
        return attempts === 1 ? Effect.fail(new Error("redis down")) : Effect.void
      })),
    )
    const App = Seam.make(GreeterLive, { key: "api-flaky" })
    const { GET } = App.api(Flaky)
    const call = () => inRequest({}, () => GET(new Request("http://x/v1/a"), { params: Promise.resolve({ path: ["a"] }) }))
    const first = await call().then((r) => r.status, (e: unknown) => String(e))
    const second = await call().then((r) => r.status, (e: unknown) => String(e))
    expect(first).not.toBe(200)
    expect(second).toBe(200)
    expect(attempts).toBe(2)
  })
})

// Audit A3: Next answers HEAD with the GET handler and never reads the body,
// so the dev body hold never ended and the old runtime was never disposed.
describe("a route body nobody reads", () => {
  const setup = (key: string) => {
    const events: Array<string> = []
    const Tracked = Layer.effect(
      Greeter,
      Effect.gen(function*() {
        yield* Effect.addFinalizer(() => Effect.sync(() => events.push("disposed")))
        return Greeter.of({ greet: (name) => name })
      }),
    )
    const App = Seam.make(Tracked, { key })
    const GET = App.route(Effect.gen(function*() {
      yield* Greeter
      return new Response(new ReadableStream({ start: (c) => c.enqueue(new TextEncoder().encode("a")) }))
    }))
    return { events, GET }
  }

  it("does not hold the runtime for a HEAD request", async () => {
    const { events, GET } = setup("head")
    await inRequest({}, () => GET(new Request("http://x/", { method: "HEAD" }), { params: Promise.resolve({}) }))
    Seam.make(GreeterLive, { key: "head" })
    await vi.waitFor(() => expect(events).toEqual(["disposed"]), { timeout: 500 })
  })

  it("releases the runtime when the client disconnects", async () => {
    const { events, GET } = setup("abort")
    const controller = new AbortController()
    await inRequest({}, () => GET(new Request("http://x/", { signal: controller.signal }), { params: Promise.resolve({}) }))
    Seam.make(GreeterLive, { key: "abort" })
    controller.abort()
    await vi.waitFor(() => expect(events).toEqual(["disposed"]), { timeout: 500 })
  })
})

// Audit A4: Layer.provide hid the app context from the HTTP server's own fibers,
// so the app's tracer and logger never saw the request span or access log.
describe("an API mounted on an app with its own tracer and logger", () => {
  it("records the HTTP server span and access log there", async () => {
    const spans: Array<string> = []
    const logs: Array<string> = []
    const tracer = Tracer.make({
      span(options) {
        const span = new Tracer.NativeSpan(options)
        spans.push(span.name)
        return span
      },
    })
    const Observed = Layer.mergeAll(
      GreeterLive,
      Layer.succeed(Tracer.Tracer, tracer),
      Logger.layer([Logger.make(({ message }) => logs.push(String(message)))]),
    )
    const App = Seam.make(Observed, { key: "api-observed" })
    const { GET } = App.api(HttpRouter.add("GET", "/*", HttpServerResponse.text("ok")))
    const response = await inRequest({}, () => GET(new Request("http://x/v1/hello"), { params: Promise.resolve({ path: ["hello"] }) }))
    expect(await response.text()).toBe("ok")
    expect(spans.some((name) => name.includes("GET"))).toBe(true)
    expect(logs.some((line) => line.includes("Sent HTTP response"))).toBe(true)
  })
})

// Audit A5: a single value for an array field failed with "Expected array" in
// actions, and gave a 404 for `?tag=a` on a page.
describe("a single value for an array field", () => {
  const Tags = Schema.Struct({ tag: Schema.Array(Schema.String), n: Schema.optional(Schema.Array(Schema.Int)) })

  it("decodes from a form post", async () => {
    const App = Seam.make(GreeterLive)
    const save = App.action({ input: Tags }, (input) => Effect.succeed(input))
    const form = new FormData()
    form.append("tag", "a")
    form.append("n", "3")
    const state = await inRequest({}, () => save(ActionResult.initial, form))
    expect(state).toEqual({ _tag: "Success", value: { tag: ["a"], n: [3] } })
  })

  it("decodes from search params", async () => {
    const App = Seam.make(GreeterLive)
    const Page = App.page({ searchParams: Tags }, ({ searchParams }) => Effect.succeed(searchParams.tag.join(",")))
    const html = await inRequest({}, () => Page({ params: Promise.resolve({}), searchParams: Promise.resolve({ tag: "a" }) }))
    expect(html).toBe("a")
  })

  it("still needs an array in plain data", async () => {
    const App = Seam.make(GreeterLive)
    const save = App.action({ input: Tags }, (input) => Effect.succeed(input))
    const state = await inRequest({}, () => save({ tag: "a" } as never))
    expect(state).toMatchObject({ _tag: "Failure", error: { _tag: "InvalidInput" } })
  })
})

describe("routeKey", () => {
  it.each([
    ["/v1/jobs/1", { path: ["jobs", "1"] }, "/v1/[...path]"],
    ["/shop/a%20b/items", { slug: "a b" }, "/shop/[slug]/items"],
    ["/x/x", { a: "x", b: "x" }, "/[a]/[b]"],
    ["/y/z", { a: "y", b: "z" }, "/[a]/[b]"],
    ["/org/settings/v1/a", { org: "settings", rest: ["v1", "a"] }, "/org/[org]/[...rest]"],
    ["/api", { path: undefined }, "/api"],
    ["/api", undefined, "/api"],
  ])("%s with %j is %s", (path, params, key) => {
    expect(routeKey(path, params)).toBe(key)
  })
})

// Audit A7: a params schema that did not match the route gave a silent 404.
describe("a params mismatch in dev", () => {
  const setup = () => {
    const logs: Array<string> = []
    const Observed = Layer.merge(GreeterLive, Logger.layer([Logger.make(({ message }) => logs.push(String(message)))]))
    const App = Seam.make(Observed)
    const Page = App.page(
      { params: Schema.Struct({ id: Schema.Int }), searchParams: Schema.Struct({ tab: Schema.Literals(["log"]) }) },
      () => Effect.succeed("ok"),
    )
    const render = (params: object, searchParams: object) =>
      inRequest({}, () => Page({ params: Promise.resolve(params), searchParams: Promise.resolve(searchParams) }))
        .then(() => "rendered", (error: unknown) => String((error as { digest?: string }).digest ?? error))
    return { logs, render }
  }

  it("logs which params failed, then renders not-found", async () => {
    const { logs, render } = setup()
    expect(await render({ id: "nope" }, { tab: "log" })).toContain("404")
    expect(logs.join("\n")).toMatch(/params[\s\S]*\["id"\]/)
  })

  it("logs which searchParams failed", async () => {
    const { logs, render } = setup()
    expect(await render({ id: "1" }, { tab: "files" })).toContain("404")
    expect(logs.join("\n")).toMatch(/searchParams[\s\S]*\["tab"\]/)
  })

  it("stays quiet in production", async () => {
    vi.stubEnv("NODE_ENV", "production")
    try {
      const { logs, render } = setup()
      expect(await render({ id: "nope" }, {})).toContain("404")
      expect(logs).toEqual([])
    } finally {
      vi.unstubAllEnvs()
    }
  })
})

// Audit A8: layouts dropped parallel-route slots, so `@team` never rendered.
describe("a layout with parallel-route slots", () => {
  it("passes each declared slot to the handler", async () => {
    const App = Seam.make(GreeterLive)
    const Layout = App.layout(
      { slots: ["team", "analytics"] },
      ({ children, team, analytics }) => Effect.succeed(`${String(children)}|${String(team)}|${String(analytics)}`),
    )
    const props = { params: Promise.resolve({}), children: "main", team: "T", analytics: "A" }
    expect(await inRequest({}, () => Layout(props))).toBe("main|T|A")
  })

  it("types slots alongside params", async () => {
    const App = Seam.make(GreeterLive)
    const Layout = App.layout(
      { params: Schema.Struct({ id: Schema.Int }), slots: ["modal"] },
      ({ params, modal }) => Effect.succeed(`${params.id + 1}:${String(modal)}`),
    )
    const props = { params: Promise.resolve({ id: "1" }), children: null, modal: "M" }
    expect(await inRequest({}, () => Layout(props))).toBe("2:M")
  })
})

// Audit A9: pages and layouts awaited params even when no schema asked for
// them, which blocks partial prerendering under Cache Components.
describe("params nobody declared", () => {
  const never = new Promise<never>(() => {})

  it("are not awaited by a page", async () => {
    const App = Seam.make(GreeterLive)
    const Page = App.page((props) => Effect.succeed(`params=${String(props.params)}`))
    expect(await inRequest({}, () => Page({ params: never, searchParams: never }))).toBe("params=undefined")
  })

  it("are not awaited by a layout", async () => {
    const App = Seam.make(GreeterLive)
    const Layout = App.layout(({ children, params }) => Effect.succeed(`${String(children)}:${String(params)}`))
    expect(await inRequest({}, () => Layout({ params: never, children: "main" }))).toBe("main:undefined")
  })
})

describe("an action argument shaped like FormData (review B6)", () => {
  it("is plain input, so it fails decoding instead of crashing and filing a report", async () => {
    const reports: Array<string> = []
    const App = Seam.make(Layer.succeed(Seam.ErrorReporter, {
      report: ({ entry }) => Effect.sync(() => reports.push(entry)),
    }))
    const submit = App.action({ input: Schema.Struct({ name: Schema.String }) }, (input) => Effect.succeed(input.name))
    // React's decodeReply turns $h references into functions, so a client can send this shape.
    const fake = { getAll: () => [], append: () => {}, keys: 1 } as unknown as { name: string }
    const result = await submit(fake)
    expect(result._tag).toBe("Failure")
    expect(reports).toEqual([])
  })
})
