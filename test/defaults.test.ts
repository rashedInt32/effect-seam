// SPEC D29: Effect's own reads of the clock must not look like page output to
// Next.js. Next flags `Date.now()` by looking in its work-unit store, so these
// tests record whether that store was visible at each read.
import { afterEach, describe, expect, it } from "@effect/vitest"
import { vi } from "vitest"
import { Clock, DateTime, Effect, Layer } from "effect"
import { TestClock } from "effect/testing"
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

    it(`waits for a request before DateTime.now in a ${name}`, async () => {
      let arrive: (() => void) | undefined
      nextIo.answer = () => new Promise((resolve) => (arrive = resolve))
      let read: number | undefined
      const rendered = workUnits.run(unit, () =>
        inRequest({}, () => page("wait", Effect.map(DateTime.now, (now) => (read = DateTime.toEpochMillis(now))))))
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
