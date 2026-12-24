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
import { type Layer, ManagedRuntime } from "effect"

export type Mode = "development" | "production"

export const currentMode = (): Mode => process.env.NODE_ENV === "production" ? "production" : "development"

export type AnyRuntime = ManagedRuntime.ManagedRuntime<unknown, unknown>

/**
 * Disposes something once it is retired and its last holder lets go. A slot
 * drains this way on a dev reload, and so does an `App.api` mount that a
 * newer one replaced.
 */
export interface Drain {
  /** Counts one holder. The release it returns counts once, however often it runs. */
  readonly hold: () => () => void
  /** Disposes at once when nothing holds it, else when the last holder lets go. */
  readonly retire: () => void
}

export const makeDrain = (dispose: () => void): Drain => {
  let holders = 0
  let retired = false
  let done = false
  const settle = () => {
    if (!retired || holders > 0 || done) return
    done = true
    dispose()
  }
  return {
    hold: () => {
      holders++
      let held = true
      return () => {
        if (!held) return
        held = false
        holders--
        settle()
      }
    },
    retire: () => {
      retired = true
      settle()
    },
  }
}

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
  /** The response bodies that hold the slot. See `holdForBody`. */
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

/** One held response body, and how to end it early. */
interface HeldBody {
  /** An event stream never ends on its own, and its client reconnects, so retiring the slot closes it. */
  readonly eventStream: boolean
  /** Ends the body for the client, then its source. An error tells the client the body was cut short. */
  readonly end: (how: "close" | "error", why: string) => void
}

const REPLACED = "seam: the app runtime was replaced"
const SHUT_DOWN = "seam: the app was shut down"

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

/** Ends the slot's held event streams, which never end on their own, then disposes it once idle. */
const retire = (slot: State): void => {
  slot.retired = true
  for (const body of [...slot.bodies]) if (body.eventStream) body.end("close", REPLACED)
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
  for (const body of [...slot.bodies]) body.end("error", why)
}

const makeRuntime = (layer: Layer.Layer<unknown, unknown, never>): AnyRuntime => ManagedRuntime.make(layer)

