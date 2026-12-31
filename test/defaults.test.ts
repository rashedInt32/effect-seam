// SPEC D29: Effect's own reads of the clock and of random numbers must not look
// like page output to Next.js. Next flags `Date.now()` and `Math.random()` by
// looking in its work-unit store, so these tests record whether that store was
// visible at each read.
import { afterEach, describe, expect, it } from "@effect/vitest"
import { vi } from "vitest"
import { Clock, Context, DateTime, Effect, Fiber, FiberSet, Layer, Logger, References, Tracer } from "effect"
import { FetchHttpClient, HttpClient } from "effect/http"
import { TestClock } from "effect/testing"
import { receivers } from "../src/internal/logSpan.ts"
import * as Runtime from "../src/internal/runtime.ts"
import { Seam } from "../src/index.ts"
import { inRequest, nextIo } from "./helpers.ts"
import { type WorkUnit, workUnits } from "./work-units.ts"

afterEach(() => {
  vi.restoreAllMocks()
  nextIo.answer = () => Promise.resolve()
  return Runtime.resetAll()
})

const props = { params: Promise.resolve({}), searchParams: Promise.resolve({}) }

/** The kinds of render in which Next.js flags a clock read. */
const watching: ReadonlyArray<WorkUnit> = [
  { type: "prerender" },
  { type: "prerender-runtime" },
  // next dev, and next start while it renders the shell in stages.
  { type: "request", stagedRendering: {} },
]

/** Records the work unit Next.js would see at each `Date.now()`. */
const dateReads = () => {
  const now = Date.now
  const seen: Array<WorkUnit | undefined> = []
  vi.spyOn(Date, "now").mockImplementation(() => {
    seen.push(workUnits.getStore())
    return now()
  })
  return seen
}

/** The same for each `Math.random()`. */
const randomReads = () => {
  const random = Math.random
  const seen: Array<WorkUnit | undefined> = []
  vi.spyOn(Math, "random").mockImplementation(() => {
    seen.push(workUnits.getStore())
    return random()
  })
  return seen
}

/** A tracer that keeps its spans. `context` stands for the hook an OpenTelemetry tracer brings. */
const recorder = () => {
  const spans: Array<Tracer.NativeSpan> = []
  const primitives: Array<unknown> = []
  const tracer = Tracer.make({
    span: (options) => {
      const span = new Tracer.NativeSpan(options)
      spans.push(span)
      return span
    },
    context: (primitive, fiber) => {
      primitives.push(primitive)
      return primitive["~effect/Effect/evaluate"](fiber)
    },
  })
  return { spans, primitives, layer: Layer.succeed(Tracer.Tracer, tracer) }
}

const page = <A>(key: string, effect: Effect.Effect<A>, layer: Layer.Layer<never> = Layer.empty) =>
  Seam.make(layer, { key }).page(effect as Effect.Effect<never>)(props) as Promise<A>

