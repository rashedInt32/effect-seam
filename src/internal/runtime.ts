/**
 * The runtime slot. See SPEC D1.
 *
 * Next.js evaluates the app module once per bundler layer, and again after
 * every edit in dev. There is no server-side hot reload hook. So:
 *
 * - development: the latest evaluation wins. Each call reads the slot when it
 *   starts. A replaced runtime is disposed once its in-flight calls finish.
 * - production: the first evaluation wins and is never replaced.
 * - both: a layer build that fails is retried on the next call. The failed
 *   runtime is disposed, which releases whatever it acquired.
 *
 * The registry lives on globalThis because seam itself is loaded once per
 * bundler layer too.
 */
import { AsyncLocalStorage } from "node:async_hooks"
import { Effect, Layer, ManagedRuntime } from "effect"
import { withDefaults } from "./defaults.ts"
import { type Drain, makeDrain } from "./drain.ts"
import { instrument } from "./instrument.ts"
import { learnLogSpans } from "./logSpan.ts"
import { help } from "./help.ts"

export type Mode = "development" | "production"

export const currentMode = (): Mode => process.env.NODE_ENV === "production" ? "production" : "development"

export type AnyRuntime = ManagedRuntime.ManagedRuntime<unknown, unknown>

declare const opaque: unique symbol

/** One app key's runtime. Opaque outside this module: use its functions. */
export interface Slot {
  readonly [opaque]: never
}

interface State {
  readonly layer: Layer.Layer<unknown, unknown, never>
  /**
   * Runs the layer build in the async context `Seam.make` ran in. The first
   * call starts the build, and a fiber the layer forks keeps the context it
   * was built in. In the call's own context, that fiber would read the first
   * request's stores for good. Next.js then treats its `fetch` as that
   * request's, and under Cache Components, where the first call can be a
   * prerender, the `fetch` never settles.
   */
  readonly outside: <T>(build: () => T) => T
  /** Built from whichever module copy installed it. Typed per App at the call site. Replaced after a failed build. */
  runtime: AnyRuntime
  /** Values built from a runtime, such as API handlers, keyed by their owner. See `derive`. */
  readonly derived: Map<unknown, { readonly runtime: AnyRuntime; readonly value: unknown }>
  readonly cleanups: Array<() => Promise<void>>
  /** The response bodies that hold the slot. See `track`. */
  readonly bodies: Set<HeldBody>
  readonly drain: Drain
  /** Aborted when the slot is disposed. It stops `Seam.after` work, which is not a fiber of the runtime. */
  readonly ending: AbortController
  /** Set by `retire`: an event stream that a call returns later ends at once. */
  retired: boolean
  /** Set by `expire`: any body a call returns later ends at once. */
  expired: boolean
  disposed: boolean
  /** Set by `dispose`: calls that start now are refused. */
  closed: boolean
  /** Resolves once the slot is disposed and its finalizers ran. */
  readonly finished: Promise<void>
  readonly finish: () => void
  /** Earlier slots for the same key that a dev reload retired and that still drain. Shared by every slot of the key. */
  readonly draining: Set<State>
  /** Set by the first `dispose`: what every call returns. */
  disposing: Promise<void> | undefined
}

/** One held response body, and how to end it early. See `heldBody.ts`. */
export interface HeldBody {
  /** An event stream never ends on its own, and its client reconnects, so retiring the slot closes it. */
  readonly eventStream: boolean
  /** Ends the body for the client, then its source. An error tells the client the body was cut short. */
  readonly end: (how: "close" | "error", why: string) => void
}

const REPLACED = help("seam: this response ended, because an edit in next dev replaced the app runtime. Load it again.", "replaced")
const SHUT_DOWN = help("seam: this response ended, because App.dispose shut the app down.", "disposed")

const state = (slot: Slot): State => slot as unknown as State
const opaqueSlot = (s: State): Slot => s as unknown as Slot

const REGISTRY = Symbol.for("effect-seam/registry")
/** Marks the error a call gets once its app was disposed. */
const DISPOSED = Symbol.for("effect-seam/disposed")

type Registry = Map<string, State>

const registry = (): Registry => {
  // The one untyped boundary in seam: a process-wide registry shared by module copies.
  const g = globalThis as typeof globalThis & { [REGISTRY]?: Registry }
  let r = g[REGISTRY]
  if (r === undefined) {
    r = new Map()
    g[REGISTRY] = r
  }
  return r
}

const disposed = new WeakSet<AnyRuntime>()

// A finalizer that fails must not become an unhandled rejection on every dev edit.
const disposeRuntime = async (runtime: AnyRuntime): Promise<void> => {
  if (disposed.has(runtime)) return
  disposed.add(runtime)
  await runtime.dispose().catch((error: unknown) => console.error("seam: disposing the app runtime failed", error))
}

