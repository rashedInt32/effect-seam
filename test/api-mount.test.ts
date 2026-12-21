// SPEC D5 and D14: App.api's body cap, what it reports, shared layers, and disposal.
import { afterEach, describe, expect, it } from "@effect/vitest"
import { vi } from "vitest"
import { ByteSize, Context, Effect, Layer, Logger, Ref, Schema } from "effect"
import { HttpIncomingMessage, HttpRouter, HttpServerResponse } from "effect/http"
import { HttpApi, HttpApiBuilder, HttpApiEndpoint, HttpApiGroup } from "effect/http-api"
import * as Runtime from "../src/internal/runtime.ts"
import { Seam } from "../src/index.ts"
import { inRequest, requestStore } from "./helpers.ts"

afterEach(() => Runtime.resetAll())

const MiB = 1024 * 1024

class Group extends HttpApiGroup.make("jobs")
  .add(HttpApiEndpoint.get("slow", "/slow", { success: Schema.String }))
  .add(HttpApiEndpoint.get("boom", "/boom", { success: Schema.String }))
  .add(HttpApiEndpoint.post("create", "/create", { payload: Schema.Struct({ s: Schema.String }), success: Schema.Number }))
{}
class Api extends HttpApi.make("api").add(Group).prefix("/api") {}
const Handlers = HttpApiBuilder.group(Api, "jobs", (handlers) =>
  handlers
    .handle("slow", () => Effect.as(Effect.sleep(5_000), "late"))
    .handle("boom", () => Effect.die(new Error("db down")))
    .handle("create", ({ payload }) => Effect.succeed(payload.s.length)))
const Routes = HttpApiBuilder.layer(Api).pipe(Layer.provide(Handlers))

const setup = (key: string, appLayer: Layer.Layer<never> = Layer.empty, routes = Routes) => {
  const reports: Array<string> = []
  const lines: Array<string> = []
  const Reporter = Layer.succeed(Seam.ErrorReporter, {
    report: ({ entry, cause }) => Effect.sync(() => reports.push(`${entry}: ${String(cause).split("\n")[0]}`)),
  })
  const Capture = Logger.layer([Logger.make(({ logLevel }) => lines.push(logLevel))])
  const App = Seam.make(Layer.mergeAll(Reporter, Capture, appLayer), { key })
  const { GET, POST } = App.api(routes)
  const call = (handler: typeof GET, path: string, init?: RequestInit) =>
    inRequest({}, () =>
      handler(new Request(`http://x/api${path}`, init), { params: Promise.resolve({ path: path.slice(1).split("/") }) }))
  return { App, reports, lines, GET, POST, call }
}

const post = (bytes: number): RequestInit => ({
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ s: "x".repeat(bytes) }),
})

describe("the App.api body cap", () => {
  it("answers 413 past 1 MiB, having read about that much", async () => {
    const { POST, call } = setup("api-cap")
    let pulled = 0
    const chunk = new Uint8Array(64 * 1024).fill(0x20)
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode("{\"s\":\"x\""))
      },
      pull(controller) {
        if (pulled >= 16 * MiB) {
          controller.enqueue(new TextEncoder().encode("}"))
          controller.close()
          return
        }
        pulled += chunk.byteLength
        controller.enqueue(chunk)
      },
    })
    const init = { method: "POST", body, headers: { "content-type": "application/json" }, duplex: "half" }
    const response = await call(POST, "/create", init as RequestInit)
    expect(response.status).toBe(413)
    expect(Math.round(pulled / MiB)).toBe(1)
  })

  it("takes a body under the cap", async () => {
    const { POST, call } = setup("api-under-cap")
    expect(await (await call(POST, "/create", post(1000))).text()).toBe("1000")
  })

  it("lets the routes layer raise it with MaxBodySize", async () => {
    const raised = Routes.pipe(Layer.provide(Layer.succeed(HttpIncomingMessage.MaxBodySize, ByteSize.megabytes(8))))
    const { POST, call } = setup("api-raised", Layer.empty, raised)
    expect((await call(POST, "/create", post(2 * MiB))).status).toBe(200)
  })

  it("lets the app layer raise it with MaxBodySize", async () => {
    const { POST, call } = setup("api-raised-app", Layer.succeed(HttpIncomingMessage.MaxBodySize, ByteSize.megabytes(8)))
    expect((await call(POST, "/create", post(2 * MiB))).status).toBe(200)
  })
})

describe("what App.api reports", () => {
  it("leaves a 404 for a path the API does not serve alone", async () => {
    const { reports, GET, call } = setup("api-404")
    expect((await call(GET, "/wp-login.php")).status).toBe(404)
    expect(reports).toEqual([])
  })

  it("leaves a payload the API's schema rejects alone", async () => {
    const { reports, POST, call } = setup("api-400")
    const response = await call(POST, "/create", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ s: 1 }),
    })
    expect(response.status).toBe(400)
    expect(reports).toEqual([])
  })

  it("leaves a client that left alone", async () => {
    const { reports, GET, call } = setup("api-abort")
    const controller = new AbortController()
    const pending = call(GET, "/slow", { signal: controller.signal })
    setTimeout(() => controller.abort(), 20)
    expect((await pending).status).toBe(499)
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(reports).toEqual([])
  })

  it("reports a defect without the response the server sent, and logs it at Error", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined)
    const { reports, lines, GET, call } = setup("api-500")
    expect((await call(GET, "/boom")).status).toBe(500)
    error.mockRestore()
    expect(reports).toEqual(["api: Cause([Die(Error: db down)])"])
    expect(lines).toContain("Error")
  })
})

