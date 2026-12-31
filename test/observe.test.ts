// Audit B2: a span and log annotations per entry point, traceparent for routes
// and actions, and an ErrorReporter for failures nobody handled.
import { afterEach, describe, expect, it, vi } from "@effect/vitest"
import { Cause, Effect, ErrorReporter as Core, Exit, Fiber, Layer, Logger, Option, References, Schema, SchemaGetter, Tracer } from "effect"
import { HttpRouter } from "effect/http"
import { HttpApi, HttpApiBuilder, HttpApiEndpoint, HttpApiGroup } from "effect/http-api"
import { redirect } from "next/navigation"
import { reportGrace } from "../src/internal/observe.ts"
import * as Runtime from "../src/internal/runtime.ts"
import { ActionResult, Nav, Seam } from "../src/index.ts"
import { inRequest, thrown } from "./helpers.ts"

afterEach(() => Runtime.resetAll())

class Busy extends Schema.TaggedError<Busy>()("Busy", {}) {}
class Broken extends Schema.TaggedError<Broken>()("Broken", {}) {}

const TRACE = "4bf92f3577b34da6a3ce929d0e0e4736"
const PARENT = "00f067aa0ba902b7"

const observed = () => {
  const spans: Array<Tracer.NativeSpan> = []
  const logs: Array<{ message: string; annotations: Record<string, unknown>; cause: string }> = []
  const reports: Array<{ entry: string; cause: string }> = []
  const tracer = Tracer.make({
    span(options) {
      const span = new Tracer.NativeSpan(options)
      spans.push(span)
      return span
    },
  })
  const layer = Layer.mergeAll(
    Layer.succeed(Tracer.Tracer, tracer),
    Logger.layer([Logger.make(({ message, fiber, cause }) => {
      logs.push({
        message: String(message),
        annotations: { ...fiber.getRef(References.CurrentLogAnnotations) },
        cause: String(cause),
      })
    })]),
    Layer.succeed(Seam.ErrorReporter, {
      report: ({ entry, cause }) => Effect.sync(() => reports.push({ entry, cause: String(cause) })),
    }),
  )
  return { spans, logs, reports, App: Seam.make(layer) }
}

const names = (spans: ReadonlyArray<Tracer.NativeSpan>) => spans.map((span) => span.name)