/**
 * Runs the slot's finalizers. Whatever still holds the slot, as it can when a
 * dispose deadline passes, is ended first: held bodies and `Seam.after` work
 * are not fibers of the runtime, so its own disposal would leave them running
 * on closed services.
 */
const disposeSlot = async (slot: State): Promise<void> => {
  if (slot.disposed) return
  slot.disposed = true
  expire(slot, SHUT_DOWN)
  slot.ending.abort()
  for (const cleanup of slot.cleanups.splice(0)) {
    await cleanup().catch(() => undefined)
  }
  await disposeRuntime(slot.runtime)
  slot.finish()
}

const endBody = (slot: State, body: HeldBody, how: "close" | "error", why: string): void => {
  slot.bodies.delete(body)
  body.end(how, why)
}

/** Ends the slot's held event streams, which never end on their own, then disposes it once idle. */
const retire = (slot: State): void => {
  slot.retired = true
  for (const body of [...slot.bodies]) if (body.eventStream) endBody(slot, body, "close", REPLACED)
  slot.drain.retire()
}

/**
 * How long a dev reload lets the old runtime's held bodies run before it ends
 * them, so one that never ends cannot keep the old runtime and its services
 * alive. Tests shorten it.
 */
export const staleBodyGrace = { ms: 30_000 }

/** Ends every body the slot still holds, with an error. Event streams ended when it was retired. */
const expire = (slot: State, why: string): void => {
  slot.expired = true
  for (const body of [...slot.bodies]) endBody(slot, body, "error", why)
}

const makeRuntime = (layer: Layer.Layer<unknown, unknown, never>): AnyRuntime => {
  const app = instrument(withDefaults(layer), Layer.makeMemoMapUnsafe())
  return ManagedRuntime.make(app.layer, { memoMap: app.memoMap })
}

/**
 * Makes a fiber interrupt its children when it ends, as Effect documents.
 * Effect turns that on at the first `forkChild`, to keep it out of bundles that
 * never fork, and it does so for one copy of Effect at a time. Next.js loads a
 * copy for pages and one for routes, so a fork in one copy could outlive a
 * fiber the other copy runs. See SPEC D31.
 */
const interruptChildren = (): void => Effect.runSync(Effect.asVoid(Effect.forkChild(Effect.void)))

/** Installs a runtime for `key`. Lazy: the layer builds on the first call. */
export const install = <R, ER>(key: string, layer: Layer.Layer<R, ER, never>, mode: Mode = currentMode()): Slot => {
  // First, since every module copy gets here, and in production only the first one goes on.
  interruptChildren()
  learnLogSpans()
  const reg = registry()
  const previous = reg.get(key)
  if (previous !== undefined && mode === "production") return opaqueSlot(previous)
  const anyLayer = layer as Layer.Layer<unknown, unknown, never>
  let finish = () => {}
  const finished = new Promise<void>((resolve) => {
    finish = resolve
  })
  const draining = previous?.draining ?? new Set<State>()
  const slot: State = {
    layer: anyLayer,
    outside: AsyncLocalStorage.snapshot(),
    runtime: makeRuntime(anyLayer),
    derived: new Map(),
    cleanups: [],
    bodies: new Set(),
    ending: new AbortController(),
    drain: makeDrain(() => void disposeSlot(slot)),
    retired: false,
    expired: false,
    disposed: false,
    closed: false,
    finished,
    finish,
    draining,
    disposing: undefined,
  }
  reg.set(key, slot)
  if (previous !== undefined) {
    // Kept until it finishes, so App.dispose can wait for it too.
    if (!previous.disposed) {
      draining.add(previous)
      void previous.finished.then(() => draining.delete(previous))
    }
    // An event stream on the old slot ends, and the browser reconnects to the new runtime.
    retire(previous)
    // Any other body that has not ended once the grace passes ends with an error.
    const timer = setTimeout(() => expire(previous, REPLACED), staleBodyGrace.ms)
    void previous.finished.then(() => clearTimeout(timer))
  }
  return opaqueSlot(slot)
}

/**
 * Disposes the app under `key` for good, as SPEC D24 describes: refuses new
 * calls, ends held event streams, waits for in-flight calls, held bodies and
 * `after` tasks, then runs the layer's finalizers. In dev it also waits for
 * runtimes earlier reloads left draining. A second call returns the same wait.
 * In production a later install keeps the disposed slot, so a late module copy
 * cannot revive it. In dev a reload installs a fresh one.
 *
 * With `timeoutMs`, whatever still runs once it passes no longer holds the
 * runtimes: their finalizers run at once.
 */