describe("the clock seam provides", () => {
  for (const unit of watching) {
    const name = unit.stagedRendering === undefined ? unit.type : `${unit.type}, in stages`
    it(`hides Effect's reads from Next.js in a ${name}`, async () => {
      const seen = dateReads()
      const program = Effect.fn("Page")(function*() {
        yield* Effect.log("hello")
        const clock = yield* Clock.Clock
        return [clock.currentTimeMillisUnsafe(), Number(clock.currentTimeNanosUnsafe() / 1_000_000n)] as const
      })
      vi.spyOn(console, "log").mockImplementation(() => {})
      const [millis, nanos] = await workUnits.run(unit, () => inRequest({}, () => page("clock", program())))
      expect(seen.length).toBeGreaterThan(0)
      expect(seen.every((store) => store === undefined)).toBe(true)
      // The real time, not one that drifts from it.
      expect(Math.abs(millis - Date.now())).toBeLessThan(1000)
      expect(Math.abs(nanos - Date.now())).toBeLessThan(1000)
    })

    it.each([
      ["DateTime.now", Effect.map(DateTime.now, DateTime.toEpochMillis)],
      ["Clock.currentTimeNanos", Effect.map(Clock.currentTimeNanos, Number)],
    ] as const)(`waits for a request before %s in a ${name}`, async (_what, now) => {
      let arrive: (() => void) | undefined
      nextIo.answer = () => new Promise((resolve) => (arrive = resolve))
      let read: number | undefined
      const rendered = workUnits.run(unit, () => inRequest({}, () => page("wait", Effect.map(now, (time) => (read = time)))))
      await vi.waitFor(() => expect(arrive).toBeDefined())
      expect(read).toBeUndefined()
      arrive?.()
      expect(await rendered).toBe(read)
    })
  }

  it("does not wait in a plain request, or outside one", async () => {
    nextIo.answer = () => {
      throw new Error("io() was called")
    }
    const now = Effect.map(DateTime.now, DateTime.toEpochMillis)
    expect(await workUnits.run({ type: "request" }, () => inRequest({}, () => page("plain", now)))).toBeGreaterThan(0)
    expect(await inRequest({}, () => page("outside", now))).toBeGreaterThan(0)
  })

  it("reads the time at once where Next.js refuses io(), such as in after()", async () => {
    nextIo.answer = () => {
      throw new Error("io() is not allowed inside after()")
    }
    const now = Effect.map(DateTime.now, DateTime.toEpochMillis)
    expect(await workUnits.run({ type: "prerender" }, () => inRequest({}, () => page("refused", now)))).toBeGreaterThan(0)
  })

  it("gives way to a clock in the app layer", async () => {
    const now = Effect.map(DateTime.now, DateTime.toEpochMillis)
    expect(await workUnits.run({ type: "prerender" }, () => inRequest({}, () => page("test-clock", now, TestClock.layer())))).toBe(0)
  })
})

/** Runs `body` in each kind of render Next.js watches, where a request never comes. True once it ends. */
const endsWithoutARequest = async (unit: WorkUnit, body: Effect.Effect<unknown>): Promise<boolean> => {
  nextIo.answer = () => new Promise(() => {})
  const rendered = workUnits.run(unit, () => inRequest({}, () => page("log-spans", Effect.as(body, true))))
  return Promise.race([rendered, new Promise<false>((resolve) => setTimeout(() => resolve(false), 40))])
}

