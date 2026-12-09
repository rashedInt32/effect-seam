// Audit B1: App.route decodes searchParams and the body, answers 400 with
// InvalidInput on a mismatch, and caps the body size.
import { afterEach, describe, expect, it } from "@effect/vitest"
import { Effect, Layer, Schema } from "effect"
import * as Runtime from "../src/internal/runtime.ts"
import { Seam } from "../src/index.ts"
import { inRequest } from "./helpers.ts"

afterEach(() => Runtime.resetAll())

const NewJob = Schema.Struct({ type: Schema.Literals(["email", "sms"]), count: Schema.Int })
const Query = Schema.Struct({ page: Schema.optional(Schema.Int), tag: Schema.optional(Schema.Array(Schema.String)) })
const noParams = { params: Promise.resolve({}) }

const post = (body: BodyInit | null, headers: Record<string, string> = {}, url = "http://x/jobs") =>
  new Request(url, { method: "POST", body, headers, ...(body instanceof ReadableStream ? { duplex: "half" } : {}) })

const json = (value: unknown) => post(JSON.stringify(value), { "content-type": "application/json" })

const setup = (maxBodySize?: number) => {
  const App = Seam.make(Layer.empty)
  return App.route(
    { searchParams: Query, body: NewJob, ...(maxBodySize === undefined ? {} : { maxBodySize }) },
    (_request, { body, searchParams }) => Effect.succeed(Response.json({ body, searchParams })),
  )
}

const call = (handler: (request: Request, context: typeof noParams) => Promise<Response>, request: Request) =>
  inRequest({}, () => handler(request, noParams))

describe("App.route body", () => {
  it("decodes a JSON body", async () => {
    const response = await call(setup(), json({ type: "email", count: 2 }))
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ body: { type: "email", count: 2 }, searchParams: {} })
  })

  it("decodes a form body from strings", async () => {
    const form = new URLSearchParams({ type: "sms", count: "3" })
    const response = await call(setup(), post(form))
    expect(await response.json()).toEqual({ body: { type: "sms", count: 3 }, searchParams: {} })
  })

  it("decodes a multipart body", async () => {
    const form = new FormData()
    form.append("type", "sms")
    form.append("count", "4")
    const response = await call(setup(), post(form))
    expect(await response.json()).toEqual({ body: { type: "sms", count: 4 }, searchParams: {} })
  })

  it("answers 400 with InvalidInput when the body does not match", async () => {
    const response = await call(setup(), json({ type: "fax", count: 2 }))
    expect(response.status).toBe(400)
    const reply = await response.json()
    expect(reply._tag).toBe("InvalidInput")
    expect(reply.issues[0].path).toEqual(["type"])
  })

  it("answers 400 for malformed JSON", async () => {
    const response = await call(setup(), post("{nope", { "content-type": "application/json" }))
    expect(response.status).toBe(400)
    expect((await response.json())._tag).toBe("InvalidInput")
  })

  it("answers 400 for an empty body", async () => {
    const response = await call(setup(), post(null))
    expect(response.status).toBe(400)
  })

  it("answers 415 for a content type it cannot decode", async () => {
    const response = await call(setup(), post("type=sms", { "content-type": "text/plain" }))
    expect(response.status).toBe(415)
  })

  it("answers 413 when the declared length is over the cap, without reading", async () => {
    let pulled = false
    // highWaterMark 0: the stream pulls only when read.
    const stream = new ReadableStream({ pull: () => { pulled = true } }, { highWaterMark: 0 })
    const request = post(stream, { "content-type": "application/json", "content-length": "2000" })
    expect(request.headers.get("content-length")).toBe("2000")
    const response = await call(setup(1000), request)
    expect(response.status).toBe(413)
    expect(pulled).toBe(false)
  })

  it("answers 413 when a body with no length runs over the cap", async () => {
    const chunk = new TextEncoder().encode("x".repeat(600))
    let sent = 0
    const stream = new ReadableStream<Uint8Array>({
      pull: (controller) => {
        sent++
        controller.enqueue(chunk)
      },
    })
    const response = await call(setup(1000), post(stream, { "content-type": "application/json" }))
    expect(response.status).toBe(413)
    expect(sent).toBeLessThan(4)
  })

  it.each([NaN, Infinity, -1, "1mb" as unknown as number])("refuses maxBodySize %s when the route is defined (review B5)", (max) => {
    // Number(process.env.UNSET) is NaN, and NaN > cap is never true, so it used to turn the cap off.
    expect(() => setup(max)).toThrow("seam: maxBodySize must be a finite number of bytes, zero or more")
  })

  it("leaves the body alone when no body schema is declared", async () => {
    const App = Seam.make(Layer.empty)
    const handler = App.route((request: Request) => Effect.promise(() => request.text()).pipe(Effect.map((text) => new Response(text))))
    const response = await call(handler, post("raw"))
    expect(await response.text()).toBe("raw")
  })
})

