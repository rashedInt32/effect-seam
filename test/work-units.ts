// Next keeps its work-unit store on globalThis under this key. Outside its
// server it holds a stub, so this puts a real store there, as Next's server does.
import { AsyncLocalStorage } from "node:async_hooks"
import { createRequire } from "node:module"
// Imports load first, and next/server loads Next's store, so `registeredByNext` checks Next's own key.
import "../src/internal/host.ts"

export interface WorkUnit {
  readonly type: string
  readonly stagedRendering?: unknown
}

const nextVersion = (createRequire(import.meta.url)("next/package.json") as { readonly version: string }).version
const key = Symbol.for(`@next/work-unit-async-storage@${nextVersion}`)
const routeKey = Symbol.for(`@next/work-async-storage@${nextVersion}`)

export const registeredByNext = Object.getOwnPropertySymbols(globalThis).includes(key)
export const workUnits = new AsyncLocalStorage<WorkUnit>()
;(globalThis as Record<symbol, unknown>)[key] = workUnits

/** The store that knows which route Next.js is serving, such as `/jobs/[id]`. */
export const routeRegisteredByNext = Object.getOwnPropertySymbols(globalThis).includes(routeKey)
export const servedRoutes = new AsyncLocalStorage<{ readonly route: string }>()
;(globalThis as Record<symbol, unknown>)[routeKey] = servedRoutes