// Effect.withLogSpan reads the clock through the same effect as DateTime.now.
describe("a log span", () => {
  const spans = () => {
    const seen: Array<ReadonlyArray<readonly [string, number]>> = []
    const layer = Logger.layer([Logger.make(({ fiber }) => void seen.push(fiber.getRef(References.CurrentLogSpans)))])
    return { seen, layer }
  }

  for (const unit of watching) {
    const name = unit.stagedRendering === undefined ? unit.type : `${unit.type}, in stages`
    it.each<readonly [string, Effect.Effect<unknown>]>([
      ["one", Effect.void.pipe(Effect.withLogSpan("a"))],
      ["one in another", Effect.void.pipe(Effect.withLogSpan("a"), Effect.withLogSpan("b"))],
      ["one inside a generator", Effect.gen(function*() {
        yield* Effect.withLogSpan(Effect.void, "a")
      })],
      ["one around an Effect.fn", Effect.fn("Load")(function*() {}, Effect.withLogSpan("a"))()],
      ["one in a forked fiber", Effect.flatMap(Effect.forkChild(Effect.withLogSpan(Effect.void, "a")), Fiber.join)],
    ])(`does not make a ${name} wait: %s`, async (_which, body) => {
      const reads = dateReads()
      expect(await endsWithoutARequest(unit, body)).toBe(true)
      expect(reads.every((store) => store === undefined)).toBe(true)
    })

    it.each<readonly [string, Effect.Effect<unknown>]>([
      ["DateTime.now", DateTime.now],
      ["DateTime.nowAsDate", DateTime.nowAsDate],
      ["Clock.currentTimeMillis", Clock.currentTimeMillis],
      ["Clock.currentTimeMillis in a generator", Effect.gen(function*() {
        return yield* Clock.currentTimeMillis
      })],
      ["a flatMap on the time", Effect.flatMap(Clock.currentTimeMillis, (now) => Effect.succeed([["a", now], ...[]]))],
      ["DateTime.now inside a log span", Effect.withLogSpan(DateTime.now, "a")],
    ])(`leaves the program's own read waiting in a ${name}: %s`, async (_which, body) => {
      expect(await endsWithoutARequest(unit, body)).toBe(false)
    })
  }

  // An Effect release could change what seam looks at. It must then wait, never freeze a time.
  it.each<readonly [string, (known: ReturnType<typeof receivers>) => () => void]>([
    ["looks like another read of the time", ({ logSpans, program }) => {
      const [span = ""] = logSpans
      program.add(span)
      return () => void program.delete(span)
    }],
    ["looks like nothing seam has learned", ({ logSpans }) => {
      const spans = [...logSpans]
      logSpans.clear()
      return () => spans.forEach((span) => logSpans.add(span))
    }],
  ])("waits like any other read when it %s", async (_when, change) => {
    const restore = change(receivers())
    try {
      expect(await endsWithoutARequest({ type: "prerender" }, Effect.withLogSpan(Effect.void, "a"))).toBe(false)
    } finally {
      restore()
    }
    expect(await endsWithoutARequest({ type: "prerender" }, Effect.withLogSpan(Effect.void, "a"))).toBe(true)
  })

  it("is told from every other read of the time in this version of Effect", () => {
    const { logSpans, program } = receivers()
    expect(logSpans.size).toBe(1)
    expect(program.size).toBeGreaterThan(2)
    expect([...logSpans].filter((span) => program.has(span))).toEqual([])
  })

  it("still holds the real time", async () => {
    const { seen, layer } = spans()
    const before = Date.now()
    nextIo.answer = () => new Promise(() => {})
    await workUnits.run({ type: "prerender" }, () =>
      inRequest({}, () => page("log-span-time", Effect.log("x").pipe(Effect.withLogSpan("a"), Effect.withLogSpan("b")), layer)))
    expect(seen[0]?.map(([label]) => label)).toEqual(["a", "b"])
    for (const [, start] of seen[0] ?? []) expect(Math.abs(start - before)).toBeLessThan(1000)
  })
})

