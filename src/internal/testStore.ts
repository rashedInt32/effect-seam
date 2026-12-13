/**
 * The fake request `effect-seam/testing` runs a call in. When a call runs
 * inside it, the request services read and write it instead of Next.js, and
 * navigation throws a marker `SeamTest` turns into a value. Both are keyed on
 * `Symbol.for`, so every copy of seam shares them.
 */
import { AsyncLocalStorage } from "node:async_hooks"
import type { Navigation } from "../Nav.ts"

/**
 * One cache call `SeamTest` recorded instead of sending to Next.js.
 *
 * @since 0.2.0
 */
export type CacheCall =
  | { readonly _tag: "revalidatePath"; readonly path: string; readonly type?: "page" | "layout" }
  | { readonly _tag: "revalidateTag"; readonly tag: string; readonly profile: string | { readonly expire?: number } }
  | { readonly _tag: "updateTag"; readonly tag: string }
  | { readonly _tag: "refresh" }

export interface TestRequest {
  readonly headers: Headers
  readonly jar: Map<string, string>
  readonly cache: Array<CacheCall>
  /** Tasks from `Seam.after`, run once the call finishes. */
  readonly after: Array<() => Promise<void>>
  /** A page, layout or component renders. An action or route handler acts. */
  readonly kind: "render" | "act"
  /** Set to `"after"` while the `Seam.after` tasks run, where Next.js refuses some calls. */
  phase: "call" | "after"
}

const STORE = Symbol.for("effect-seam/test-request")
const NAVIGATED = Symbol.for("effect-seam/test-navigation")

const global = globalThis as { [STORE]?: AsyncLocalStorage<TestRequest> }

export const testRequests: AsyncLocalStorage<TestRequest> = (global[STORE] ??= new AsyncLocalStorage())

export interface TestNavigation {
  readonly [NAVIGATED]: true
  readonly navigation: Navigation
}

export const testNavigation = (navigation: Navigation): TestNavigation => ({ [NAVIGATED]: true, navigation })

export const isTestNavigation = (u: unknown): u is TestNavigation =>
  typeof u === "object" && u !== null && NAVIGATED in u
