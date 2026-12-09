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
import { type Layer, ManagedRuntime } from "effect"

export type Mode = "development" | "production"

export const currentMode = (): Mode => process.env.NODE_ENV === "production" ? "production" : "development"

export type AnyRuntime = ManagedRuntime.ManagedRuntime<unknown, unknown>

export interface Slot {
  readonly key: string
  readonly generation: number
  readonly layer: Layer.Layer<unknown, unknown, never>
  /** Built from whichever module copy installed it. Typed per App at the call site. Replaced after a failed build. */
  runtime: AnyRuntime
  /** Per-slot cache for resources derived from the runtime, such as API handlers. */
  readonly derived: Map<unknown, unknown>
  readonly cleanups: Array<() => Promise<void>>
  /** Run when the slot is retired: they end held event streams, which would otherwise never finish. */
  readonly closers: Set<() => void>
  inflight: number
  retired: boolean
  disposed: boolean
}

const REGISTRY = Symbol.for("effect-seam/registry")

type Registry = Map<string, Slot>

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

const disposeSlot = async (slot: Slot): Promise<void> => {
  if (slot.disposed) return
  slot.disposed = true
  for (const cleanup of slot.cleanups.splice(0)) {
    await cleanup().catch(() => undefined)
  }
  await disposeRuntime(slot.runtime)
}

const makeRuntime = (layer: Layer.Layer<unknown, unknown, never>): AnyRuntime => ManagedRuntime.make(layer)

/** Installs a runtime for `key`. Lazy: the layer builds on the first call. */
export const install = <R, ER>(key: string, layer: Layer.Layer<R, ER, never>, mode: Mode = currentMode()): Slot => {
  const reg = registry()
  const previous = reg.get(key)
  if (previous !== undefined && mode === "production") return previous
  const anyLayer = layer as Layer.Layer<unknown, unknown, never>
  const slot: Slot = {
    key,
    generation: (previous?.generation ?? 0) + 1,
    layer: anyLayer,
    runtime: makeRuntime(anyLayer),
    derived: new Map(),
    cleanups: [],
    closers: new Set(),
    inflight: 0,
    retired: false,
    disposed: false,
  }
  reg.set(key, slot)
  if (previous !== undefined) {
    previous.retired = true
    // An event stream never ends on its own, so end it: the browser reconnects to the new runtime.
    for (const close of [...previous.closers]) close()
    if (previous.inflight === 0) void disposeSlot(previous)
  }
  return slot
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
  slot.inflight++
  const runtime = slot.runtime
  let failed = false
  try {
    if (runtime.cachedContext === undefined) {
      failed = await runtime.context().then(() => false, () => true)
      if (failed && slot.runtime === runtime && !slot.disposed) {
        slot.runtime = makeRuntime(slot.layer)
        slot.derived.clear()
      }
    }
    return await f(slot, runtime)
  } finally {
    if (failed && slot.runtime !== runtime) void disposeRuntime(runtime)
    slot.inflight--
    if (slot.retired && slot.inflight === 0) void disposeSlot(slot)
  }
}

/**
 * Keeps `slot` alive until the returned release runs, so a dev reload
 * disposes its runtime only after the work ends. Release is idempotent.
 */
export const hold = (slot: Slot): (() => void) => {
  slot.inflight++
  let held = true
  return () => {
    if (!held) return
    held = false
    slot.inflight--
    if (slot.retired && slot.inflight === 0) void disposeSlot(slot)
  }
}

const isEventStream = (response: Response): boolean =>
  (response.headers.get("content-type") ?? "").toLowerCase().startsWith("text/event-stream")

/**
 * In dev, holds the slot until a response body finishes, so a reload never
 * disposes the runtime under a live stream. Production never replaces a
 * runtime, so it returns the response untouched. `onDone` runs once, when
 * the hold ends, or at once when there is nothing to hold.
 *
 * Next answers HEAD with the GET handler and never reads the body, and it
 * may drop the body of a client that already left. So a HEAD request gets no
 * hold, and an aborted request releases it and cancels the body.
 *
 * An event stream never ends, so it would hold a replaced runtime forever and
 * keep serving its old services. A reload ends it instead, and `EventSource`
 * reconnects to the new runtime.
 */
export const holdForBody = (
  slot: Slot,
  response: Response,
  onDone?: () => void,
  request?: Request,
): Response => {
  if (
    currentMode() === "production" || response.body === null || request?.method === "HEAD" ||
    request?.signal.aborted === true
  ) {
    onDone?.()
    return response
  }
  const releaseSlot = hold(slot)
  let held = true
  const release = () => {
    if (!held) return
    held = false
    request?.signal.removeEventListener("abort", onAbort)
    slot.closers.delete(closeOnReload)
    onDone?.()
    releaseSlot()
  }
  const reader = response.body.getReader()
  const onAbort = () => {
    release()
    reader.cancel(request?.signal.reason).catch(() => undefined)
  }
  request?.signal.addEventListener("abort", onAbort, { once: true })
  let ended = false
  let out: ReadableStreamDefaultController<Uint8Array> | undefined
  const end = (finish: (controller: ReadableStreamDefaultController<Uint8Array>) => void) => {
    if (ended) return
    ended = true
    if (out !== undefined) finish(out)
  }
  const closeOnReload = () => {
    end((controller) => controller.close())
    slot.closers.delete(closeOnReload)
    // Release once the stream's own cleanup ran, so it still sees its services.
    void reader.cancel("seam: the app runtime was replaced").catch(() => undefined).then(release)
  }
  if (isEventStream(response)) slot.closers.add(closeOnReload)
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      out = controller
    },
    async pull(controller) {
      try {
        const chunk = await reader.read()
        if (ended) return
        if (chunk.done) {
          end(() => controller.close())
          release()
        } else {
          controller.enqueue(chunk.value)
        }
      } catch (error) {
        end(() => controller.error(error))
        release()
      }
    },
    cancel(reason) {
      ended = true
      release()
      return reader.cancel(reason)
    },
  })
  return new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers })
}

/** Test hook: the current slot for a key. */
export const currentSlot = (key: string): Slot | undefined => registry().get(key)

/** Test hook: disposes every slot and empties the registry. */
export const resetAll = async (): Promise<void> => {
  const reg = registry()
  const slots = [...reg.values()]
  reg.clear()
  await Promise.all(slots.map(disposeSlot))
}
