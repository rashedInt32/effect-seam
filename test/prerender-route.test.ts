// Under Cache Components, `next build` prerenders a GET route that reads no
// request data. Next hands the handler a proxied request and counts
// `request.url` and `request.headers` as request data, so a read there makes
// the route dynamic. seam's own span must not make one.
import { AsyncLocalStorage } from "node:async_hooks"
import { createRequire } from "node:module"
import { afterEach, describe, expect, it } from "@effect/vitest"
import { vi } from "vitest"
import { Effect, Layer, Option, Tracer } from "effect"
import * as Runtime from "../src/internal/runtime.ts"
import { Seam } from "../src/index.ts"
import { inRequest } from "./helpers.ts"

afterEach(() => {
  vi.unstubAllEnvs()
  return Runtime.resetAll()
})

const context = { params: Promise.resolve({}) }

// Next keeps its work-unit store on globalThis under this key. Outside its
// server it holds a stub, so put a real store there, as Next's server does.
const nextVersion = (createRequire(import.meta.url)("next/package.json") as { readonly version: string }).version
const workUnitKey = Symbol.for(`@next/work-unit-async-storage@${nextVersion}`)
const workUnits = new AsyncLocalStorage<{ readonly type: string }>()
// Imports load first, and seam's imports load Next's store, so this checks Next's own key.
const registeredByNext = Object.getOwnPropertySymbols(globalThis).includes(workUnitKey)
;(globalThis as Record<symbol, unknown>)[workUnitKey] = workUnits
const TRACE = "0af7651916cd43dd8448eb211c80319c"
const PARENT = "b7ad6b7169203331"

/** The request reads Next.js counts as request data, as its prerender proxy does. */
const REQUEST_DATA = new Set(["url", "headers", "cookies", "body", "json", "text", "formData", "arrayBuffer", "blob"])
const URL_DATA = new Set(["search", "searchParams", "url", "href", "toJSON", "toString", "origin"])

/** A NextRequest-like request that records each read of request data. */
const proxied = (url: string, headers: Record<string, string> = {}) => {
  const reads: Array<string> = []
  const record = <T extends object>(target: T, data: Set<string>, prefix: string): T =>
    new Proxy(target, {
      get(t, prop) {
        if (typeof prop === "string" && data.has(prop)) reads.push(`${prefix}.${prop}`)
        const value: unknown = Reflect.get(t, prop, t)
        return typeof value === "function" ? value.bind(t) : value
      },
    })
  const nextUrl = record(new URL(url), URL_DATA, "nextUrl")
  const request = record(Object.assign(new Request(url, { headers }), { nextUrl }), REQUEST_DATA, "request")
  return { request, reads }
}

const traced = () => {
  const spans: Array<Tracer.NativeSpan> = []
  const tracer = Tracer.make({
    span: (options) => {
      const span = new Tracer.NativeSpan(options)
      spans.push(span)
      return span
    },
  })
  return { spans, layer: Layer.succeed(Tracer.Tracer, tracer) }
}

describe("a traced GET route that reads no request data", () => {
  it("reads none for its span while next build prerenders", async () => {
    vi.stubEnv("NEXT_PHASE", "phase-production-build")
    const { spans, layer } = traced()
    const App = Seam.make(layer, { key: "prerender-traced" })
    const GET = App.route(Effect.sync(() => new Response("ok")))
    const { request, reads } = proxied("http://localhost/api/traced")
    const response = await inRequest({}, () => GET(request, context))
    expect(await response.text()).toBe("ok")
    expect(reads).toEqual([])
    expect(spans.map((span) => [span.name, span.attributes.get("url.path")])).toEqual([["GET /api/traced", "/api/traced"]])
  })

  it("looks under the key Next.js keeps its work-unit store at", () => {
    expect(registeredByNext).toBe(true)
  })

  it.each(["prerender", "prerender-legacy"])(
    "reads none for its span while next start regenerates it, in a %s store",
    async (type) => {
      const { layer } = traced()
      const App = Seam.make(layer, { key: `regenerate-${type}` })
      const GET = App.route(Effect.sync(() => new Response("ok")))
      const { request, reads } = proxied("http://localhost/api/traced", { traceparent: `00-${TRACE}-${PARENT}-01` })
      await workUnits.run({ type }, () => inRequest({}, () => GET(request, context)))
      expect(reads).toEqual([])
    },
  )

  it("still continues the caller's trace at request time", async () => {
    const { spans, layer } = traced()
    const App = Seam.make(layer, { key: "request-traced" })
    const GET = App.route(Effect.sync(() => new Response("ok")))
    const { request } = proxied("http://localhost/api/traced", { traceparent: `00-${TRACE}-${PARENT}-01` })
    await inRequest({}, () => GET(request, context))
    expect(spans[0]?.traceId).toBe(TRACE)
    expect(Option.getOrUndefined(spans[0]!.parent)?.spanId).toBe(PARENT)
  })
})
