/**
 * Request data as Effects. See SPEC D4.
 *
 * Reads are lazy: nothing touches `next/headers` until a handler asks, so a
 * page stays static unless it reads request data. Every read runs inside an
 * AsyncLocalStorage snapshot taken when the seam call started, so it always
 * sees its own request.
 *
 * @since 0.1.0
 */
import { AsyncLocalStorage } from "node:async_hooks"
import { Context, Effect, Layer } from "effect"
// `#next/...` is mapped in package.json. Next's server bundles match the
// `react-server` condition and get the bare specifier, which Next aliases per
// layer. Node and vitest get the `.js` file, which plain ESM can resolve.
import { cookies as nextCookies, headers as nextHeaders } from "#next/headers"
import { connection as nextConnection } from "#next/server"
import { ActionResponse, CacheWriter } from "./Cache.ts"
import { testRequests } from "./internal/testStore.ts"

/**
 * Read-only request headers.
 *
 * @since 0.1.0
 */
export type ReadonlyHeaders = Omit<Headers, "append" | "delete" | "set">

/**
 * One request cookie.
 *
 * @since 0.1.0
 */
export interface RequestCookie {
  readonly name: string
  readonly value: string
}

/**
 * Options for `setCookie`.
 *
 * @since 0.1.0
 */
export interface CookieOptions {
  readonly path?: string
  readonly domain?: string
  readonly maxAge?: number
  readonly expires?: Date | number
  readonly httpOnly?: boolean
  readonly secure?: boolean
  readonly sameSite?: "strict" | "lax" | "none" | boolean
  readonly priority?: "low" | "medium" | "high"
  readonly partitioned?: boolean
}

/**
 * Read access to the current request. Provided to every seam handler.
 *
 * @since 0.1.0
 */
export class RequestContext extends Context.Service<RequestContext, {
  readonly headers: Effect.Effect<ReadonlyHeaders>
  readonly cookies: Effect.Effect<ReadonlyArray<RequestCookie>>
  /** Waits for a real request, like Next's `connection()`. */
  readonly connection: Effect.Effect<void>
  /** Schedules a task for after the response. Use `Seam.after`. */
  readonly after: (task: () => Promise<void>) => Effect.Effect<void>
}>()("effect-seam/RequestContext") {}

/**
 * Write access to response cookies. Provided only to server actions and route
 * handlers, because Next.js forbids cookie writes while rendering a page.
 *
 * @since 0.1.0
 */
export class CookieWriter extends Context.Service<CookieWriter, {
  readonly set: (name: string, value: string, options?: CookieOptions) => Effect.Effect<void>
  readonly delete: (name: string, options?: DeleteCookieOptions) => Effect.Effect<void>
}>()("effect-seam/CookieWriter") {}

/**
 * Where the cookie to delete was set. A cookie set with a `path` or `domain`
 * is only removed by a delete with the same ones.
 *
 * @since 0.1.0
 */
export interface DeleteCookieOptions {
  readonly path?: string
  readonly domain?: string
}

/**
 * All request headers.
 *
 * @since 0.1.0
 */
export const headers: Effect.Effect<ReadonlyHeaders, never, RequestContext> = Effect.gen(function*() {
  const request = yield* RequestContext
  return yield* request.headers
})

/**
 * One request header, or `undefined` when it is missing.
 *
 * @since 0.1.0
 */
export const header = (name: string): Effect.Effect<string | undefined, never, RequestContext> =>
  Effect.map(headers, (all) => all.get(name) ?? undefined)

/**
 * All request cookies.
 *
 * @since 0.1.0
 */
export const cookies: Effect.Effect<ReadonlyArray<RequestCookie>, never, RequestContext> = Effect.gen(function*() {
  const request = yield* RequestContext
  return yield* request.cookies
})

/**
 * Waits for an incoming request, through Next's `connection()`. Everything
 * after it renders at request time, never in a prerender. Use it under Cache
 * Components, where `export const dynamic = "force-dynamic"` is not allowed,
 * before reading the time, random values or anything else that must be fresh.
 *
 * @example
 * yield* Seam.connection
 * const now = yield* DateTime.now
 *
 * @since 0.2.0
 */
export const connection: Effect.Effect<void, never, RequestContext> = Effect.gen(function*() {
  const request = yield* RequestContext
  yield* request.connection
})

/**
 * One request cookie value, or `undefined` when it is missing.
 *
 * @since 0.1.0
 */
export const cookie = (name: string): Effect.Effect<string | undefined, never, RequestContext> =>
  Effect.map(cookies, (all) => all.find((c) => c.name === name)?.value)

/**
 * Sets a response cookie. Only server actions and route handlers provide
 * `CookieWriter`, so calling this from a page is a type error.
 *
 * @since 0.1.0
 */
