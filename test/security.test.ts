/**
 * Security properties found sound in the 2026-12-13 audit, kept as regression tests.
 */
import { afterEach, describe, expect, it, vi } from "@effect/vitest"
import { Duration, Effect, Layer, Schema, Stream } from "effect"
import { HttpApi, HttpApiBuilder, HttpApiEndpoint, HttpApiGroup } from "effect/http-api"
import * as Runtime from "../src/internal/runtime.ts"
import { ActionResult, Seam } from "../src/index.ts"
import { inRequest, thrown } from "./helpers.ts"

afterEach(() => {
  Runtime.resetAll()
  vi.unstubAllEnvs()
})

const noParams = { params: Promise.resolve({}) }
const post = (body: BodyInit, headers: Record<string, string>, url = "http://app.test/r") =>
  new Request(url, { method: "POST", body, headers })

describe("prototype keys stay plain data", () => {
  it("JSON body, query and form keys named __proto__ or constructor", async () => {
    const App = Seam.make(Layer.empty)
    const seen: Array<any> = []
    const route = App.route(
      { body: Schema.Record(Schema.String, Schema.Unknown), searchParams: Schema.Record(Schema.String, Schema.String) },
      (_r, { body, searchParams }) => Effect.sync(() => (seen.push(body, searchParams), new Response("ok"))),
    )
    await inRequest({}, () =>
      route(post('{"__proto__":{"isAdmin":true}}', { "content-type": "application/json" }, "http://app.test/r?__proto__=1"), noParams))
    const [body, query] = seen
    expect(body.isAdmin).toBeUndefined()
    expect(Object.getPrototypeOf(body)).toBe(Object.prototype)
    expect(Object.getPrototypeOf(query)).toBe(Object.prototype)

    const act = App.action({ input: Schema.Struct({ user: Schema.Record(Schema.String, Schema.String) }) }, (i) => Effect.succeed(i))
    const form = new FormData()
    form.append("user[__proto__][isAdmin]", "true")
    form.append("constructor[prototype][isAdmin]", "true")
    await inRequest({}, () => act(ActionResult.initial, form))
    expect(({} as any).isAdmin).toBeUndefined()
  })
})

describe("what reaches the client", () => {
  it("issue messages do not echo the submitted value", async () => {
    const App = Seam.make(Layer.empty)
    const act = App.action({ input: Schema.Struct({ password: Schema.String.check(Schema.isMinLength(12)) }) }, () => Effect.void)
    const result = await inRequest({}, () => act({ password: "hunter2-secret" .slice(0, 7) }))
    expect(JSON.stringify(result)).not.toContain("hunter2")
  })

  it("a declared error sends only its declared fields, and output strips extra keys", async () => {
    class Denied extends Schema.TaggedError<Denied>()("Denied", { reason: Schema.String }) {}
    const App = Seam.make(Layer.empty)
    const leaky = { _tag: "Denied", reason: "no", sql: "SELECT 1", stack: "at x" } as unknown as Denied
    expect(await inRequest({}, () => App.action({ errors: [Denied] }, Effect.fail(leaky))())).toEqual({
      _tag: "Failure",
      error: { _tag: "Denied", reason: "no" },
    })
    const out = App.action({ output: Schema.Struct({ id: Schema.String }) }, Effect.succeed({ id: "1", passwordHash: "x" } as never))
    expect(await inRequest({}, () => out())).toEqual({ _tag: "Success", value: { id: "1" } })
  })

  it("production route and API defects answer a bare 500", async () => {
    vi.stubEnv("NODE_ENV", "production")
    const App = Seam.make(Layer.empty, { key: "sound-prod" })
    const route = App.route(Effect.die(new Error("db at 10.0.0.5")))
    const res = await inRequest({}, () => route(new Request("http://app.test/r"), noParams))
    expect([res.status, await res.text()]).toEqual([500, "Internal Server Error"])

    const Api = HttpApi.make("a").add(HttpApiGroup.make("g").add(HttpApiEndpoint.get("boom", "/boom", { success: Schema.String })))
    const Handlers = HttpApiBuilder.group(Api, "g", (h) => h.handle("boom", () => Effect.die(new Error("db at 10.0.0.5"))))
    const { GET } = App.api(HttpApiBuilder.layer(Api).pipe(Layer.provide(Handlers)))
    const api = await inRequest({}, () => GET(new Request("http://app.test/boom"), { params: Promise.resolve({ path: ["boom"] }) }))
    expect([api.status, await api.text()]).toEqual([500, ""])
  })

  it("an action defect rethrows the original error, for Next to hide behind a digest", async () => {
    const App = Seam.make(Layer.empty)
    const error = await thrown(() => inRequest({}, () => App.action(Effect.die(new Error("db")))()))
    expect(error).toBeInstanceOf(Error)
  })
})

describe("framing and headers", () => {
  it("SSE data cannot inject fields: newlines are JSON-escaped", async () => {
    const App = Seam.make(Layer.empty)
    const route = App.route(Seam.sse(Stream.make("a\n\nevent: admin\r\nid: 9\rretry: 1"), Schema.String))
    const text = await (await inRequest({}, () => route(new Request("http://app.test/s"), noParams))).text()
    expect(text).toBe(': connected\n\ndata: "a\\n\\nevent: admin\\r\\nid: 9\\rretry: 1"\n\n')
  })

  it("cacheControl emits only numbers and fixed tokens", () => {
    expect(Seam.cacheControl({ visibility: "public", maxAge: Duration.nanos(10n ** 40n) })).toBe("public, max-age=2147483648")
    expect(() => Seam.cacheControl({ visibility: "public", maxAge: "1 minute\r\nSet-Cookie: a=1" as never })).toThrow()
  })

  it("cross-site simple bodies are refused before the handler", async () => {
    const App = Seam.make(Layer.empty)
    let runs = 0
    const route = App.route({ body: Schema.Struct({ a: Schema.String }) }, () => Effect.sync(() => (runs++, new Response("ok"))))
    const send = (headers: Record<string, string>) =>
      inRequest({}, async () => (await route(post("a=1", headers), noParams)).status)
    expect(await send({ "content-type": "text/plain", origin: "https://evil.test" })).toBe(415)
    expect(await send({ "content-type": "application/x-www-form-urlencoded; charset=utf-8", origin: "https://evil.test" })).toBe(403)
    expect(await send({ "content-type": "Multipart/Form-Data; boundary=x", origin: "https://evil.test" })).toBe(403)
    expect(runs).toBe(0)
  })
})
