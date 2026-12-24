/**
 * `App.route`: a request decoded against the route's schemas, and a Response
 * for every way its program can end. See SPEC D7 and D13.
 */
import { Cause, Effect, Exit } from "effect"
import type * as ActionResult from "../ActionResult.ts"
import type { RouteContext, RouteOptions } from "../App.ts"
import { routeKey } from "./api.ts"
import * as Body from "./body.ts"
import { type Guards, split, withRequestServices } from "./call.ts"
import * as Decode from "./decode.ts"
import { findNavigation, navigationResponse, rethrowNextErrors } from "./exit.ts"
import type { NextRouteContext } from "./exports.ts"
import { holdForBody, unsendableResponse } from "./heldBody.ts"
import { prerendering } from "./host.ts"
import { observe, parentFrom } from "./observe.ts"
import * as Runtime from "./runtime.ts"
import { snapshot } from "./snapshot.ts"

type RouteFn = (request: Request, context: RouteContext<unknown, unknown, unknown>) => Effect.Effect<Response, unknown, unknown>

/** A route request whose query or body seam refused before the handler ran. Internal, like InvalidInputFailure. */
class RouteInputFailure {
  constructor(readonly response: Response) {}
}

const invalidInputResponse = (issues: ReadonlyArray<ActionResult.Issue>): Response =>
  Response.json({ _tag: "InvalidInput", issues }, { status: 400 })

const refuse = (failure: Decode.InvalidInputFailure): RouteInputFailure =>
  new RouteInputFailure(invalidInputResponse(failure.issues))

/**
 * The answer to a route that failed: the navigation's response, Next's
 * control flow rethrown, 499 when the client left, else 500. The program
 * logged its own failure through the app logger. One that never ran, such as
 * when the app layer fails to build, has no app logger, so it goes to stderr.
 */
const failureResponse = (
  cause: Cause.Cause<unknown>,
  request: Request,
  slot: Runtime.Slot,
  ran: boolean,
): Response => {
  const nav = findNavigation(cause)
  if (nav) return navigationResponse(nav, request)
  rethrowNextErrors(cause)
  // App.dispose's timeout cut the call off, so it answers like a call that came after.
  if (Runtime.ending(slot).aborted && !request.signal.aborted && Cause.hasInterruptsOnly(cause)) {
    return Runtime.serviceUnavailable()
  }
  if (!ran) console.error(Cause.pretty(cause))
  if (request.signal.aborted) return new Response(null, { status: 499 })
  return new Response("Internal Server Error", { status: 500 })
}

/**
 * The request's path, for a route's span. Next.js counts `request.url` as
 * request data, and a read while it prerenders a GET route makes the route
 * dynamic. `nextUrl.pathname` is not request data, so it is read instead
 * when the request has one.
 */
const pathOf = (request: Request): string =>
  (request as { readonly nextUrl?: { readonly pathname: string } }).nextUrl?.pathname ?? new URL(request.url).pathname

/** Builds `App.route` for one app key and its guards. The types are in `App.ts`. */
export const makeRoute = (key: string, guards: Guards) => (
  optionsOrHandler: RouteOptions | Effect.Effect<Response, unknown, unknown> | RouteFn,
  maybeHandler?: Effect.Effect<Response, unknown, unknown> | RouteFn,
) => {
  const [options, handler] = split<RouteOptions, Effect.Effect<Response, unknown, unknown> | RouteFn>(optionsOrHandler, maybeHandler)
  const decodeParams = Decode.paramsDecoder(options.params, "params")
  const decodeSearch = options.searchParams === undefined ? undefined : Decode.queryDecoder(options.searchParams)
  const decodeBody = options.body === undefined ? undefined : Decode.inputDecoder(options.body)
  const maxBodySize = options.maxBodySize ?? Body.DEFAULT_MAX_BODY_SIZE
  // NaN passes every size check, so a cap read from an unset env var would turn the cap off.
  if (typeof maxBodySize !== "number" || !Number.isFinite(maxBodySize) || maxBodySize < 0) {
    throw new Error(`seam: maxBodySize must be a finite number of bytes, zero or more. Got ${String(maxBodySize)}.`)
  }
  const readBody = (request: Request): Effect.Effect<unknown, RouteInputFailure> =>
    Effect.flatMap(Effect.promise(() => Body.readBody(request, maxBodySize)), (read) => {
      switch (read._tag) {
        case "Parsed":
          return Effect.mapError(decodeBody!(read.value), refuse)
        case "TooLarge":
          return Effect.fail(new RouteInputFailure(new Response("Payload Too Large", { status: 413 })))
        case "Unsupported":
          return Effect.fail(new RouteInputFailure(new Response("Unsupported Media Type", { status: 415 })))
        case "CrossSite":
          return Effect.fail(new RouteInputFailure(new Response("Forbidden", { status: 403 })))
        case "Malformed":
          return Effect.fail(new RouteInputFailure(invalidInputResponse([{ message: read.message, path: [] }])))
      }
    })
  return async (request: Request, context?: NextRouteContext): Promise<Response> => {
    const snap = snapshot()
    const rawParams = await context?.params
    // False when the program never ran, such as when the app layer fails to build.
    let ran = false
    let ending: AbortSignal | undefined
    const decodeAndHandle = Effect.gen(function*() {
      const params = yield* decodeParams(rawParams ?? {})
      const searchParams = decodeSearch === undefined
        ? undefined
        : yield* Effect.mapError(decodeSearch(Body.searchRecord(request.url)), refuse)
      const body = decodeBody === undefined ? undefined : yield* readBody(request)
      const response = yield* (Effect.isEffect(handler)
        ? handler
        : Effect.suspend(() => handler(request, { params, searchParams, body })))
      // Checked here, inside the span, so a response seam cannot send is logged and reported.
      const unsendable = unsendableResponse(response)
      return unsendable === undefined ? response : yield* Effect.die(new Error(unsendable))
    })
    // Guards run before the query and body are read, so an anonymous caller gets the guard's answer.
    const program = Effect.suspend(() => {
      ran = true
      return guards(decodeAndHandle)
    }).pipe(
      Effect.catchIf((error): error is RouteInputFailure => error instanceof RouteInputFailure, (refused) =>
        Effect.succeed(refused.response)),
      observe("route", { key,
        span: () => {
          const path = pathOf(request)
          const pattern = routeKey(path, rawParams)
          return {
            name: `${request.method} ${pattern}`,
            kind: "server",
            attributes: { "http.request.method": request.method, "url.path": path, "http.route": pattern },
            // A prerender has no caller to continue a trace from. Next.js's
            // store for it is only reachable in the call's own context.
            parent: snap(prerendering) ? undefined : parentFrom(request.headers.get("traceparent")),
          }
        },
        annotations: { "seam.entry": "route", "http.request.method": request.method },
        mayInterrupt: () => request.signal.aborted || ending?.aborted === true,
        log: true,
      }),
    )
    const served = Runtime.withSlot(key, async (slot, runtime) => {
      ending = Runtime.ending(slot)
      const exit = await runtime.runPromiseExit(
        withRequestServices(program, "route", snap, slot),
        { signal: request.signal },
      )
      return Exit.isSuccess(exit)
        ? holdForBody(slot, exit.value, request)
        : failureResponse(exit.cause, request, slot, ran)
    })
    // After App.dispose a route answers 503, where a page throws.
    return served.catch(Runtime.unavailable)
  }
}
