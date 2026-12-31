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
import { Context, Effect, Layer } from "effect"
import { ActionResponse, CacheWriter } from "./Cache.ts"
import { fakeRequest } from "./internal/fakeRequest.ts"
import { host } from "./internal/host.ts"
import type { Snapshot } from "./internal/snapshot.ts"

/**
 * The request's headers. The type is a `Headers`, as Next's own is, so it fits
 * what takes one, such as an auth SDK. Next.js throws if you write to them.
 *
 * @since 0.1.0
 */
export type ReadonlyHeaders = Headers & {
  /** @deprecated Request headers are read-only, so this throws. */
  append(...args: ReadonlyArray<unknown>): void
  /** @deprecated Request headers are read-only, so this throws. */
  delete(...args: ReadonlyArray<unknown>): void
  /** @deprecated Request headers are read-only, so this throws. */
  set(...args: ReadonlyArray<unknown>): void
}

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
  readonly path?: string | undefined
  readonly domain?: string | undefined
  readonly maxAge?: number | undefined
  readonly expires?: Date | number | undefined
  readonly httpOnly?: boolean | undefined
  readonly secure?: boolean | undefined
  readonly sameSite?: "strict" | "lax" | "none" | boolean | undefined
  readonly priority?: "low" | "medium" | "high" | undefined
  readonly partitioned?: boolean | undefined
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
  /**
   * Schedules a task for after the response. Use `Seam.after`. The task may
   * be given a signal that aborts when the app is disposed under it.
   */
  readonly after: (task: (signal?: AbortSignal) => Promise<void>) => Effect.Effect<void>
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
  readonly path?: string | undefined
  readonly domain?: string | undefined
}

/**
 * All request headers.
 *
 * @since 0.1.0
 */
export const headers: Effect.Effect<ReadonlyHeaders, never, RequestContext> = RequestContext.use((request) =>
  request.headers
)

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
export const cookies: Effect.Effect<ReadonlyArray<RequestCookie>, never, RequestContext> = RequestContext.use((
  request,
) => request.cookies)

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
export const connection: Effect.Effect<void, never, RequestContext> = RequestContext.use((request) =>
  request.connection
)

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
): Effect.Effect<void, never, CookieWriter> => CookieWriter.use((writer) => writer.set(name, value, options))

/**
 * Deletes a response cookie. Server actions and route handlers only. Pass the
 * `path` or `domain` the cookie was set with.
 *
 * @since 0.1.0
 */
export const deleteCookie = (name: string, options?: DeleteCookieOptions): Effect.Effect<void, never, CookieWriter> =>
  CookieWriter.use((writer) => writer.delete(name, options))

// A property on the service, not a WeakMap entry: a WeakMap set costs about 0.4 µs per request.
const SNAPSHOT = Symbol.for("effect-seam/snapshot")

const ORIGIN = Symbol.for("effect-seam/origin")

/** The request a route answers, and its Next.js pattern, such as `/jobs/[id]`. For error reports. See SPEC D37. */
export interface Origin {
  readonly request: Request
  readonly route: () => string
}

type WithSnapshot = RequestContext["Service"] & { readonly [SNAPSHOT]?: Snapshot; readonly [ORIGIN]?: Origin | undefined }

/** The route request behind this RequestContext, also from a stream or `after` work the route started. */
export const originOf = (request: RequestContext["Service"]): Origin | undefined => (request as WithSnapshot)[ORIGIN]

/** The async context of the seam call that built this RequestContext, for `Seam.cached`. */
export const snapshotOf = (request: RequestContext["Service"]): Snapshot | undefined => (request as WithSnapshot)[SNAPSHOT]

/**
 * The live RequestContext for one call. Inside `SeamTest`, it reads the fake
 * request instead of Next.js.
 */
export const liveRequestContext = (
  snap: Snapshot,
  after: (task: (signal?: AbortSignal) => Promise<void>) => Effect.Effect<void>,
  origin?: Origin,
): RequestContext["Service"] =>
  RequestContext.of({
    [SNAPSHOT]: snap,
    [ORIGIN]: origin,
    headers: Effect.promise(() => snap(() => host().headers())),
    cookies: Effect.promise(() => snap(() => host().cookies())),
    connection: Effect.promise(() => snap(() => host().connection())),
    after,
  } as WithSnapshot)

/**
 * The live CookieWriter for one call. Inside `SeamTest`, it writes the fake jar.
 * Once the client has left and `after` work waits, Next.js refuses a cookie.
 * Nobody would get it, so it must not stop a route between two writes. See SPEC D35.
 */
export const liveCookieWriter = (snap: Snapshot, origin?: Origin): CookieWriter["Service"] => {
  const write = (f: () => Promise<void>) =>
    Effect.promise(() =>
      snap(f).catch((error) => {
        if (origin?.request.signal.aborted !== true) throw error
      })
    )
  return CookieWriter.of({
    set: (name, value, options) => write(() => host().setCookie(name, value, options)),
    delete: (name, options) => write(() => host().deleteCookie(name, options)),
  })
}

/**
 * Request services built from plain values, for unit tests without Next.js.
 * A `cookie` header fills the jar, and `cookies` show in the header.
 * Cookie writes update the same jar, so later `cookie` reads see them. The
 * cache services do nothing. Use `SeamTest` to see which cache calls ran.
 * `Seam.after` work runs at once.
 *
 * @since 0.1.0
 */
export const testLayer = (init: {
  readonly headers?: Record<string, string> | Headers | undefined
  readonly cookies?: Record<string, string> | undefined
} = {}): Layer.Layer<RequestContext | CookieWriter | CacheWriter | ActionResponse> => {
  const { headers: requestHeaders, jar } = fakeRequest(init)
  return Layer.mergeAll(
    Layer.succeed(
      RequestContext,
      RequestContext.of({
        headers: Effect.sync(() => requestHeaders),
        cookies: Effect.sync(() => [...jar].map(([name, value]) => ({ name, value }))),
        connection: Effect.void,
        after: (task) => Effect.promise(() => task()),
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
