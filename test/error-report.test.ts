// SPEC D37: a report says which request failed, for routes, what they stream,
// their after work, and App.api.
import { afterEach, expect, it, vi } from "@effect/vitest"
import { Effect, Layer, Schema, Stream } from "effect"
import { HttpRouter } from "effect/http"
import * as Runtime from "../src/internal/runtime.ts"
import { SeamTest } from "../src/testing.ts"
import { Seam } from "../src/index.ts"
import { inRequest } from "./helpers.ts"
import { routeRegisteredByNext, servedRoutes } from "./work-units.ts"

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  return Runtime.resetAll()
})

const setup = () => {
  vi.spyOn(console, "error").mockImplementation(() => {})
  const reports: Array<Seam.ErrorReport> = []
  return { reports, App: Seam.make(Layer.succeed(Seam.ErrorReporter, { report: (report) => Effect.sync(() => reports.push(report)) })) }
}
const at = (reports: ReadonlyArray<Seam.ErrorReport>) => reports.map(({ entry, request, route }) => [entry, request?.url, route])
const request = () => new Request("http://x/api/jobs/7", { method: "POST" })
const context = { params: Promise.resolve({ id: "7" }) }

it("a route's report holds its request and pattern", async () => {
  const { App, reports } = setup()
  const failing = request()
  await inRequest({}, () => App.route(Effect.die("boom"))(failing, context))
  expect(at(reports)).toEqual([["route", "http://x/api/jobs/7", "/api/jobs/[id]"]])
  expect(reports[0]?.request).toBe(failing)
})

it("so does a stream that fails later, and after work", async () => {
  const { App, reports } = setup()
  const Live = App.route(Seam.sse(Stream.die("late"), Schema.String))
  await (await inRequest({}, () => Live(request(), context))).text()
  await SeamTest.route(App.route(Effect.as(Seam.after(Effect.die("after")), new Response())), request(), { params: { id: "7" } })
  expect(at(reports)).toEqual([["route", "http://x/api/jobs/7", "/api/jobs/[id]"], ["after", "http://x/api/jobs/7", "/api/jobs/[id]"]])
})

it("App.api gives the request and Next's pattern", async () => {
  const { App, reports } = setup()
  const { POST } = App.api(HttpRouter.add("POST", "/api/jobs/:id", Effect.die("boom")))
  await inRequest({}, () => POST(request(), { params: Promise.resolve({ path: ["jobs", "7"] }) }))
  expect(at(reports)).toEqual([["api", "http://x/api/jobs/7", "/api/[...path]"]])
})

it("takes the pattern from Next.js when it can, where the path alone misleads", async () => {
  const { App, reports } = setup()
  expect(routeRegisteredByNext).toBe(true)
  const failing = App.route(Effect.die("boom"))
  const { GET } = App.api(HttpRouter.add("GET", "/*", Effect.die("boom")))
  const org = () => new Request("http://x/api/settings/settings")
  await servedRoutes.run({ route: "/api/[org]/settings" }, () => inRequest({}, () => failing(org(), { params: Promise.resolve({ org: "settings" }) })))
  await servedRoutes.run({ route: "/api/[[...path]]" }, () => inRequest({}, () => GET(org(), { params: Promise.resolve({}) })))
  expect(reports.map(({ route }) => route)).toEqual(["/api/[org]/settings", "/api/[[...path]]"])
})

it("App.api still reports when Next.js's params reject", async () => {
  vi.stubEnv("NODE_ENV", "production")
  const { App, reports } = setup()
  const { POST } = App.api(HttpRouter.add("POST", "/api/jobs/:id", Effect.die("boom")))
  const params = Promise.reject(new Error("no params"))
  params.catch(() => {})
  await inRequest({}, () => POST(request(), { params })).catch(() => undefined)
  expect(reports.map(({ entry }) => entry)).toEqual(["api"])
})

it("a page has neither", async () => {
  const { App, reports } = setup()
  await inRequest({}, () => App.page(Effect.die("boom"))({} as never)).catch(() => undefined)
  expect(at(reports)).toEqual([["page", undefined, undefined]])
})