class Notes extends Context.Service<Notes, {
  readonly list: Effect.Effect<ReadonlyArray<string>>
  readonly add: (text: string) => Effect.Effect<void>
}>()("test/ApiMountNotes") {}

describe("an app layer the routes layer provides again", () => {
  it("is the one the runtime built, not a second copy", async () => {
    let builds = 0
    const NotesLive = Layer.effect(
      Notes,
      Effect.gen(function*() {
        builds++
        const notes = yield* Ref.make<ReadonlyArray<string>>([])
        return Notes.of({ list: Ref.get(notes), add: (text) => Ref.update(notes, (all) => [...all, text]) })
      }),
    )
    class Count extends HttpApiGroup.make("notes").add(HttpApiEndpoint.get("count", "/count", { success: Schema.Number })) {}
    class NotesApi extends HttpApi.make("notes").add(Count).prefix("/api") {}
    const routes = HttpApiBuilder.layer(NotesApi).pipe(
      Layer.provide(HttpApiBuilder.group(NotesApi, "notes", Effect.fnUntraced(function*(handlers) {
        const notes = yield* Notes
        return handlers.handle("count", () => Effect.map(notes.list, (all) => all.length))
      }))),
      Layer.provide(NotesLive),
    )
    const App = Seam.make(NotesLive, { key: "api-shared" })
    const { GET } = App.api(routes)
    await App.run(Effect.flatMap(Notes, (notes) => notes.add("from a page")))
    const count = await inRequest({}, () =>
      GET(new Request("http://x/api/count"), { params: Promise.resolve({ path: ["count"] }) }))
    expect(await count.text()).toBe("1")
    expect(builds).toBe(1)
  })

  it("leaves two mounts with routers of their own", async () => {
    const App = Seam.make(Layer.empty, { key: "api-two-mounts" })
    const a = App.api(HttpRouter.add("GET", "/*", HttpServerResponse.text("a")))
    const b = App.api(HttpRouter.add("GET", "/*", HttpServerResponse.text("b")))
    const get = (handler: typeof a.GET, path: string) =>
      inRequest({}, () => handler(new Request(`http://x${path}`), { params: Promise.resolve({ path: [path.slice(1)] }) }))
    expect(await (await get(a.GET, "/a")).text()).toBe("a")
    expect(await (await get(b.GET, "/b")).text()).toBe("b")
  })
})

describe("a mount a dev edit retires", () => {
  it("logs a routes-layer finalizer that dies, instead of leaving an unhandled rejection", async () => {
    const unhandled: Array<unknown> = []
    const onUnhandled = (reason: unknown) => void unhandled.push(reason)
    const listeners = process.listeners("unhandledRejection")
    process.removeAllListeners("unhandledRejection")
    process.on("unhandledRejection", onUnhandled)
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined)
    const routes = (label: string, dies: boolean) =>
      Layer.merge(
        HttpRouter.add("GET", "/*", HttpServerResponse.text(label)),
        Layer.effectDiscard(Effect.addFinalizer(() => dies ? Effect.die(`${label}: pool.end failed`) : Effect.void)),
      )
    const get = (handler: (request: Request, context: { params: Promise<unknown> }) => Promise<Response>) =>
      inRequest({}, () => handler(new Request("http://x/v1/hello"), { params: Promise.resolve({ path: ["hello"] }) }))
    try {
      const App = Seam.make(Layer.empty, { key: "api-dispose" })
      expect(await (await get(App.api(routes("a", true)).GET)).text()).toBe("a")
      expect(await (await get(App.api(routes("b", false)).GET)).text()).toBe("b")
      await new Promise((resolve) => setTimeout(resolve, 50))
      expect(error).toHaveBeenCalledWith("seam: disposing an App.api mount failed", expect.anything())
    } finally {
      process.off("unhandledRejection", onUnhandled)
      for (const listener of listeners) process.on("unhandledRejection", listener)
      error.mockRestore()
    }
    expect(unhandled).toEqual([])
  })
})

// Audit 2026-12-21, SPEC D26: the first request to a mount builds its routes layer.
describe("the async context an App.api mount builds its routes layer in", () => {
  it("is the one Seam.make ran in, so the layer's fiber never reads the first request's stores", async () => {
    const seen: Array<string | undefined> = []
    const Background = Layer.effectDiscard(
      Effect.sync(() => seen.push(requestStore.getStore()?.headers.get("x-id") ?? undefined)).pipe(
        Effect.andThen(Effect.sleep(5)),
        Effect.forever,
        Effect.forkScoped,
      ),
    )
    const App = Seam.make(Layer.empty, { key: "api-outside" })
    const { GET } = App.api(Layer.merge(HttpRouter.add("GET", "/*", HttpServerResponse.text("ok")), Background))
    const response = await inRequest({ headers: { "x-id": "first" } }, () =>
      GET(new Request("http://x/api/a"), { params: Promise.resolve({ path: ["a"] }) }))
    expect(await response.text()).toBe("ok")
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(seen.length).toBeGreaterThan(2)
    expect(new Set(seen)).toEqual(new Set([undefined]))
  })
})