describe("spans", () => {
  it("wrap a route, named by method and route pattern", async () => {
    const { spans, App } = observed()
    const GET = App.route({ params: Schema.Struct({ id: Schema.Int }) }, () => Effect.succeed(new Response("ok")))
    await inRequest({}, () => GET(new Request("http://x/jobs/7"), { params: Promise.resolve({ id: "7" }) }))
    const span = spans.find((s) => s.name === "GET /jobs/[id]")
    expect(span?.kind).toBe("server")
    expect(span?.attributes.get("http.request.method")).toBe("GET")
    expect(span?.attributes.get("url.path")).toBe("/jobs/7")
  })

  it("continue the caller's trace from a valid traceparent", async () => {
    const { spans, App } = observed()
    const GET = App.route(Effect.succeed(new Response("ok")))
    const request = new Request("http://x/a", { headers: { traceparent: `00-${TRACE}-${PARENT}-01` } })
    await inRequest({}, () => GET(request, { params: Promise.resolve({}) }))
    const span = spans.find((s) => s.name === "GET /a")!
    expect(span.traceId).toBe(TRACE)
    expect(Option.getOrUndefined(span.parent)?.spanId).toBe(PARENT)
  })

  it.each([
    ["garbage", "nope"],
    ["an all-zero trace id", `00-${"0".repeat(32)}-${PARENT}-01`],
    ["version ff", `ff-${TRACE}-${PARENT}-01`],
    ["uppercase hex", `00-${TRACE.toUpperCase()}-${PARENT}-01`],
  ])("ignore %s", async (_label, header) => {
    const { spans, App } = observed()
    const GET = App.route(Effect.succeed(new Response("ok")))
    await inRequest({}, () => GET(new Request("http://x/a", { headers: { traceparent: header } }), { params: Promise.resolve({}) }))
    const span = spans.find((s) => s.name === "GET /a")!
    expect(span.traceId).not.toBe(TRACE)
    expect(Option.isNone(span.parent)).toBe(true)
  })

  it("continue an action's trace from its traceparent header", async () => {
    const { spans, App } = observed()
    const act = App.action(Effect.succeed("ok"))
    await inRequest({ headers: { traceparent: `00-${TRACE}-${PARENT}-01` } }, () => act())
    const span = spans.find((s) => s.name === "seam.action")!
    expect(span.traceId).toBe(TRACE)
  })

  it("start a fresh trace for an action called outside a request", async () => {
    const { spans, App } = observed()
    const act = App.action(Effect.succeed("ok"))
    expect(await act()).toEqual(ActionResult.success("ok"))
    expect(names(spans)).toEqual(["seam.action"])
  })

  it("wrap pages, layouts, fn and run", async () => {
    const { spans, App } = observed()
    const Page = App.page(() => Effect.succeed("p"))
    const Layout = App.layout(() => Effect.succeed("l"))
    const fn = App.fn(() => Effect.succeed("f"))
    const fnWithParams = App.fn({ params: Schema.Struct({ id: Schema.String }) }, () => Effect.succeed("m"))
    const Component = App.component(Effect.succeed("c"))
    await inRequest({}, async () => {
      await Page({ params: Promise.resolve({}), searchParams: Promise.resolve({}) })
      await Layout({ params: Promise.resolve({}), children: null })
      await fn()
      await fnWithParams({ params: Promise.resolve({ id: "1" }) })
      await Component({})
      await App.run(Effect.void)
    })
    expect(names(spans)).toEqual(["seam.page", "seam.layout", "seam.fn", "seam.fn", "seam.component", "seam.run"])
  })
})

describe("log annotations", () => {
  it("name the entry point, and the route's method", async () => {
    const { logs, App } = observed()
    const route = App.route(Effect.as(Effect.log("inside"), new Response("ok")))
    await inRequest({}, () => route(new Request("http://x/a"), { params: Promise.resolve({}) }))
    const inside = logs.find((log) => log.message.includes("inside"))!
    expect(inside.annotations).toEqual({ "seam.entry": "route", "http.request.method": "GET" })
  })
})

