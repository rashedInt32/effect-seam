/**
 * seam: Next.js App Router entry points as Effect v4 programs.
 *
 * @since 0.1.0
 */
import type { Effect, Layer } from "effect"
import { type App, type ErrorResponse, type InputMessages, makeApp } from "./App.ts"
import * as Runtime from "./internal/runtime.ts"
import type { RequestContext as Request } from "./Request.ts"

export type {
  Action,
  ActionOptions,
  App,
  Codec,
  DisposeOptions,
  ErrorCodec,
  ErrorResponse,
  GuardedApp,
  Handler,
  InputMessages,
  InputProblem,
  InputRule,
  LayoutOptions,
  LayoutProps,
  PageOptions,
  PageProps,
  ApiProvided,
  RawParams,
  RouteContext,
  RouteError,
  RouteOptions,
} from "./App.ts"
export { after } from "./After.ts"
export { cached } from "./Cached.ts"
export { type CacheAge, cacheControl, type CacheControlOptions } from "./CacheControl.ts"
export { prerenderClock } from "./PrerenderClock.ts"
export { sse, type SseOptions } from "./internal/sse.ts"
export {
  ActionResponse,
  type CacheCall,
  CacheWriter,
  refresh,
  type RevalidateProfile,
  revalidatePath,
  revalidateTag,
  updateTag,
} from "./Cache.ts"
export { type Entry, type ErrorReport, ErrorReporter } from "./ErrorReporter.ts"
export {
  connection,
  cookie,
  type CookieOptions,
  cookies,
  CookieWriter,
  deleteCookie,
  type DeleteCookieOptions,
  header,
  headers,
  type ReadonlyHeaders,
  RequestContext,
  type RequestCookie,
  setCookie,
  testLayer,
} from "./Request.ts"

/**
 * @since 0.1.0
 */
export interface MakeOptions<R = never> {
  /**
   * Registry key for this app. Defaults to `"app"`. Only needed when one
   * process runs more than one seam app.
   */
  readonly key?: string | undefined
  /**
   * The Response for any `App.route` that fails, so every route answers errors
   * in your API's own shape. Return `undefined` to leave one to seam. A route's
   * own `errorResponse` is asked first. It changes what the client sees, never
   * what is logged and reported: a defect always is, and a typed failure is when
   * you answer it with 500 or more.
   *
   * @example
   * export const App = Seam.make(AppLive, {
   *   errorResponse: ({ error, reason, status }) =>
   *     error instanceof Error && "_tag" in error && error._tag === "JobNotFound"
   *       ? Response.json({ error: "No such job" }, { status: 404 })
   *       : Response.json({ error: reason }, { status }),
   * })
   *
   * @since 0.6.0
   */
  readonly errorResponse?: ErrorResponse | undefined
  /**
   * Your own words for what is wrong with a form field or a route's input, in
   * place of seam's English, such as `Required` or `Must be at least 8 characters`.
   * A function from the problem to its message, or an Effect that gives one, for
   * the visitor's language. `undefined` keeps seam's. A message written in the
   * schema always wins.
   *
   * @example
   * Seam.make(AppLive, {
   *   messages: ({ rule, values }) => rule === "required" ? "Pflichtfeld" : undefined,
   * })
   *
   * @since 0.7.0
   */
  readonly messages?: InputMessages | Effect.Effect<InputMessages, never, R | Request> | undefined
}

/**
 * Creates the app from your layer. Call it once, in a module every page,
 * action and route imports, for example `lib/app.ts`.
 *
 * The layer builds lazily on the first request. In `next dev` the latest
 * module evaluation wins, so edits to services take effect on the next
 * request and old runtimes are disposed once idle. In production the first
 * evaluation wins.
 *
 * @example
 * // lib/app.ts
 * import { Seam } from "effect-seam"
 * export const App = Seam.make(AppLive)
 *
 * @since 0.1.0
 */
export const make = <R, ER>(layer: Layer.Layer<R, ER, never>, options?: MakeOptions<NoInfer<R>>): App<R> => {
  const key = options?.key ?? "app"
  Runtime.install(key, layer)
  return makeApp<R>(key, undefined, options)
}
