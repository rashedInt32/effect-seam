// SPEC D32: a worker the app layer forks has no caller to fail, so when it dies
// the queue it served just stops. seam logs and reports it. A worker is a fiber
// in its layer's scope, where Effect.forkScoped puts it, once the layer is
// built. A failure the program handles itself must stay quiet.
import { afterEach, describe, expect, it, vi } from "@effect/vitest"
import { Cause, Deferred, Effect, ErrorReporter as Core, Fiber, FiberSet, Layer, Logger, Pool, RcMap, References, Request as DataRequest, RequestResolver, Schedule, Stream } from "effect"
import { HttpRouter, HttpServerResponse } from "effect/http"
import * as Runtime from "../src/internal/runtime.ts"
import { Seam } from "../src/index.ts"
import { inRequest } from "./helpers.ts"

afterEach(() => Runtime.resetAll())

const settle = () => new Promise((resolve) => setTimeout(resolve, 20))

/** An app over `work`, with everything it logs and reports. */
const observed = <E>(work: Layer.Layer<never, E>) => {
  const reports: Array<string> = []
  const logs: Array<string> = []
  const App = Seam.make(work.pipe(Layer.provideMerge(Layer.mergeAll(
    Layer.succeed(Seam.ErrorReporter, {
      report: ({ entry, cause }) => Effect.sync(() => reports.push(`${entry}: ${Cause.pretty(cause).split("\n")[0]}`)),
    }),
    Logger.layer([Logger.make(({ message, logLevel }) => void logs.push(`${logLevel} ${String(message)}`))]),
  ))))
  return { reports, logs, App }
}

const worker = <E>(body: Effect.Effect<unknown, E>) => Layer.effectDiscard(Effect.forkScoped(body))
const soon = Effect.sleep(5)
const fails = Effect.andThen(soon, Effect.fail(new Error("boom")))
const dies = Effect.andThen(soon, Effect.die(new Error("boom")))

const expectOneReport = async ({ reports, logs }: ReturnType<typeof observed>) => {
  await vi.waitFor(() => expect(reports.length).toBeGreaterThan(0))
  await settle()
  expect(reports).toEqual(["background: Error: boom"])
  // App.api writes an access log line too.
  expect(logs.filter((line) => line.includes("seam:"))).toEqual(["Error seam: a background fiber failed"])
}