describe("failures nobody handled", () => {
  it("are logged with their cause and reported, for a route", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {})
    try {
      const { logs, reports, App } = observed()
      const GET = App.route(Effect.fail(new Broken()))
      const response = await inRequest({}, () => GET(new Request("http://x/a"), { params: Promise.resolve({}) }))
      expect(response.status).toBe(500)
      expect(reports).toEqual([{ entry: "route", cause: expect.stringContaining("Broken") }])
      const failed = logs.find((log) => log.message.includes("seam: route failed: GET /a"))!
      expect(failed.cause).toContain("Broken")
      expect(error).not.toHaveBeenCalled()
    } finally {
      error.mockRestore()
    }
  })

  it("are reported for a page, which still throws to Next", async () => {
    const { reports, App } = observed()
    const Page = App.page(() => Effect.fail(new Broken()))
    await thrown(() => inRequest({}, () => Page({ params: Promise.resolve({}), searchParams: Promise.resolve({}) })))
    expect(reports.map((r) => r.entry)).toEqual(["page"])
  })

  it("are reported for an action's undeclared error, not its declared one or bad input", async () => {
    const { reports, App } = observed()
    const declared = App.action({ errors: [Busy] }, Effect.fail(new Busy()))
    const undeclared = App.action({ errors: [Busy] }, Effect.fail(new Broken()) as unknown as Effect.Effect<never, Busy>)
    const strict = App.action({ input: Schema.Struct({ n: Schema.Int }) }, () => Effect.succeed(1))
    await inRequest({}, async () => {
      expect(await declared()).toMatchObject({ _tag: "Failure" })
      expect(await strict({ n: "x" } as never)).toMatchObject({ _tag: "Failure", error: { _tag: "InvalidInput" } })
      await thrown(() => undeclared())
    })
    expect(reports.map((r) => r.entry)).toEqual(["action"])
  })

  it("are not navigation or interruption", async () => {
    const { reports, App } = observed()
    const GET = App.route(Nav.notFound)
    const controller = new AbortController()
    const SLOW = App.route(Effect.never)
    await inRequest({}, async () => {
      expect((await GET(new Request("http://x/a"), { params: Promise.resolve({}) })).status).toBe(404)
      const pending = SLOW(new Request("http://x/a", { signal: controller.signal }), { params: Promise.resolve({}) })
      setTimeout(() => controller.abort(), 5)
      expect((await pending).status).toBe(499)
    })
    expect(reports).toEqual([])
  })

  it("are reported when a navigation shares the cause with a defect (review B4)", async () => {
    const { reports, App } = observed()
    // A cleanup step that dies while the handler navigates, like a failed rollback.
    const dyingCleanup = <A, E>(effect: Effect.Effect<A, E>) =>
      Effect.scoped(Effect.andThen(Effect.addFinalizer(() => Effect.die(new Error("rollback failed"))), effect))
    const GET = App.route(dyingCleanup(Nav.notFound))
    const Page = App.page(dyingCleanup(Nav.redirect("/login")))
    await inRequest({}, async () => {
      expect((await GET(new Request("http://x/a"), { params: Promise.resolve({}) })).status).toBe(404)
      await thrown(() => Page({ params: Promise.resolve({}), searchParams: Promise.resolve({}) }))
    })
    expect(reports.map((r) => r.entry)).toEqual(["route", "page"])
    expect(reports.every((r) => r.cause.includes("rollback failed"))).toBe(true)
  })

  it("are reported when a declared action error fails to encode (review B10)", async () => {
    const { reports, App } = observed()
    const Unsendable = Schema.String.pipe(Schema.decode({
      decode: SchemaGetter.passthrough(),
      encode: SchemaGetter.forbidden(() => "this field cannot cross to the browser"),
    }))
    class Odd extends Schema.TaggedError<Odd>()("Odd", { note: Unsendable }) {}
    const act = App.action({ errors: [Odd] }, Effect.fail(new Odd({ note: "x" })))
    await expect(inRequest({}, () => act())).rejects.toBeDefined()
    expect(reports.map((r) => r.entry)).toEqual(["action"])
  })

  it("are reported when a defect shares the cause with a declared action error (review R2)", async () => {
    const { reports, App } = observed()
    // Two parallel steps: one fails as declared, the other dies.
    const act = App.action({ errors: [Busy] }, Effect.failCause(Cause.combine(Cause.fail(new Busy()), Cause.die(new Error("db down")))))
    await thrown(() => inRequest({}, () => act()))
    expect(reports.map((r) => r.entry)).toEqual(["action"])
  })

  it("end the action span cleanly for a declared error or bad input (review R2)", async () => {
    const { spans, App } = observed()
    const declared = App.action({ errors: [Busy] }, Effect.fail(new Busy()))
    const strict = App.action({ input: Schema.Struct({ n: Schema.Int }) }, () => Effect.succeed(1))
    await declared()
    await strict({ n: "x" } as never)
    const ended = spans.map((span) => span.status._tag === "Ended" && Exit.isSuccess(span.status.exit))
    expect(ended).toEqual([true, true])
  })

  it("survive a reporter that dies", async () => {
    const App = Seam.make(Layer.succeed(Seam.ErrorReporter, { report: () => Effect.die("reporter down") }))
    const GET = App.route(Effect.fail(new Broken()))
    const error = vi.spyOn(console, "error").mockImplementation(() => {})
    try {
      const response = await inRequest({}, () => GET(new Request("http://x/a"), { params: Promise.resolve({}) }))
      expect(response.status).toBe(500)
    } finally {
      error.mockRestore()
    }
  })

  it("leave the action result shape alone", async () => {
    const { App } = observed()
    const act = App.action(Effect.succeed(1))
    expect(await inRequest({}, () => act())).toEqual(ActionResult.success(1))
  })
})