describe("the tracer seam provides", () => {
  for (const unit of watching) {
    const name = unit.stagedRendering === undefined ? unit.type : `${unit.type}, in stages`
    it(`hides trace ids from Next.js in a ${name}, with the app's tracer`, async () => {
      const seen = randomReads()
      const { layer, spans } = recorder()
      const ids = await workUnits.run(unit, () =>
        inRequest({}, async () => {
          await page("traced", Effect.fn("Load")(() => Effect.void)(), layer)
          // An exporter reads them while the page still renders.
          return spans.map((span) => [span.name, span.traceId, span.spanId] as const)
        }))
      expect(ids.map(([span]) => span)).toEqual(["seam.page", "Load"])
      expect(new Set(ids.map(([, traceId]) => traceId)).size).toBe(1)
      expect(seen.length).toBeGreaterThan(0)
      expect(seen.every((store) => store === undefined)).toBe(true)
    })

    it(`hides trace ids from Next.js in a ${name}, with no tracer`, async () => {
      const seen = randomReads()
      // HttpClient sends the current span's ids with each request.
      const ids = Effect.withSpan("call")(Effect.map(Effect.currentSpan, (span) => `${span.traceId}-${span.spanId}`))
      expect(await workUnits.run(unit, () => inRequest({}, () => page("untraced", Effect.orDie(ids))))).toMatch(/^[0-9a-f]{32}-[0-9a-f]{16}$/)
      expect(seen.every((store) => store === undefined)).toBe(true)
    })
  }

  // A service may keep the context it was built with, and the tracer in it, and run its methods there.
  it.each([
    ["Effect.context()", Effect.map(Effect.context<never>(), (context) => (load: Effect.Effect<void>) => Effect.provideContext(load, context))],
    ["FiberSet.runtime", Effect.flatMap(FiberSet.make<void>(), (fibers) =>
      Effect.map(FiberSet.runtime(fibers)<never>(), (fork) => (load: Effect.Effect<void>) => Effect.sync(() => void fork(load))))],
  ] as const)("hides trace ids from a service that runs its methods with %s", async (_how, capture) => {
    class Repo extends Context.Service<Repo, { readonly load: Effect.Effect<void> }>()("test/Repo") {}
    const { layer, spans } = recorder()
    const RepoLive = Layer.effect(Repo, Effect.map(capture, (run) => Repo.of({ load: run(Effect.fn("Repo.load")(() => Effect.void)()) })))
    const App = Seam.make(RepoLive.pipe(Layer.provideMerge(layer)), { key: "captured" })
    const seen = randomReads()
    await workUnits.run({ type: "prerender" }, () =>
      inRequest({}, async () => {
        await App.page(Effect.as(Repo.use((repo) => repo.load), "ok"))(props)
        for (const span of spans) void span.spanId
      }))
    expect(spans.map((span) => span.name)).toContain("Repo.load")
    expect(seen.every((store) => store === undefined)).toBe(true)
  })

  it("still flags the program's own random reads", async () => {
    const seen = randomReads()
    await workUnits.run({ type: "prerender" }, () => inRequest({}, () => page("own", Effect.sync(() => Math.random()))))
    expect(seen).toEqual([{ type: "prerender" }])
  })

  it("keeps the app tracer's context hook", async () => {
    const { layer, primitives } = recorder()
    await inRequest({}, () => page("hook", Effect.void, layer))
    expect(primitives.length).toBeGreaterThan(0)
  })

  it("makes no ids for Effect's built-in tracer in a plain request", async () => {
    const seen = randomReads()
    await workUnits.run({ type: "request" }, () => inRequest({}, () => page("lazy", Effect.fn("Load")(() => Effect.void)())))
    expect(seen).toEqual([])
  })
})

// SPEC D30: Next.js keys its fetch cache on the request headers, minus the W3C
// trace headers. Effect also sends `b3`, which holds a new span id each time.
describe("the fetch seam provides", () => {
  const call = HttpClient.get("http://upstream/", { headers: { "x-own": "kept" } }).pipe(
    Effect.flatMap((response) => response.text),
    Effect.provide(FetchHttpClient.layer),
    Effect.orDie,
  )
  const recorded = () => {
    const calls: Array<{ readonly headers: Headers; readonly init: RequestInit | undefined }> = []
    const fetch: typeof globalThis.fetch = async (_input, init) => {
      calls.push({ headers: new Headers(init?.headers), init })
      return new Response("ok")
    }
    return { calls, fetch }
  }

  it("sends HttpClient's requests without the b3 header", async () => {
    const { calls, fetch } = recorded()
    vi.spyOn(globalThis, "fetch").mockImplementation(fetch)
    expect(await inRequest({}, () => page("fetch", call))).toBe("ok")
    expect(calls.length).toBe(1)
    expect(calls[0]?.headers.has("b3")).toBe(false)
    expect(calls[0]?.headers.get("traceparent")).toMatch(/^00-[0-9a-f]{32}-[0-9a-f]{16}-01$/)
    expect(calls[0]?.headers.get("x-own")).toBe("kept")
    expect(calls[0]?.init?.signal).toBeInstanceOf(AbortSignal)
  })

  it("gives way to a fetch in the app layer", async () => {
    const { calls, fetch } = recorded()
    await inRequest({}, () => page("own-fetch", call, Layer.succeed(FetchHttpClient.Fetch, fetch)))
    expect(calls[0]?.headers.has("b3")).toBe(true)
  })
})
