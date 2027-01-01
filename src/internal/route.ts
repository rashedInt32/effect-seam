/**
 * `App.route`: a request decoded against the route's schemas, and a Response
 * for every way its program can end. See SPEC D7 and D13.
 */
import { Cause, Effect, Exit } from "effect"
import type * as ActionResult from "../ActionResult.ts"
import type { ErrorResponse, RouteContext, RouteOptions } from "../App.ts"
import { routeKey } from "./api.ts"
import * as Body from "./body.ts"
import { type Guards, split, withRequestServices } from "./call.ts"
import * as Decode from "./decode.ts"
import { causeValues, findNavigation, isBrokenUpload, navigationResponse, rethrowNextErrors } from "./exit.ts"
import { type NextRouteContext, noRequest } from "./exports.ts"
import { holdForBody, unsendableResponse } from "./heldBody.ts"
import { prerendering, servedRoute } from "./host.ts"
import { observe, parentFrom } from "./observe.ts"
import { type Asked, defect, type Failed, makeAsk, routeErrorOf, toldAfter } from "./routeError.ts"
import * as Runtime from "./runtime.ts"
import { snapshot } from "./snapshot.ts"
import { inDev, readable } from "./devErrors.ts"
import { help } from "./help.ts"

type RouteFn = (request: Request, context: RouteContext<unknown, unknown, unknown>) => Effect.Effect<Response, unknown, unknown>

/** A route request whose query or body seam refused before the handler ran. Internal, like InvalidInputFailure. */
class RouteInputFailure {
  /** `failed` is what `errorResponse` hears of it. Without one, the client has left. */
  constructor(readonly response: Response, readonly failed?: Failed) {}
}

const invalidInputResponse = (issues: ReadonlyArray<ActionResult.Issue>): Response =>
  Response.json({ _tag: "InvalidInput", issues }, { status: 400 })

const internalError = (): Response => new Response("Internal Server Error", { status: 500 })

/** What a client that left would get. Nobody reads it. */
const clientLeft = (): Response => new Response(null, { status: 499 })

const invalidInput = (issues: ReadonlyArray<ActionResult.Issue>): RouteInputFailure =>
  new RouteInputFailure(invalidInputResponse(issues), { reason: "invalidInput", status: 400, issues, error: undefined })

const refuse = (failure: Decode.InvalidInputFailure): RouteInputFailure => invalidInput(failure.issues)

const refuseBody = (reason: Failed["reason"], status: number, text: string): RouteInputFailure =>
  new RouteInputFailure(new Response(text, { status }), { reason, status, issues: [], error: undefined })

/** Sends what `errorResponse` gave, unless another request has sent that same Response meanwhile. */
const sendable = (response: Response): Response => {
  const unsendable = unsendableResponse(response, "errorResponse")
  if (unsendable === undefined) return response
  console.error(new Error(unsendable))
  return internalError()
}

interface FailedCall {
  readonly request: Request
  readonly slot: Runtime.Slot
  /** Whether the program ran. When the app layer fails to build, it does not. */
  readonly ran: boolean
  /** Whether the client left and that stopped it. */
  readonly left: boolean
  /** What `errorResponse` said while the program ran, if it was asked. */
  readonly asked: Asked | undefined
  readonly ask: ReturnType<typeof makeAsk>
}

/**
 * The answer to a route that failed: what `errorResponse` gave, the navigation's
 * response, Next's control flow rethrown, 503 when a disposal cut it off, 499
 * when the client left and that stopped it, else 500. The program logged its own
 * failure through the app logger. One that never ran has none, so it goes to stderr.
 */