// Audit 2026-12-24: seam waits for the reporter, so one that never ends used to
// hold the response, and App.dispose with it.
describe("a reporter that never finishes", () => {
  const grace = reportGrace.ms
  afterEach(() => {
    reportGrace.ms = grace
  })

  it.each([
    ["one that can be interrupted", Effect.never],
    ["one that cannot", Effect.uninterruptible(Effect.never)],
  ])("is let go after the grace: %s", async (_label, forever) => {
    reportGrace.ms = 20
    const App = Seam.make(Layer.mergeAll(
      Layer.succeed(Seam.ErrorReporter, { report: () => forever }),
      Logger.layer([]),
    ))
    const GET = App.route(Effect.die("boom"))
    const response = await inRequest({}, () => GET(new Request("http://x/a"), { params: Promise.resolve({}) }))
    expect(response.status).toBe(500)
    await App.dispose({ timeout: "20 millis" })
  }, 1000)

  it("does not hold a call that was already interrupted", async () => {
    reportGrace.ms = 20
    let reported = false
    const App = Seam.make(Layer.mergeAll(
      Layer.succeed(Seam.ErrorReporter, { report: () => Effect.andThen(Effect.sync(() => (reported = true)), Effect.never) }),
      Logger.layer([]),
    ))
    const controller = new AbortController()
    const GET = App.route(Effect.onInterrupt(Effect.never, () => Effect.die("cleanup")))
    const pending = GET(new Request("http://x/a", { signal: controller.signal }), { params: Promise.resolve({}) })
    setTimeout(() => controller.abort(), 5)
    expect((await pending).status).toBe(499)
    expect(reported).toBe(true)
  }, 1000)
})

// Audit 2026-12-24: every interruption used to count as a client that left.
describe("a route interrupted while its client still waits", () => {
  const request = () => new Request("http://x/a")
  const params = { params: Promise.resolve({}) }

  it("is logged and reported when nothing outside it did that", async () => {
    const { logs, reports, spans, App } = observed()
    const GET = App.route(Effect.gen(function*() {
      const fiber = yield* Effect.forkChild(Effect.never)
      yield* Fiber.interrupt(fiber)
      return yield* Fiber.join(fiber)
    }))
    expect((await GET(request(), params)).status).toBe(500)
    expect(reports.map((report) => report.entry)).toEqual(["route"])
    expect(logs.some((log) => log.message.includes("seam: route failed"))).toBe(true)
    expect(spans[0]?.status).toMatchObject({ exit: { _tag: "Failure" } })
  })

  it("answers 503, unreported, when App.dispose's timeout cut it off", async () => {
    const { reports, App } = observed()
    const GET = App.route(Effect.never)
    const pending = GET(request(), params)
    await new Promise((resolve) => setTimeout(resolve, 10))
    await App.dispose({ timeout: "10 millis" })
    expect((await pending).status).toBe(503)
    expect(reports).toEqual([])
  })
})

describe("App.api failures (review B9)", () => {
  class Missing extends Schema.TaggedError<Missing>()("Missing", {}, { httpApiStatus: 404 }) {}
  class Group extends HttpApiGroup.make("jobs")
    .add(HttpApiEndpoint.get("boom", "/boom", { success: Schema.String }))
    .add(HttpApiEndpoint.get("missing", "/missing", { success: Schema.String, error: Missing }))
  {}
  class Api extends HttpApi.make("api").add(Group).prefix("/api") {}
  const Routes = HttpApiBuilder.layer(Api).pipe(
    Layer.provide(HttpApiBuilder.group(Api, "jobs", (handlers) =>
      handlers
        .handle("boom", () => Effect.die(new Error("db down")))
        .handle("missing", () => Effect.fail(new Missing())))),
  )

  it("reports a handler defect as entry api, and leaves declared errors alone", async () => {
    const { reports, App } = observed()
    const { GET } = App.api(Routes)
    const call = (path: string) =>
      inRequest({}, () => GET(new Request(`http://x/api${path}`), { params: Promise.resolve({ path: [path.slice(1)] }) }))
    expect((await call("/boom")).status).toBe(500)
    expect((await call("/missing")).status).toBe(404)
    expect(reports.map((r) => r.entry)).toEqual(["api"])
    expect(reports[0]!.cause).toContain("db down")
  })
})

