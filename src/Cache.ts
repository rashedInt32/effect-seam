/**
 * Next.js cache invalidation as Effects, typed by where Next allows each one.
 *
 * - `revalidatePath` and `revalidateTag` need `CacheWriter`, which actions and
 *   route handlers provide.
 * - `updateTag` and `refresh` need `ActionResponse`, which only actions
 *   provide.
 *
 * A page or layout gets neither, since invalidating during a render fails.
 *
 * @since 0.2.0
 */
import { Context, Effect } from "effect"
// `#next/...` is mapped in package.json, like `#next/headers`.
import * as NextCache from "#next/cache"
import { type CacheCall, testRequests } from "./internal/testStore.ts"
import type { Snapshot } from "./Request.ts"

export type { CacheCall } from "./internal/testStore.ts"

/**
 * How long stale content may be served after `revalidateTag`: a `cacheLife`
 * profile name such as `"max"`, or an object with `expire` in seconds.
 *
 * @since 0.2.0
 */
export type RevalidateProfile = string | { readonly expire?: number }

/**
 * Invalidates cached data. Provided to actions and route handlers.
 *
 * @since 0.2.0
 */
export class CacheWriter extends Context.Service<CacheWriter, {
  readonly revalidatePath: (path: string, type?: "page" | "layout") => Effect.Effect<void>
  readonly revalidateTag: (tag: string, profile: RevalidateProfile) => Effect.Effect<void>
}>()("effect-seam/CacheWriter") {}

/**
 * Shapes what an action's response carries back. Provided to actions only.
 *
 * @since 0.2.0
 */
export class ActionResponse extends Context.Service<ActionResponse, {
  readonly updateTag: (tag: string) => Effect.Effect<void>
  readonly refresh: Effect.Effect<void>
}>()("effect-seam/ActionResponse") {}

/**
 * Marks the data for a path stale. For a route pattern with dynamic
 * segments, such as `/jobs/[id]`, pass `"page"` or `"layout"`.
 *
 * @since 0.2.0
 */
export const revalidatePath = (path: string, type?: "page" | "layout"): Effect.Effect<void, never, CacheWriter> =>
  Effect.gen(function*() {
    const writer = yield* CacheWriter
    yield* writer.revalidatePath(path, type)
  })

/**
 * Marks tagged data stale. The next request serves stale data while it
 * refreshes. The default profile is `"max"`, as Next.js recommends. Pass
 * `{ expire: 0 }` to drop the data at once, or use `updateTag` in an action.
 *
 * @since 0.2.0
 */
export const revalidateTag = (tag: string, profile: RevalidateProfile = "max"): Effect.Effect<void, never, CacheWriter> =>
  Effect.gen(function*() {
    const writer = yield* CacheWriter
    yield* writer.revalidateTag(tag, profile)
  })

/**
 * Expires tagged data at once, so the action's response shows the change.
 * For read-your-own-writes after a mutation.
 *
 * @since 0.2.0
 */
export const updateTag = (tag: string): Effect.Effect<void, never, ActionResponse> =>
  Effect.gen(function*() {
    const response = yield* ActionResponse
    yield* response.updateTag(tag)
  })

/**
 * Reruns the current route's dynamic work in the action's response, without
 * invalidating cached data.
 *
 * @since 0.2.0
 */
export const refresh: Effect.Effect<void, never, ActionResponse> = Effect.gen(function*() {
  const response = yield* ActionResponse
  yield* response.refresh
})

/** Runs a Next.js cache call in the request's context, or records it inside `SeamTest`. */
const call = (snap: Snapshot, record: CacheCall, live: () => void): Effect.Effect<void> =>
  Effect.sync(() =>
    snap(() => {
      const test = testRequests.getStore()
      if (test === undefined) live()
      else test.cache.push(record)
    })
  )

/** The live CacheWriter for one call. */
export const liveCacheWriter = (snap: Snapshot): CacheWriter["Service"] =>
  CacheWriter.of({
    revalidatePath: (path, type) =>
      call(
        snap,
        type === undefined ? { _tag: "revalidatePath", path } : { _tag: "revalidatePath", path, type },
        () => type === undefined ? NextCache.revalidatePath(path) : NextCache.revalidatePath(path, type),
      ),
    revalidateTag: (tag, profile) =>
      call(snap, { _tag: "revalidateTag", tag, profile }, () => NextCache.revalidateTag(tag, profile)),
  })

/** The live ActionResponse for one call. */
export const liveActionResponse = (snap: Snapshot): ActionResponse["Service"] =>
  ActionResponse.of({
    updateTag: (tag) => call(snap, { _tag: "updateTag", tag }, () => NextCache.updateTag(tag)),
    refresh: call(snap, { _tag: "refresh" }, () => NextCache.refresh()),
  })
