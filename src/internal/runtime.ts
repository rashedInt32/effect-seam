/**
 * The runtime slot. See SPEC D1.
 *
 * Next.js evaluates the app module once per bundler layer, and again after
 * every edit in dev. There is no server-side hot reload hook. So:
 *
 * - development: the latest evaluation wins. Each call reads the slot when it
 *   starts. A replaced runtime is disposed once its in-flight calls finish.
 * - production: the first evaluation wins and is never replaced.
 *
 * The registry lives on globalThis because seam itself is loaded once per
 * bundler layer too.
 */
import { type Layer, ManagedRuntime } from "effect"

export type Mode = "development" | "production"

export const currentMode = (): Mode => process.env.NODE_ENV === "production" ? "production" : "development"

export interface Slot {
  readonly key: string
  readonly generation: number
  /** Built from whichever module copy installed it. Typed per App at the call site. */
  readonly runtime: ManagedRuntime.ManagedRuntime<unknown, unknown>
  /** Per-slot cache for resources derived from the runtime, such as API handlers. */
  readonly derived: Map<unknown, unknown>
  readonly cleanups: Array<() => Promise<void>>
  inflight: number
  retired: boolean
  disposed: boolean
}

const REGISTRY = Symbol.for("@rashed.parvez/seam/registry")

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

const disposeSlot = async (slot: Slot): Promise<void> => {
  if (slot.disposed) return
  slot.disposed = true
  for (const cleanup of slot.cleanups.splice(0)) {
    await cleanup().catch(() => undefined)
  }
  await slot.runtime.dispose()
}

/** Installs a runtime for `key`. Lazy: the layer builds on the first call. */
export const install = <R, ER>(key: string, layer: Layer.Layer<R, ER, never>, mode: Mode = currentMode()): Slot => {
  const reg = registry()
  const previous = reg.get(key)
  if (previous !== undefined && mode === "production") return previous
  const slot: Slot = {
    key,
    generation: (previous?.generation ?? 0) + 1,
    runtime: ManagedRuntime.make(layer) as ManagedRuntime.ManagedRuntime<unknown, unknown>,
    derived: new Map(),
    cleanups: [],
    inflight: 0,
    retired: false,
    disposed: false,
  }
  reg.set(key, slot)
  if (previous !== undefined) {
    previous.retired = true
    if (previous.inflight === 0) void disposeSlot(previous)
  }
  return slot
}

/** Runs `f` on the current slot for `key`, holding it alive until `f` settles. */
export const withSlot = async <A>(key: string, f: (slot: Slot) => Promise<A>): Promise<A> => {
  const slot = registry().get(key)
  if (slot === undefined) {
    throw new Error(`seam: no app is registered under the key "${key}". Call Seam.make first.`)
  }
  slot.inflight++
  try {
    return await f(slot)
  } finally {
    slot.inflight--
    if (slot.retired && slot.inflight === 0) void disposeSlot(slot)
  }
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
