// Audit B1: App.route decodes searchParams and the body, answers 400 with
// InvalidInput on a mismatch, and caps the body size.
import { afterEach, describe, expect, it } from "@effect/vitest"
import { Effect, Layer, Schema } from "effect"
import * as Runtime from "../src/internal/runtime.ts"
import { Seam } from "../src/index.ts"
import * as Body from "../src/internal/body.ts"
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

  it("refuses maxBodySize without body, which would cap nothing", () => {
    const App = Seam.make(Layer.empty)
    const handler = Effect.succeed(new Response())
    expect(() => App.route({ maxBodySize: 1024 }, handler)).toThrow("seam: maxBodySize needs a body schema")
    // An unset env var asks for no cap, so it stays allowed.
    expect(() => App.route({ maxBodySize: undefined }, handler)).not.toThrow()
    expect(() => App.route({ maxBodySize: 1024, body: Schema.String }, handler)).not.toThrow()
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

describe("hostile input (audit 2026-12-13)", () => {
  it("answers 400, and reports nothing, for a body that ends early", async () => {
    const reports: Array<unknown> = []
    const App = Seam.make(Layer.succeed(Seam.ErrorReporter, { report: (r) => Effect.sync(() => void reports.push(r)) }))
    const POST = App.route({ body: NewJob }, () => Effect.succeed(new Response("ok")))
    let sent = false
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (sent) return controller.error(new TypeError("terminated: other side closed"))
        sent = true
        controller.enqueue(new TextEncoder().encode("{\"type\":"))
      },
    })
    const response = await inRequest({}, () => POST(post(body, { "content-type": "application/json" }), noParams))
    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({
      _tag: "InvalidInput",
      issues: [{ message: "The request body ended early", path: [] }],
    })
    expect(reports).toEqual([])
  })

  it("answers 499, and reports nothing, when the client left mid-upload", async () => {
    const reports: Array<unknown> = []
    const App = Seam.make(Layer.succeed(Seam.ErrorReporter, { report: (r) => Effect.sync(() => void reports.push(r)) }))
    const POST = App.route({ body: NewJob }, () => Effect.succeed(new Response("ok")))
    const controller = new AbortController()
    let sent = false
    const body = new ReadableStream<Uint8Array>({
      pull(stream) {
        if (sent) {
          controller.abort()
          return stream.error(new TypeError("terminated: other side closed"))
        }
        sent = true
        stream.enqueue(new TextEncoder().encode("{\"type\":"))
      },
    })
    const request = new Request("http://x/jobs", {
      method: "POST",
      body,
      duplex: "half",
      headers: { "content-type": "application/json" },
      signal: controller.signal,
    } as RequestInit)
    const response = await inRequest({}, () => POST(request, noParams))
    expect(response.status).toBe(499)
    expect(reports).toEqual([])
  })

  it("refuses a form field nested past 32 levels before decoding it", async () => {
    let decoded = 0
    const Counted = Schema.String.check(Schema.makeFilter(() => (decoded++, true)))
    const App = Seam.make(Layer.empty)
    const POST = App.route({ body: Schema.Struct({ email: Counted, message: Schema.String }) }, () =>
      Effect.succeed(new Response("ok")))
    const form = new URLSearchParams({ email: "a@b.c", [`message${"[x]".repeat(100_000)}`]: "hi" })
    const started = performance.now()
    const response = await inRequest({}, () =>
      POST(post(form.toString(), { "content-type": "application/x-www-form-urlencoded" }), noParams))
    expect(response.status).toBe(400)
    const { issues } = await response.json() as { issues: Array<{ message: string; path: Array<string> }> }
    expect(issues).toEqual([{
      message: "Expected a form field nested at most 32 levels deep",
      path: [`message${"[x]".repeat(32)}`.slice(0, 64)],
    }])
    expect(decoded).toBe(0)
    expect(performance.now() - started).toBeLessThan(1000)
  })

  it("still decodes a form field nested 32 levels deep", async () => {
    type Tree = { readonly x?: Tree | undefined; readonly v?: string | undefined }
    const Tree: Schema.Codec<Tree> = Schema.Struct({
      x: Schema.optional(Schema.suspend(() => Tree)),
      v: Schema.optional(Schema.String),
    })
    const App = Seam.make(Layer.empty)
    const POST = App.route({ body: Schema.Struct({ t: Tree }) }, (_, { body }) => Effect.succeed(Response.json(body)))
    const key = `t${"[x]".repeat(31)}[v]`
    const response = await inRequest({}, () =>
      POST(post(new URLSearchParams({ [key]: "deep" }).toString(), { "content-type": "application/x-www-form-urlencoded" }), noParams))
    expect(response.status).toBe(200)
  })

  it("reads a query of many distinct keys in linear time, keeping repeats and __proto__", async () => {
    const record = Body.searchRecord("http://x/?a=1&b=2&a=3&__proto__=p")
    expect(record).toEqual(Object.fromEntries([["a", ["1", "3"]], ["b", "2"], ["__proto__", "p"]]))
    expect(Object.getPrototypeOf(record)).toBe(Object.prototype)
    const url = `http://x/?${Array.from({ length: 60_000 }, (_, i) => `k${i}=`).join("&")}`
    const started = performance.now()
    expect(Object.keys(Body.searchRecord(url))).toHaveLength(60_000)
    // Linear takes tens of milliseconds for this, and quadratic many seconds, so a slow machine fits between.
    expect(performance.now() - started).toBeLessThan(2_000)
  })
})

// Audit 2026-12-21, E3. The abuse case: a schema that recurses, and a body
// nested deep enough to overflow the stack while it decodes.
describe("a body nested too deep for a recursive schema", () => {
  interface Tree extends ReadonlyArray<Tree> {}
  const Tree: Schema.Codec<Tree, Tree> = Schema.Array(Schema.suspend((): Schema.Codec<Tree, Tree> => Tree))
  const nested = (depth: number) => "[".repeat(depth) + "]".repeat(depth)

  const setupTree = () => {
    const reports: Array<unknown> = []
    const App = Seam.make(Layer.succeed(Seam.ErrorReporter, { report: (r) => Effect.sync(() => void reports.push(r)) }))
    const POST = App.route({ body: Tree }, () => Effect.succeed(new Response("ok")))
    return { POST, reports }
  }

  it("answers 400 with InvalidInput, and reports nothing", async () => {
    const { POST, reports } = setupTree()
    const response = await call(POST, post(nested(100_000), { "content-type": "application/json" }))
    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({
      _tag: "InvalidInput",
      issues: [{ message: "The input is nested too deep", path: [] }],
    })
    expect(reports).toEqual([])
  })

  it("still decodes a body nested 64 levels deep", async () => {
    const { POST, reports } = setupTree()
    const response = await call(POST, post(nested(64), { "content-type": "application/json" }))
    expect(response.status).toBe(200)
    expect(reports).toEqual([])
  })

  it("an action answers InvalidInput for it too", async () => {
    const App = Seam.make(Layer.empty)
    const save = App.action({ input: Tree }, () => Effect.succeed("ok"))
    const result = await inRequest({}, () => save(JSON.parse(nested(100_000)) as Tree))
    expect(result).toEqual({
      _tag: "Failure",
      error: { _tag: "InvalidInput", issues: [{ message: "The input is nested too deep", path: [] }] },
    })
  })
})