/** Installs a runtime for `key`. Lazy: the layer builds on the first call. */
export const install = <R, ER>(key: string, layer: Layer.Layer<R, ER, never>, mode: Mode = currentMode()): Slot => {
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
    throw Object.assign(new Error(`seam: the app "${key}" was disposed. App.dispose() is for shutdown.`), { [DISPOSED]: true })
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

const isEventStream = (response: Response): boolean =>
  (response.headers.get("content-type") ?? "").toLowerCase().startsWith("text/event-stream")

/**
 * Holds the slot until a response body finishes, so neither a dev reload nor
 * `App.dispose` disposes the runtime under a live stream. `release`, the
 * caller's own hold, runs once, when the hold ends, or at once when there is
 * nothing to hold.
 *
 * Next answers HEAD with the GET handler and never reads or cancels the body,
 * and it may drop the body of a client that already left. So for those the
 * body is cancelled at once, which ends its source, such as a `Seam.sse`
 * subscription, and nothing is held.
 *
 * A client that leaves or cancels ends the source first and releases after,
 * so the stream's own cleanup still sees its services. A source whose cancel
 * never settles is let go after `cancelGrace`, so it cannot block disposal.
 *
 * An event stream never ends, so it would hold a retired runtime forever and
 * keep serving its old services. Retiring the slot ends it instead, and
 * `EventSource` reconnects. One returned after that ends at once. Any other
 * body still open `staleBodyGrace` after a dev reload ends with an error, and
 * so does one still open when a dispose deadline passes.
 */
/** How long a cancelled body's own cleanup may hold the slot. Tests shorten it. */
export const cancelGrace = { ms: 1_000 }

/** Runs `release` once, when `cancelled` settles or after `cancelGrace`, whichever comes first. */
const afterCancel = (cancelled: Promise<unknown>, release: () => void): void => {
  let done = false
  const once = () => {
    if (done) return
    done = true
    clearTimeout(timer)
    release()
  }
  const timer = setTimeout(once, cancelGrace.ms)
  cancelled.then(once, once)
}

export const holdForBody = (
  slot: Slot,
  response: Response,
  callerRelease?: () => void,
  request?: Request,
): Response => {
  if (response.body === null) {
    callerRelease?.()
    return response
  }
  if (request?.method === "HEAD" || request?.signal.aborted === true) {
    // Held while the source's cleanup runs, since the caller's own hold ends when this returns.
    const releaseSlot = state(slot).drain.hold()
    afterCancel(response.body.cancel(request.signal.reason), () => {
      callerRelease?.()
      releaseSlot()
    })
    return new Response(null, { status: response.status, statusText: response.statusText, headers: response.headers })
  }
  let reader: ReadableStreamDefaultReader<Uint8Array>
  try {
    reader = response.body.getReader()
  } catch (error) {
    callerRelease?.()
    throw new Error(USED_BODY, { cause: error })
  }
  const s = state(slot)
  const releaseSlot = s.drain.hold()
  let held = true
  const release = () => {
    if (!held) return
    held = false
    request?.signal.removeEventListener("abort", onAbort)
    s.bodies.delete(entry)
    callerRelease?.()
    releaseSlot()
  }
  /** Ends the source, and releases once its own cleanup ran, so that still sees its services. */
  const cancelSource = (reason: unknown): Promise<void> => {
    const cancelled = reader.cancel(reason)
    afterCancel(cancelled, release)
    return cancelled
  }
  const onAbort = () => void cancelSource(request?.signal.reason)
  request?.signal.addEventListener("abort", onAbort, { once: true })
  let ended = false
  let out: ReadableStreamDefaultController<Uint8Array> | undefined
  const entry: HeldBody = {
    eventStream: isEventStream(response),
    end: (how, why) => {
      s.bodies.delete(entry)
      if (!ended) {
        ended = true
        if (how === "close") out?.close()
        else out?.error(new Error(why))
      }
      void cancelSource(why)
    },
  }
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      out = controller
    },
    async pull(controller) {
      try {
        const chunk = await reader.read()
        if (ended) return
        if (chunk.done) {
          ended = true
          controller.close()
          release()
        } else {
          controller.enqueue(chunk.value)
        }
      } catch (error) {
        if (!ended) {
          ended = true
          controller.error(error)
        }
        release()
      }
    },
    cancel(reason) {
      ended = true
      return cancelSource(reason)
    },
  })
  if (entry.eventStream ? s.retired : s.expired) entry.end(entry.eventStream ? "close" : "error", REPLACED)
  else s.bodies.add(entry)
  return new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers })
}

const USED_BODY = "seam: the route returned a Response whose body was already read or locked. A body can be sent once, " +
  "so build the Response inside the Effect on each call, with Effect.sync(() => new Response(...)), not Effect.succeed."

const describe = (value: unknown): string =>
  value === null || value === undefined ? String(value) : `${/^[aeiou]/.test(typeof value) ? "an" : "a"} ${typeof value}`

/**
 * Why a route's value cannot be sent, or `undefined` when it can: it is not a
 * Response, or its body was already read. Checked inside the route's program,
 * so the failure is logged and reported like any other.
 */
export const unsendableResponse = (value: unknown): string | undefined => {
  if (typeof value !== "object" || value === null || !("headers" in value) || !("body" in value)) {
    return `seam: the route returned ${describe(value)}, not a Response. Return one, such as Response.json(value).`
  }
  const { body, bodyUsed } = value as Response
  return bodyUsed || body?.locked === true ? USED_BODY : undefined
}

/** Test hook: disposes every slot and empties the registry. */
export const resetAll = async (): Promise<void> => {
  const reg = registry()
  const slots = [...reg.values()]
  reg.clear()
  await Promise.all(slots.map(disposeSlot))
}