describe("a background worker in the app layer", () => {
  it.each([["dies", dies], ["fails with a typed error", fails]] as const)("that %s is logged and reported once", async (_label, body) => {
    const app = observed(worker(body))
    await app.App.ready()
    await expectOneReport(app)
  })

  it("that dies while another layer still builds is reported", async () => {
    const app = observed(Layer.mergeAll(worker(dies), Layer.effectDiscard(Effect.sleep(30))))
    await app.App.ready()
    await expectOneReport(app)
  })

  it("that dies in an App.api routes layer is reported", async () => {
    const app = observed(Layer.empty)
    const { GET } = app.App.api(Layer.merge(HttpRouter.add("GET", "/*", HttpServerResponse.text("ok")), worker(dies)))
    await inRequest({}, () => GET(new Request("http://x/a"), { params: Promise.resolve({}) }))
    await expectOneReport(app)
  })

  // How the docs wire a reporter: beside the other layers, not under them.
  it.each([["after the build", 0], ["during the build", 30]])("reaches reporters and loggers merged beside it, when it dies %s", async (_when, buildMs) => {
    const heard: Array<string> = []
    const App = Seam.make(Layer.mergeAll(
      worker(dies),
      Layer.effectDiscard(Effect.sleep(buildMs)),
      Layer.succeed(Seam.ErrorReporter, { report: ({ entry }) => Effect.sync(() => heard.push(`seam ${entry}`)) }),
      Core.layer([Core.make(({ error, fiber }) => void heard.push(`effect ${fiber.getRef(References.CurrentLogAnnotations)["seam.entry"]} ${error.message}`))]),
      Logger.layer([Logger.make(({ message }) => void heard.push(`log ${String(message)}`))]),
    ))
    await App.ready()
    await vi.waitFor(() => expect(heard.length).toBeGreaterThanOrEqual(3))
    await settle()
    expect(heard.sort()).toEqual(["effect background boom", "log seam: a background fiber failed", "seam background"])
  })

  it("keeps a logger of its own", async () => {
    const own: Array<string> = []
    const app = observed(Layer.provide(worker(dies), Logger.layer([Logger.make(({ message }) => void own.push(String(message)))])))
    await app.App.ready()
    await vi.waitFor(() => expect(own).toEqual(["seam: a background fiber failed"]))
    expect(app.logs).toEqual([])
  })

  it("is reported once, though the fibers of a stream inside it fail too, while another layer builds", async () => {
    const values = Stream.concat(Stream.make(1, 2, 3), Stream.fail(new Error("boom")))
    const drain = values.pipe(Stream.flatMap((n) => Stream.make(n), { concurrency: 2 }), Stream.runDrain)
    const app = observed(Layer.mergeAll(worker(drain), Layer.effectDiscard(Effect.sleep(40))))
    await app.App.ready()
    await expectOneReport(app)
  })

  const shared = worker(dies)
  it.each<readonly [string, Layer.Layer<never>]>([
    ["forked into the layer's scope by hand", Layer.effectDiscard(Effect.flatMap(Effect.scope, (scope) => Effect.forkIn(dies, scope)))],
    ["in a layer made while building", Layer.unwrap(Effect.sync(() => worker(dies)))],
    ["in a layer two others need", Layer.merge(Layer.provide(Layer.empty, shared), Layer.provide(Layer.effectDiscard(Effect.yieldNow), shared))],
    ["forked by one item of a concurrent forEach", Layer.effectDiscard(Effect.forEach([dies, Effect.never], (body) => Effect.forkScoped(body), { concurrency: 2 }))],
    ["whose cleanup dies", worker(Effect.onExit(soon, () => Effect.die(new Error("boom"))))],
  ])("%s is reported once", async (_how, layer) => {
    for (const other of [Layer.empty, Layer.effectDiscard(Effect.sleep(20))]) {
      const app = observed(Layer.merge(layer, other))
      await app.App.ready()
      await expectOneReport(app)
    }
  })

  it("that the app and an App.api routes layer share is one worker", async () => {
    let starts = 0
    const both = worker(Effect.andThen(Effect.sync(() => starts++), dies))
    const app = observed(both)
    const { GET } = app.App.api(Layer.provide(HttpRouter.add("GET", "/*", HttpServerResponse.text("ok")), both))
    await inRequest({}, () => GET(new Request("http://x/a"), { params: Promise.resolve({}) }))
    await expectOneReport(app)
    expect(starts).toBe(1)
  })

  it("is reported by the build that worked, after one that failed", async () => {
    let builds = 0
    const flaky = Layer.effectDiscard(Effect.andThen(Effect.sleep(15), Effect.suspend(() => builds++ === 0 ? Effect.fail("no database") : Effect.void)))
    const app = observed(Layer.merge(worker(dies), flaky))
    await expect(app.App.ready()).rejects.toBeDefined()
    await settle()
    expect(app.reports).toEqual([])
    await app.App.ready()
    await expectOneReport(app)
  })

  it("stays quiet when App.dispose interrupts it", async () => {
    const { reports, logs, App } = observed(worker(Effect.never))
    await App.ready()
    await App.dispose()
    await settle()
    expect([reports, logs]).toEqual([[], []])
  })

  it("is not blamed for a layer that fails to build, which rejects App.ready", async () => {
    const { reports, App } = observed(Layer.effectDiscard(Effect.andThen(Effect.forkScoped(dies), Effect.andThen(Effect.sleep(15), Effect.fail("no database")))))
    await expect(App.ready()).rejects.toBeDefined()
    await settle()
    expect(reports).toEqual([])
  })
})

/** Ways a program deals with a failure in a fiber it forked. */
const handled: Record<string, Effect.Effect<unknown>> = {
  catch: Effect.ignore(fails),
  retry: fails.pipe(Effect.retry(Schedule.recurs(2)), Effect.ignore),
  "timeout with retry": fails.pipe(Effect.timeout("1 second"), Effect.retry(Schedule.recurs(2)), Effect.ignore),
  race: Effect.race(fails, Effect.sleep(20)).pipe(Effect.ignore),
  "a concurrent forEach": Effect.forEach([1, 2, 3], () => fails, { concurrency: 3 }).pipe(Effect.ignore),
  join: Effect.flatMap(Effect.forkChild(fails), (fiber) => Effect.exit(Fiber.join(fiber))),
}

const failsAtOnce = Effect.suspend(() => Effect.fail(new Error("boom")))
const handledInBuild: Record<string, Effect.Effect<unknown>> = {
  ...handled,
  "timeout with retry, at once": failsAtOnce.pipe(Effect.timeout("1 second"), Effect.retry(Schedule.recurs(2)), Effect.ignore),
  "race, at once": Effect.race(failsAtOnce, Effect.sleep(20)).pipe(Effect.ignore),
  "a concurrent forEach, at once": Effect.forEach([1, 2, 3], () => failsAtOnce, { concurrency: 2 }).pipe(Effect.ignore),
  "a concurrent forEach, in a queued item": Effect.forEach([soon, soon, fails], (item) => item, { concurrency: 2 }).pipe(Effect.ignore),
  "a late join": Effect.gen(function*() {
    const fiber = yield* Effect.forkChild(fails)
    yield* Effect.sleep(15)
    yield* Effect.exit(Fiber.join(fiber))
  }),
}