export const setCookie = (
  name: string,
  value: string,
  options?: CookieOptions,
): Effect.Effect<void, never, CookieWriter> =>
  Effect.gen(function*() {
    const writer = yield* CookieWriter
    yield* writer.set(name, value, options)
  })

/**
 * Deletes a response cookie. Server actions and route handlers only. Pass the
 * `path` or `domain` the cookie was set with.
 *
 * @since 0.1.0
 */
export const deleteCookie = (name: string, options?: DeleteCookieOptions): Effect.Effect<void, never, CookieWriter> =>
  Effect.gen(function*() {
    const writer = yield* CookieWriter
    yield* writer.delete(name, options)
  })

/** Runs a function inside the async context captured when the seam call started. */
export type Snapshot = <T>(fn: () => T) => T

/** Captures the caller's async context. Call it synchronously at the start of a seam call. */
export const snapshot = (): Snapshot => {
  const run = AsyncLocalStorage.snapshot()
  return (fn) => run(fn)
}

// A property on the service, not a WeakMap entry: a WeakMap set costs about 0.4 µs per request.
const SNAPSHOT = Symbol.for("effect-seam/snapshot")

type WithSnapshot = RequestContext["Service"] & { readonly [SNAPSHOT]?: Snapshot }

/** The async context of the seam call that built this RequestContext, for `Seam.cached`. */
export const snapshotOf = (request: RequestContext["Service"]): Snapshot | undefined => (request as WithSnapshot)[SNAPSHOT]

/**
 * The live RequestContext for one call. Inside `SeamTest`, it reads the fake
 * request instead of Next.js.
 */
export const liveRequestContext = (
  snap: Snapshot,
  after: (task: () => Promise<void>) => Effect.Effect<void>,
): RequestContext["Service"] =>
  RequestContext.of({
    [SNAPSHOT]: snap,
    headers: Effect.promise(() =>
      snap(async () => {
        const test = testRequests.getStore()
        return test === undefined ? nextHeaders() : test.headers
      })
    ),
    cookies: Effect.promise(() =>
      snap(async () => {
        const test = testRequests.getStore()
        if (test !== undefined) return [...test.jar].map(([name, value]) => ({ name, value }))
        return (await nextCookies()).getAll().map((c) => ({ name: c.name, value: c.value }))
      })
    ),
    connection: Effect.promise(() => snap(() => testRequests.getStore() === undefined ? nextConnection() : Promise.resolve())),
    after,
  } as WithSnapshot)

/** The live CookieWriter for one call. Inside `SeamTest`, it writes the fake jar. */
export const liveCookieWriter = (snap: Snapshot): CookieWriter["Service"] =>
  CookieWriter.of({
    set: (name, value, options) =>
      Effect.promise(() =>
        snap(async () => {
          const test = testRequests.getStore()
          if (test !== undefined) return void test.jar.set(name, value)
          const jar = await nextCookies()
          if (options === undefined) jar.set(name, value)
          else jar.set(name, value, options)
        })
      ),
    delete: (name, options) =>
      Effect.promise(() =>
        snap(async () => {
          const test = testRequests.getStore()
          if (test !== undefined) return void test.jar.delete(name)
          const jar = await nextCookies()
          if (options === undefined) jar.delete(name)
          else jar.delete({ name, ...options })
        })
      ),
  })

/**
 * Request services built from plain values, for unit tests without Next.js.
 * Cookie writes update the same jar, so later `cookie` reads see them. The
 * cache services do nothing. Use `SeamTest` to see which cache calls ran.
 * `Seam.after` work runs at once.
 *
 * @since 0.1.0
 */
export const testLayer = (init: {
  readonly headers?: Record<string, string> | Headers
  readonly cookies?: Record<string, string>
} = {}): Layer.Layer<RequestContext | CookieWriter | CacheWriter | ActionResponse> => {
  const requestHeaders = new Headers(init.headers)
  const jar = new Map(Object.entries(init.cookies ?? {}))
  return Layer.mergeAll(
    Layer.succeed(
      RequestContext,
      RequestContext.of({
        headers: Effect.sync(() => requestHeaders),
        cookies: Effect.sync(() => [...jar].map(([name, value]) => ({ name, value }))),
        connection: Effect.void,
        after: (task) => Effect.promise(task),
      }),
    ),
    Layer.succeed(
      CookieWriter,
      CookieWriter.of({
        set: (name, value) =>
          Effect.sync(() => {
            jar.set(name, value)
          }),
        delete: (name) =>
          Effect.sync(() => {
            jar.delete(name)
          }),
      }),
    ),
    Layer.succeed(CacheWriter, CacheWriter.of({ revalidatePath: () => Effect.void, revalidateTag: () => Effect.void })),
    Layer.succeed(ActionResponse, ActionResponse.of({ updateTag: () => Effect.void, refresh: Effect.void })),
  )
}