const failureResponse = (cause: Cause.Cause<unknown>, { request, slot, ran, left, asked, ask }: FailedCall): Response => {
  const settle = (said: Asked | undefined): Response | undefined => {
    if (said?._tag === "Answered") return sendable(said.response)
    if (said?._tag === "Next") rethrowNextErrors(said.thrown)
    return said?._tag === "Broken" ? internalError() : undefined
  }
  const settled = settle(asked)
  if (settled !== undefined) return settled
  const nav = findNavigation(cause)
  if (nav) return navigationResponse(nav, request)
  rethrowNextErrors(cause)
  // App.dispose's timeout cut the call off, also one that still waited for the layer, so it answers like a call that came after.
  if (Runtime.ending(slot).aborted && !left && (!ran || Cause.hasInterruptsOnly(cause))) {
    return Runtime.serviceUnavailable()
  }
  if (!ran) {
    const pretty = Cause.pretty(inDev() ? readable(cause) : cause)
    console.error(`${help("seam: the app layer could not be built, so nothing that uses it can answer. The next request tries again.", "layer-failed")}\n${pretty}`)
  }
  if (left) return clientLeft()
  // Not asked yet: the layer failed to build, or the handler interrupted its own fiber.
  const late = asked === undefined ? ask?.(defect(Cause.squash(cause)), request) : undefined
  if (late?._tag === "Broken") console.error(Cause.pretty(inDev() ? readable(late.thrown) : late.thrown))
  return settle(late) ?? internalError()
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
export const makeRoute = (key: string, guards: Guards, appResponse?: ErrorResponse, messages?: Decode.Messages) => (
  optionsOrHandler: RouteOptions | Effect.Effect<Response, unknown, unknown> | RouteFn,
  maybeHandler?: Effect.Effect<Response, unknown, unknown> | RouteFn,
) => {
  const [options, handler] = split<RouteOptions, Effect.Effect<Response, unknown, unknown> | RouteFn>(optionsOrHandler, maybeHandler)
  const decodeParams = Decode.paramsDecoder(options.params, "params")
  const decodeSearch = options.searchParams === undefined ? undefined : Decode.queryDecoder(options.searchParams, messages)
  const decodeBody = options.body === undefined ? undefined : Decode.inputDecoder(options.body, messages)
  const ask = makeAsk(options.errorResponse, appResponse)
  const maxBodySize = options.maxBodySize ?? Body.DEFAULT_MAX_BODY_SIZE
  // The handler reads the body itself then, so the cap would protect nothing.
  if (options.maxBodySize !== undefined && options.body === undefined) {
    throw new Error(help(
      "seam: maxBodySize needs a body schema. Without one, seam doesn't read the body, so nothing would check the size.",
      "body-cap-without-body",
    ))
  }
  // NaN passes every size check, so a cap read from an unset env var would turn the cap off.
  if (typeof maxBodySize !== "number" || !Number.isFinite(maxBodySize) || maxBodySize < 0) {
    throw new Error(help(`seam: maxBodySize must be a finite number of bytes, zero or more. Got ${String(maxBodySize)}.`, "max-body-size"))
  }
  const readBody = (request: Request): Effect.Effect<unknown, RouteInputFailure> =>
    Effect.flatMap(Effect.promise(() => Body.readBody(request, maxBodySize)), (read) => {
      switch (read._tag) {
        case "Parsed":
          return Effect.mapError(decodeBody!(read.value), refuse)
        case "TooLarge":
          return Effect.fail(refuseBody("tooLarge", 413, "Payload Too Large"))
        case "Unsupported":
          return Effect.fail(refuseBody("unsupportedMediaType", 415, "Unsupported Media Type"))
        case "CrossSite":
          return Effect.fail(refuseBody("crossSite", 403, "Forbidden"))
        // The client's doing, not a server fault, so it is not reported. The handler has not run, so nothing is half done.
        case "CutShort":
          return Effect.fail(
            request.signal.aborted
              ? new RouteInputFailure(clientLeft())
              : invalidInput([{ message: "The request body ended early", path: [] }]),
          )
        case "Malformed":
          return Effect.fail(invalidInput([{ message: read.message, path: [] }]))
      }
    })
  return async (request: Request = noRequest(), context?: NextRouteContext): Promise<Response> => {
    // A read stops when nobody waits for it. A write does not, or it could stop halfway. See SPEC D35.
    const stops = options.onDisconnect === undefined
      ? request.method === "GET" || request.method === "HEAD"
      : options.onDisconnect === "interrupt"
    const left = () => stops && request.signal.aborted
    /** Whether something outside the handler may have interrupted it: the client, or a disposal. */
    const mayInterrupt = () => left() || ending?.aborted === true
    const snap = snapshot()
    // Read here, before any await, where Next.js's store is in reach.
    const pattern = servedRoute()
    const rawParams = await context?.params
    // False when the program never ran, such as when the app layer fails to build.
    let ran = false
    let ending: AbortSignal | undefined
    let asked: Asked | undefined
    const origin = { request, route: () => pattern ?? routeKey(pathOf(request), rawParams) }
    const decodeAndHandle = Effect.gen(function*() {
      if (Body.dropped(request)) return clientLeft()
      const params = yield* decodeParams(rawParams ?? {})
      const searchParams = decodeSearch === undefined
        ? undefined
        : yield* Effect.mapError(decodeSearch(Body.searchRecord(request.url)), refuse)
      const body = decodeBody === undefined ? undefined : yield* readBody(request)
      const response = yield* (Effect.isEffect(handler)
        ? handler
        : Effect.suspend(() => handler(request, { params, searchParams, body }))).pipe(
          // `Form.invalid` in the handler answers as a body that fails its schema.
          Effect.catchCause((cause) => {
            const issues = Decode.issuesIn(cause)
            return issues === undefined ? Effect.failCause(cause) : Effect.fail(invalidInput(issues))
          }),
        )
      // Checked here, inside the span, so a response seam cannot send is logged and reported.
      const unsendable = unsendableResponse(response)
      return unsendable === undefined ? response : yield* Effect.die(new Error(unsendable))
    })
    // Guards run before the query and body are read, so an anonymous caller gets the guard's answer.
    const program = Effect.suspend(() => {
      ran = true
      return guards(decodeAndHandle)
    }).pipe(
      Effect.catchCause((cause) => {
        const refused = causeValues(cause).find((value) => value instanceof RouteInputFailure)
        // A handler that read the body itself fails when the client breaks its upload off. That is no server fault.
        if (refused === undefined && Body.brokeOff(request) && isBrokenUpload(cause)) return Effect.succeed(clientLeft())
        const failed = refused === undefined ? routeErrorOf(cause, mayInterrupt()) : refused.failed
        if (ask !== undefined && failed !== undefined && !left()) asked = ask(failed, request)
        // Bad input is never a fault. Only an errorResponse that failed on it is.
        if (refused !== undefined) {
          if (asked === undefined || asked._tag === "Passed") return Effect.succeed(refused.response)
          return asked._tag === "Answered" ? Effect.succeed(asked.response) : Effect.failCause(asked.thrown)
        }
        if (asked === undefined || failed === undefined) return Effect.failCause(cause)
        const told = toldAfter(cause, failed, asked)
        // A failure still goes through observe, so it is logged and reported before the answer goes out.
        return told === undefined && asked._tag === "Answered" ? Effect.succeed(asked.response) : Effect.failCause(told ?? cause)
      }),
      observe("route", { key,
        span: () => {
          const path = pathOf(request)
          const route = origin.route()
          return {
            name: `${request.method} ${route}`,
            kind: "server",
            attributes: { "http.request.method": request.method, "url.path": path, "http.route": route },
            // A prerender has no caller to continue a trace from. Next.js's
            // store for it is only reachable in the call's own context.
            parent: snap(prerendering) ? undefined : parentFrom(request.headers.get("traceparent")),
          }
        },
        annotations: pattern === undefined
          ? { "seam.entry": "route", "http.request.method": request.method }
          : { "seam.entry": "route", "http.request.method": request.method, "http.route": pattern },
        mayInterrupt,
        log: true,
      }),
    )
    const served = Runtime.withSlot(key, async (slot, runtime) => {
      ending = Runtime.ending(slot)
      const exit = await runtime.runPromiseExit(
        withRequestServices(program, "route", snap, slot, origin),
        // The runtime's own disposal still interrupts a write, at the timeout App.dispose was given.
        stops ? { signal: request.signal } : undefined,
      )
      return Exit.isSuccess(exit)
        ? holdForBody(slot, exit.value, request)
        : failureResponse(exit.cause, { request, slot, ran, left: left(), asked, ask })
    })
    // After App.dispose a route answers 503, where a page throws.
    return served.catch(Runtime.unavailable)
  }
}