describe("App.route bodies another site can send without a preflight (review B2)", () => {
  const counted = () => {
    const App = Seam.make(Layer.empty)
    const calls = { n: 0 }
    const handler = App.route({ body: NewJob }, (_request, { body }) => Effect.sync(() => (calls.n++, Response.json(body))))
    return { handler, calls }
  }
  const form = (headers: Record<string, string>) => post(new URLSearchParams({ type: "sms", count: "3" }), headers, "http://app.test/jobs")

  it("answers 415 for a body with no content type, which a no-cors fetch of a Blob sends", async () => {
    const { handler, calls } = counted()
    const blob = post(new Blob([JSON.stringify({ type: "email", count: 1 })]))
    expect(blob.headers.get("content-type")).toBe(null)
    const response = await call(handler, blob)
    expect(response.status).toBe(415)
    expect(calls.n).toBe(0)
  })

  it("answers 403 for a form posted from another origin, and never runs the handler", async () => {
    const { handler, calls } = counted()
    expect((await call(handler, form({ origin: "https://evil.test" }))).status).toBe(403)
    expect((await call(handler, form({ origin: "null" }))).status).toBe(403)
    expect(calls.n).toBe(0)
  })

  it("accepts a form from its own origin, behind a proxy, or with no Origin header", async () => {
    const { handler, calls } = counted()
    expect((await call(handler, form({ origin: "http://app.test" }))).status).toBe(200)
    expect((await call(handler, form({ origin: "https://shop.example", "x-forwarded-host": "shop.example, internal" }))).status)
      .toBe(200)
    expect((await call(handler, form({}))).status).toBe(200)
    expect(calls.n).toBe(3)
  })

  it("leaves JSON alone, since a cross-site JSON post needs a CORS preflight", async () => {
    const { handler } = counted()
    const request = post(JSON.stringify({ type: "email", count: 1 }), { "content-type": "application/json", origin: "https://evil.test" })
    expect((await call(handler, request)).status).toBe(200)
  })
})

describe("App.route searchParams", () => {
  it("decodes the query, with one value filling an array", async () => {
    const request = post(JSON.stringify({ type: "email", count: 1 }), { "content-type": "application/json" }, "http://x/jobs?page=2&tag=a")
    const response = await call(setup(), request)
    expect((await response.json()).searchParams).toEqual({ page: 2, tag: ["a"] })
  })

  it("answers 400 with InvalidInput for a bad query", async () => {
    const App = Seam.make(Layer.empty)
    const handler = App.route({ searchParams: Query }, (_request, { searchParams }) => Effect.succeed(Response.json(searchParams)))
    const response = await call(handler, new Request("http://x/jobs?page=two"))
    expect(response.status).toBe(400)
    const reply = await response.json()
    expect(reply).toMatchObject({ _tag: "InvalidInput", issues: [{ path: ["page"] }] })
  })

  it("is undefined when not declared", async () => {
    const App = Seam.make(Layer.empty)
    const handler = App.route((_request: Request, context: { searchParams?: unknown; body?: unknown }) =>
      Effect.succeed(Response.json({ search: context.searchParams === undefined, body: context.body === undefined })))
    const response = await call(handler, new Request("http://x/jobs?page=2"))
    expect(await response.json()).toEqual({ search: true, body: true })
  })
})