// SPEC D33. Sentry's Effect layer, among others, listens here.
describe("Effect's own ErrorReporter", () => {
  const props = { params: Promise.resolve({}), searchParams: Promise.resolve({}) }
  const call = (App: Seam.App<never>, effect: Effect.Effect<never>) => ({
    page: () => inRequest({}, () => thrown(() => App.page(effect)(props) as Promise<unknown>)),
    action: () => inRequest({}, () => thrown(() => App.action(effect)() as Promise<unknown>)),
    route: () => inRequest({}, () => App.route(effect)(new Request("http://x/a"), { params: Promise.resolve({}) })),
  })
  /** An app with both kinds of reporter. */
  const heard = (extra: Layer.Layer<never> = Layer.empty) => {
    const core: Array<readonly [entry: unknown, message: string]> = []
    const own: Array<string> = []
    const reporter = Core.make(({ error, fiber }) =>
      void core.push([fiber.getRef(References.CurrentLogAnnotations)["seam.entry"], error.message]))
    const App = Seam.make(Layer.mergeAll(
      Core.layer([reporter]),
      Logger.layer([]),
      Layer.succeed(Seam.ErrorReporter, { report: ({ entry }) => Effect.sync(() => own.push(entry)) }),
      extra,
    ))
    return { core, own, App }
  }

  it("hears a page, an action and a route failure once each, with the entry on the fiber", async () => {
    const { core, own, App } = heard()
    const { page, action, route } = call(App, Effect.suspend(() => Effect.die(new Error("db down"))))
    await page()
    await action()
    await route()
    expect(core).toEqual([["page", "db down"], ["action", "db down"], ["route", "db down"]])
    expect(own).toEqual(["page", "action", "route"])
  })

  it("hears an App.api failure once, from Effect's server", async () => {
    const { core, own, App } = heard()
    // Effect skips an Error it has already reported, so only a plain value shows a second report.
    const { GET } = App.api(HttpRouter.add("GET", "/*", Effect.die("db down")))
    const response = await inRequest({}, () => GET(new Request("http://x/a"), { params: Promise.resolve({}) }))
    expect(response.status).toBe(500)
    expect(core.map(([, message]) => message)).toEqual(["db down"])
    expect(own).toEqual(["api"])
  })

  it("never hears a navigation, even beside a real failure", async () => {
    const { core, App } = heard()
    await call(App, Effect.withErrorReporting(Nav.notFound) as Effect.Effect<never>).page()
    expect(core).toEqual([])
    const broken = Effect.suspend(() => Effect.die(new Error("cleanup failed")))
    await call(App, Effect.ensuring(Nav.redirect("/a"), broken) as Effect.Effect<never>).page()
    // Next.js's own redirect(), thrown inside the Effect.
    await call(App, Effect.ensuring(Effect.sync(() => redirect("/b")), broken)).page()
    expect(core.map(([, message]) => message)).toEqual(["cleanup failed", "cleanup failed"])
  })

  it("can throw without changing the answer or silencing Seam.ErrorReporter", async () => {
    const throws = Core.make(() => {
      throw new Error("reporter is broken")
    })
    const { own, App } = heard(Core.layer([throws]))
    const response = await call(App, Effect.die(new Error("db down"))).route()
    expect(response.status).toBe(500)
    expect(own).toEqual(["route"])
  })
})