class GetUser extends DataRequest.Class<{ readonly id: number }, string, Error> {}
const failsLater = Effect.andThen(Effect.sleep(35), Effect.fail(new Error("boom")))
/** Work a worker has in flight while the rest of the app still builds. It fails after the build, and the worker deals with it. */
const inFlight: Record<string, Effect.Effect<unknown>> = {
  "a concurrent forEach under a timeout": Effect.forEach([1, 2], () => failsLater, { concurrency: 2 }).pipe(Effect.timeout("1 second"), Effect.ignore),
  "a stream under a timeout": Stream.make(1, 2).pipe(Stream.mapEffect(() => failsLater, { concurrency: 2 }), Stream.runDrain, Effect.timeout("1 second"), Effect.ignore),
  "a join under a timeout": Effect.flatMap(Effect.forkChild(failsLater), Fiber.join).pipe(Effect.timeout("1 second"), Effect.ignore),
  "a request": Effect.ignore(Effect.request(new GetUser({ id: 1 }), RequestResolver.fromEffect<GetUser>(() => failsLater))),
  "a fiber it never joins": Effect.forkChild(failsLater),
}

const numbers = Stream.make(1, 2, 3)
/** Streams that end as they should. Effect ends the fibers inside with a `Done` failure. */
const healthy: Record<string, Effect.Effect<unknown>> = {
  buffer: numbers.pipe(Stream.buffer({ capacity: 2 }), Stream.runDrain),
  merge: Stream.merge(numbers, numbers).pipe(Stream.runDrain),
  "a concurrent flatMap": numbers.pipe(Stream.flatMap((n) => Stream.make(n), { concurrency: 2 }), Stream.runDrain),
}

/** The same through Effect's own building blocks, which fork inside. */
const handledInside: Record<string, Effect.Effect<unknown>> = {
  Stream: Stream.make(1, 2, 3).pipe(Stream.mapEffect(() => fails, { concurrency: 2 }), Stream.runDrain, Effect.ignore),
  Pool: Effect.scoped(Effect.flatMap(Pool.make({ acquire: fails, size: 2 }), (pool) => Effect.exit(Pool.get(pool)))),
  RcMap: Effect.scoped(Effect.flatMap(RcMap.make({ lookup: (_key: string) => fails }), (map) => Effect.exit(RcMap.get(map, "a")))),
  FiberSet: Effect.scoped(Effect.gen(function*() {
    const fibers = yield* FiberSet.make<never, Error>()
    yield* FiberSet.run(fibers, fails)
    yield* Effect.exit(FiberSet.join(fibers))
  })),
}

describe("a failure the program handles stays quiet", () => {
  for (const [how, body] of Object.entries({ ...handled, ...handledInside })) {
    it(`in a worker: ${how}`, async () => {
      const done = Deferred.makeUnsafe<void>()
      const { reports, logs, App } = observed(worker(Effect.andThen(body, Effect.andThen(Deferred.succeed(done, undefined), Effect.never))))
      await App.ready()
      await Effect.runPromise(Deferred.await(done))
      await settle()
      expect([reports, logs]).toEqual([[], []])
    })
  }

  for (const [how, body] of Object.entries(inFlight)) {
    it(`in a worker, in flight when the build ends: ${how}`, async () => {
      const { reports, logs, App } = observed(Layer.merge(worker(Effect.andThen(body, Effect.never)), Layer.effectDiscard(Effect.sleep(15))))
      await App.ready()
      await new Promise((resolve) => setTimeout(resolve, 60))
      expect([reports, logs]).toEqual([[], []])
    })
  }

  for (const [how, body] of Object.entries({ ...handledInBuild, ...handledInside })) {
    it(`in a layer that builds: ${how}`, async () => {
      const { reports, logs, App } = observed(Layer.effectDiscard(body))
      await App.ready()
      await settle()
      expect([reports, logs]).toEqual([[], []])
    })
  }
})

describe("a stream that ends is not a failure", () => {
  for (const [how, body] of Object.entries(healthy)) {
    it.each([
      ["in a layer that builds", Layer.effectDiscard(body)],
      ["in a worker, while another layer builds", Layer.mergeAll(worker(body), Layer.effectDiscard(Effect.sleep(20)))],
    ] as const)(`${how}, %s`, async (_where, layer) => {
      const { reports, logs, App } = observed(layer)
      await App.ready()
      await settle()
      expect([reports, logs]).toEqual([[], []])
    })
  }

  it("but one whose cleanup dies is", async () => {
    const drain = numbers.pipe(Stream.ensuring(Effect.die(new Error("boom"))), Stream.buffer({ capacity: 2 }), Stream.runDrain)
    const app = observed(worker(drain))
    await app.App.ready()
    await expectOneReport(app)
  })
})