export const dispose = (key: string, timeoutMs?: number): Promise<void> => {
  const slot = registry().get(key)
  if (slot === undefined) return Promise.resolve()
  if (!slot.closed) {
    slot.closed = true
    retire(slot)
  }
  const slots = [slot, ...slot.draining]
  slot.disposing ??= Promise.all(slots.map((s) => s.finished)).then(() => undefined)
  if (timeoutMs !== undefined) {
    const timer = setTimeout(() => {
      for (const s of slots) void disposeSlot(s)
    }, timeoutMs)
    void slot.disposing.then(() => clearTimeout(timer))
  }
  return slot.disposing
}

/**
 * Runs `f` on the current slot for `key`, holding it alive until `f` settles.
 * `f` gets the runtime to use. Once the layer is built this costs one
 * property read. Before that, the call waits for the build, and a failed
 * build swaps in a fresh runtime for the next call. `f` still runs on the
 * failed one, so the caller maps the layer error like any other failure.
 */
export const withSlot = async <A>(key: string, f: (slot: Slot, runtime: AnyRuntime) => Promise<A>): Promise<A> => {
  const slot = registry().get(key)
  if (slot === undefined) {
    throw new Error(`seam: no app is registered under the key "${key}". Call Seam.make first.`)
  }
  if (slot.closed) {
    throw Object.assign(new Error(help(`seam: the app "${key}" was disposed, so it answers nothing more. Call App.dispose() only when the process ends.`, "disposed")), { [DISPOSED]: true })
  }
  const release = slot.drain.hold()
  const runtime = slot.runtime
  let failed = false
  try {
    if (runtime.cachedContext === undefined) {
      failed = await slot.outside(() => runtime.context()).then(() => false, () => true)
      if (failed && slot.runtime === runtime && !slot.disposed) {
        slot.runtime = makeRuntime(slot.layer)
        slot.derived.clear()
      }
    }
    return await f(opaqueSlot(slot), runtime)
  } finally {
    if (failed && slot.runtime !== runtime) void disposeRuntime(runtime)
    release()
  }
}

/** 503, which a load balancer reads as "try another instance". */
export const serviceUnavailable = (): Response => new Response("Service Unavailable", { status: 503 })

/** The answer to a route called after `App.dispose`: 503. Any other error is thrown again. */
export const unavailable = (error: unknown): Response => {
  if (error instanceof Error && DISPOSED in error) return serviceUnavailable()
  throw error
}

/**
 * Keeps `slot` alive until the returned release runs, so a dev reload
 * disposes its runtime only after the work ends. Release is idempotent.
 */
export const hold = (slot: Slot): (() => void) => state(slot).drain.hold()

/**
 * Lets the slot end `body` early: an event stream when the slot is retired,
 * any other body when it expires. Past that point the body ends at once. The
 * function it returns forgets the body.
 */
export const track = (slot: Slot, body: HeldBody): (() => void) => {
  const s = state(slot)
  s.bodies.add(body)
  if (body.eventStream ? s.retired : s.expired) endBody(s, body, body.eventStream ? "close" : "error", REPLACED)
  return () => void s.bodies.delete(body)
}

/**
 * Runs `build` in the async context `Seam.make` ran in, as the layer build
 * does. For whatever else builds a layer on a first request.
 */
export const outside = <T>(slot: Slot, build: () => T): T => state(slot).outside(build)

/** Aborts when the slot is disposed. Work that holds the slot but is not a fiber of its runtime stops on it. */
export const ending = (slot: Slot): AbortSignal => state(slot).ending.signal

/**
 * A value built from one runtime, such as an `App.api` web handler, cached on
 * the slot under `id`. A value built for a runtime the slot has since
 * replaced is returned but not cached.
 */
export const derive = <T>(slot: Slot, runtime: AnyRuntime, id: unknown, build: () => T): T => {
  const s = state(slot)
  const cached = s.derived.get(id)
  if (cached !== undefined && cached.runtime === runtime) return cached.value as T
  const value = build()
  if (runtime === s.runtime) s.derived.set(id, { runtime, value })
  return value
}

/** Drops what `derive` cached under `id`, when it is still `value` if one is given. Returns what it dropped. */
export const forget = (slot: Slot, id: unknown, value?: unknown): unknown => {
  const s = state(slot)
  const cached = s.derived.get(id)
  if (cached === undefined || (value !== undefined && cached.value !== value)) return undefined
  s.derived.delete(id)
  return cached.value
}

/** Runs `cleanup` when the slot is disposed. The function it returns cancels that. */
export const onDispose = (slot: Slot, cleanup: () => Promise<void>): (() => void) => {
  const { cleanups } = state(slot)
  cleanups.push(cleanup)
  return () => {
    const at = cleanups.indexOf(cleanup)
    if (at >= 0) cleanups.splice(at, 1)
  }
}

/** Test hook: disposes every slot and empties the registry. */
export const resetAll = async (): Promise<void> => {
  const reg = registry()
  const slots = [...reg.values()]
  reg.clear()
  await Promise.all(slots.map(disposeSlot))
}
