/**
 * The caller's async context, captured when a seam call starts. Next.js finds
 * the request through AsyncLocalStorage, and a fiber may resume in another
 * request's context, so request reads run inside the captured one.
 */
import { AsyncLocalStorage } from "node:async_hooks"

/** Runs a function inside the async context captured when the seam call started. */
export type Snapshot = <T>(fn: () => T) => T

/** Captures the caller's async context. Call it synchronously at the start of a seam call. */
export const snapshot = (): Snapshot => {
  const run = AsyncLocalStorage.snapshot()
  return (fn) => run(fn)
}
