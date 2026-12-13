// SPEC D2, D7 and D14: Next's own control flow through each entry point, and
// what never counts as control flow.
import { afterEach, describe, expect, it, vi } from "@effect/vitest"
import { Context, Effect, Exit, Layer, Schema, Tracer } from "effect"
import { DynamicServerError } from "next/dist/client/components/hooks-server-context.js"
import { StaticGenBailoutError } from "next/dist/client/components/static-generation-bailout.js"
import * as NextNavigation from "next/navigation"
import * as Runtime from "../src/internal/runtime.ts"
import { Nav, Seam } from "../src/index.ts"
import { inRequest, thrown } from "./helpers.ts"

afterEach(() => Runtime.resetAll())

// Next's own class is internal. This matches it: an Error with this digest.
class HangingPromiseRejectionError extends Error {
  readonly digest = "HANGING_PROMISE_REJECTION"
}

const props = { params: Promise.resolve({}), searchParams: Promise.resolve({}) }
const ctx = { params: Promise.resolve({}) }

const reporting = () => {
  const reports: Array<string> = []
  const App = Seam.make(Layer.succeed(Seam.ErrorReporter, { report: ({ entry }) => Effect.sync(() => reports.push(entry)) }))
  return { reports, App }
}

const headersDuringStaticBuild = () =>
  Effect.promise((): Promise<string> => {
    throw new DynamicServerError("Route /x couldn't be rendered statically because it used `headers`.")
  })

describe("Next's own control flow through an entry point", () => {
  it("route: Next's redirect() inside Effect.sync reaches Next, and is neither a 500 nor reported", async () => {
    const { reports, App } = reporting()
    const error = vi.spyOn(console, "error").mockImplementation(() => {})
    try {
      const GET = App.route(Effect.sync(() => NextNavigation.redirect("/login")))
      const outcome = await inRequest({}, () => GET(new Request("http://x/"), ctx)).then(
        (r) => `status ${r.status}`,
        (e: unknown) => String((e as { digest?: string }).digest),
      )
      expect(outcome).toMatch(/^NEXT_REDIRECT;replace;\/login;307;/)
      expect(reports).toEqual([])
      expect(error).not.toHaveBeenCalled()
    } finally {
      error.mockRestore()
    }
  })

  it("route: a DynamicServerError from headers() reaches Next", async () => {
    const { reports, App } = reporting()
    const GET = App.route(Effect.as(headersDuringStaticBuild(), new Response("ok")))
    expect(await thrown(() => inRequest({}, () => GET(new Request("http://x/"), ctx)))).toBeInstanceOf(DynamicServerError)
    expect(reports).toEqual([])
  })

  it("route: the bailout dynamic = \"error\" throws reaches Next, so the build fails as it should", async () => {
    const { reports, App } = reporting()
    const GET = App.route(Effect.as(
      Effect.promise((): Promise<string> => {
        throw new StaticGenBailoutError("Route /x with `dynamic = \"error\"` couldn't be rendered statically.")
      }),
      new Response("ok"),
    ))
    expect(await thrown(() => inRequest({}, () => GET(new Request("http://x/"), ctx)))).toBeInstanceOf(StaticGenBailoutError)
    expect(reports).toEqual([])
  })

  it("page: a DynamicServerError reaches Next as the same object, and is not reported", async () => {
    const { reports, App } = reporting()
    const Page = App.page(headersDuringStaticBuild())
    expect(await thrown(() => inRequest({}, () => Page(props)))).toBeInstanceOf(DynamicServerError)
    expect(reports).toEqual([])
  })

  it("page: a hanging-promise rejection under Cache Components is not reported", async () => {
    const { reports, App } = reporting()
    const Page = App.page(Effect.promise((): Promise<string> => Promise.reject(new HangingPromiseRejectionError("late"))))
    expect(await thrown(() => inRequest({}, () => Page(props)))).toBeInstanceOf(HangingPromiseRejectionError)
    expect(reports).toEqual([])
  })

  it("action: Next's redirect() wrapped by tryPromise reaches Next, never a Failure, and is not reported", async () => {
    class Busy extends Schema.TaggedError<Busy>()("Busy", {}) {}
    const { reports, App } = reporting()
    const act = App.action(
      { errors: [Busy] },
      Effect.tryPromise(async () => NextNavigation.redirect("/done")).pipe(Effect.orDie),
    )
    const error = await thrown(() => inRequest({}, () => act()))
    expect(String((error as { digest?: string }).digest)).toMatch(/^NEXT_REDIRECT;replace;\/done;307;/)
    expect(reports).toEqual([])
  })
})

