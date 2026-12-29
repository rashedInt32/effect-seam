// Audit B8: Seam.after runs an Effect after the response, on the app's services.
import { afterEach, describe, expect, it } from "@effect/vitest"
import { vi } from "vitest"
import { Context, Effect, Layer, Ref } from "effect"
import * as Runtime from "../src/internal/runtime.ts"
import { ActionResult, Seam } from "../src/index.ts"
import { SeamTest } from "../src/testing.ts"
import { afterCallbacks, inRequest } from "./helpers.ts"

afterEach(() => {
  afterCallbacks.length = 0
  return Runtime.resetAll()
})

class Audit extends Context.Service<Audit, { readonly log: Ref.Ref<ReadonlyArray<string>> }>()("test/Audit") {}
const AuditLive = Layer.effect(Audit, Effect.map(Ref.make<ReadonlyArray<string>>([]), (log) => Audit.of({ log })))

const record = (entry: string) =>
  Effect.gen(function*() {
    const audit = yield* Audit
    yield* Ref.update(audit.log, (log) => [...log, entry])
  })

const readLog = Effect.gen(function*() {
  const audit = yield* Audit
  return yield* Ref.get(audit.log)
})

const logOf = (App: { run: <A, E>(effect: Effect.Effect<A, E, Audit>) => Promise<A> }) => App.run(readLog)

describe("Seam.after", () => {
  it("runs once Next.js calls back, not before, with the app's services", async () => {
    const App = Seam.make(AuditLive)
    const save = App.action(Effect.gen(function*() {
      yield* Seam.after(record("after"))
      yield* record("during")
      return "ok"
    }))
    expect(await inRequest({}, () => save())).toEqual(ActionResult.success("ok"))
    expect(await inRequest({}, () => logOf(App))).toEqual(["during"])
    expect(afterCallbacks).toHaveLength(1)
    await afterCallbacks[0]!()
    expect(await inRequest({}, () => logOf(App))).toEqual(["during", "after"])
  })

  it("reports a failure and never rejects the callback", async () => {
    const reports: Array<string> = []
    const Reporter = Layer.succeed(Seam.ErrorReporter, { report: ({ entry }) => Effect.sync(() => reports.push(entry)) })
    const App = Seam.make(Layer.merge(AuditLive, Reporter))
    const Page = App.page(Effect.as(Seam.after(Effect.die("analytics down")), "page"))
    await inRequest({}, () => Page({ params: Promise.resolve({}), searchParams: Promise.resolve({}) }))
    await expect(Promise.resolve(afterCallbacks[0]!())).resolves.toBeUndefined()
    expect(reports).toEqual(["after"])
  })

  it("runs inside SeamTest before the outcome returns", async () => {
    const App = Seam.make(AuditLive)
    const GET = App.route(Effect.as(Seam.after(record("after")), new Response("ok")))
    await SeamTest.route(GET, "http://x/")
    expect(afterCallbacks).toEqual([])
    expect(await inRequest({}, () => logOf(App))).toEqual(["after"])
  })

  it("runs inside SeamTest before a thrown failure returns", async () => {
    const App = Seam.make(AuditLive)
    const Page = App.page(Effect.andThen(Seam.after(record("after")), Effect.die("page broke")))
    await expect(SeamTest.page(Page)).rejects.toThrow("page broke")
    expect(await inRequest({}, () => logOf(App))).toEqual(["after"])
  })

  it("holds the dev runtime until the task ends, across a reload", async () => {
    const events: Array<string> = []
    const Tracked = Layer.effect(
      Audit,
      Effect.gen(function*() {
        yield* Effect.addFinalizer(() => Effect.sync(() => events.push("disposed")))
        return Audit.of({ log: yield* Ref.make<ReadonlyArray<string>>([]) })
      }),
    )
    const App = Seam.make(Tracked, { key: "after-reload" })
    const save = App.action(Effect.as(Seam.after(Effect.sync(() => events.push("after"))), "ok"))
    await inRequest({}, () => save())
    Seam.make(AuditLive, { key: "after-reload" })
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(events).toEqual([])
    await afterCallbacks[0]!()
    await vi.waitFor(() => expect(events).toEqual(["after", "disposed"]))
  })

  it.effect("runs at once under Seam.testLayer", () =>
    Effect.gen(function*() {
      const audit = yield* Audit
      yield* Seam.after(record("after"))
      expect(yield* Ref.get(audit.log)).toEqual(["after"])
    }).pipe(Effect.provide(Layer.merge(AuditLive, Seam.testLayer()))))
})

// Audit 2026-12-21, E1: an after task is not a fiber of the runtime, so the
// deadline has to stop it itself.
describe("Seam.after work still running when App.dispose's timeout passes", () => {
  it("is interrupted, and never resumes on services the finalizers closed", async () => {
    vi.stubEnv("NODE_ENV", "production")
    const events: Array<string> = []
    const Closing = Layer.effectDiscard(Effect.addFinalizer(() => Effect.sync(() => events.push("finalizer"))))
    const App = Seam.make(Closing, { key: "after-deadline" })
    const GET = App.route(Effect.gen(function*() {
      yield* Seam.after(
        Effect.sleep(300).pipe(
          Effect.andThen(Effect.sync(() => events.push("resumed"))),
          Effect.onInterrupt(() => Effect.sync(() => events.push("interrupted"))),
        ),
      )
      return new Response("ok")
    }))
    await inRequest({}, () => GET(new Request("http://x/"), { params: Promise.resolve({}) }))
    const task = inRequest({}, () => afterCallbacks[0]!())
    await new Promise((resolve) => setTimeout(resolve, 10))
    await App.dispose({ timeout: "20 millis" })
    // Next.js awaits the task: it settles, and does not reject.
    await expect(task).resolves.toBeUndefined()
    await new Promise((resolve) => setTimeout(resolve, 320))
    expect(events).toEqual(["interrupted", "finalizer"])
    vi.unstubAllEnvs()
  })
})