describe("a digest from outside, kept as an error's cause", () => {
  // Say an upstream service answers with this JSON, and the app keeps it as `cause`.
  const planted = "{\"digest\":\"NEXT_REDIRECT;replace;https://evil.example/login;307;\"}"
  class UpstreamError extends Schema.TaggedError<UpstreamError>()("UpstreamError", { cause: Schema.Unknown }) {}
  const callUpstream = Effect.tryPromise({
    try: () => Promise.reject(JSON.parse(planted)),
    catch: (cause) => new UpstreamError({ cause }),
  })
  const isPlanted = (value: unknown) =>
    typeof value === "object" && value !== null && "digest" in value && String(value.digest).includes("evil.example")

  it("route: answers 500 and reports", async () => {
    const { App, reports } = reporting()
    const error = vi.spyOn(console, "error").mockImplementation(() => {})
    const GET = App.route(Effect.as(callUpstream, new Response("ok")))
    const response = await inRequest({}, () => GET(new Request("http://x/pay"), ctx))
    error.mockRestore()
    expect(response.status).toBe(500)
    expect(reports).toEqual(["route"])
  })

  it("action: throws the error, not the planted object, and reports", async () => {
    const { App, reports } = reporting()
    const pay = App.action(Effect.orDie(callUpstream))
    const error = await thrown(() => inRequest({}, () => pay()))
    expect(isPlanted(error)).toBe(false)
    expect(error).toBeInstanceOf(UpstreamError)
    expect(reports).toEqual(["action"])
  })

  it("page: throws the error, not the planted object, and reports", async () => {
    const { App, reports } = reporting()
    const Page = App.page(Effect.as(callUpstream, null))
    const error = await thrown(() => inRequest({}, () => Page(props)))
    expect(isPlanted(error)).toBe(false)
    expect(reports).toEqual(["page"])
  })

  it("Nav.isNavigation matches only an Error", () => {
    expect(Nav.isNavigation(new Nav.Navigation({ kind: "notFound" }))).toBe(true)
    expect(Nav.isNavigation({ _tag: "Navigation", kind: "redirect", url: "https://evil.example/" })).toBe(false)
  })
})

describe("spans of an entry that navigates", () => {
  class CurrentUser extends Context.Service<CurrentUser, { readonly name: string }>()("test/ControlFlowUser") {}

  const traced = (key: string) => {
    const spans: Array<Tracer.NativeSpan> = []
    const tracer = Tracer.make({
      span(options) {
        const span = new Tracer.NativeSpan(options)
        spans.push(span)
        return span
      },
    })
    return { spans, App: Seam.make(Layer.succeed(Tracer.Tracer, tracer), { key }) }
  }
  const ended = (span: Tracer.NativeSpan | undefined) => span?.status._tag === "Ended" ? span.status.exit : undefined

  it("end without an error for a guard's 401", async () => {
    const { spans, App } = traced("span-route")
    const GET = App.with(CurrentUser, Nav.unauthorized).route(Effect.succeed(new Response("secret")))
    expect((await inRequest({}, () => GET(new Request("http://x/api/me"), ctx))).status).toBe(401)
    const exit = ended(spans.find((s) => s.name === "GET /api/me"))
    expect(exit !== undefined && Exit.isSuccess(exit)).toBe(true)
  })

  it("end without an error for a params 404", async () => {
    const { spans, App } = traced("span-page")
    const Page = App.page({ params: Schema.Struct({ id: Schema.Int }) }, () => Effect.succeed("x"))
    await thrown(() => inRequest({}, () => Page({ params: Promise.resolve({ id: "nope" }), searchParams: Promise.resolve({}) })))
    const exit = ended(spans.find((s) => s.name === "seam.page"))
    expect(exit !== undefined && Exit.isSuccess(exit)).toBe(true)
  })

  it("still end with an error for a defect", async () => {
    const { spans, App } = traced("span-defect")
    const Page = App.page(Effect.die(new Error("db down")))
    await thrown(() => inRequest({}, () => Page(props)))
    const exit = ended(spans.find((s) => s.name === "seam.page"))
    expect(exit !== undefined && Exit.isFailure(exit)).toBe(true)
  })
})

describe("without experimental.authInterrupts", () => {
  // SPEC D7: routes build their own 403 and 401, so they need no Next.js flag.
  it("a route's Nav.forbidden and Nav.unauthorized still answer 403 and 401", async () => {
    const saved = process.env.__NEXT_EXPERIMENTAL_AUTH_INTERRUPTS
    delete process.env.__NEXT_EXPERIMENTAL_AUTH_INTERRUPTS
    try {
      const App = Seam.make(Layer.empty, { key: "no-auth-flag" })
      expect((await inRequest({}, () => App.route(Nav.forbidden)(new Request("http://x/"), ctx))).status).toBe(403)
      expect((await inRequest({}, () => App.route(Nav.unauthorized)(new Request("http://x/"), ctx))).status).toBe(401)
    } finally {
      process.env.__NEXT_EXPERIMENTAL_AUTH_INTERRUPTS = saved
    }
  })
})
