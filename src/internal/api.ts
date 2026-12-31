/**
 * Mounting a core HttpApi on the app runtime. See SPEC D5.
 *
 * The routes layer is provided with the runtime's already-built context, so
 * app services are never built twice. The context is merged into the
 * handler's, so the app's tracer and logger see each request. Each `App.api` call is one mount, with
 * one web handler cached per runtime and disposed with the slot. Bodies stop
 * at 1 MiB, as in `App.route`, unless a layer provides `MaxBodySize`.
 *
 * In dev, an edit to the routes module evaluates `App.api` again without
 * replacing the runtime. Next sends each route to one route module, so a newer
 * mount that serves a route an older mount served has replaced it. The older
 * handler is then disposed once its requests and bodies finish. A route is
 * keyed by its path with the param values swapped for their names, so
 * `/v1/jobs/1` and `/v1/jobs/2` share the key `/v1/[...path]`. Production
 * never re-evaluates a module, so it skips this.
 */
import { ByteSize, Cause, Effect, Exit, Fiber, Layer, Scope } from "effect"
import { HttpIncomingMessage, HttpRouter, HttpServer, HttpServerRequest, HttpServerResponse } from "effect/http"
import type { Origin } from "../Request.ts"
import { DEFAULT_MAX_BODY_SIZE } from "./body.ts"
import { decodeSegment } from "./decode.ts"
import { type Drain, makeDrain } from "./drain.ts"
import { hintMissingService, withWritableMessage } from "./exit.ts"
import { holdForBody } from "./heldBody.ts"
import { servedRoute } from "./host.ts"
import { instrument } from "./instrument.ts"
import { isQuiet, report } from "./observe.ts"
import { type Method, type NextRouteContext, noRequest, type RouteExport } from "./exports.ts"
import * as Runtime from "./runtime.ts"

const METHODS: ReadonlyArray<Method> = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]

type WebHandler = (request: Request) => Promise<Response>

interface Mount {
  /** Orders mounts across module copies, which share one clock. */
  readonly created: number
}

interface Mounted {
  readonly web: Promise<WebHandler>
  /** Retired when a newer mount takes one of its routes. It then disposes once its requests and bodies end. */
  readonly drain: Drain
}

/** Per slot: which mount last served each route. Dev only. Shared by every copy of seam. */
const OWNERS = Symbol.for("effect-seam/api-owners")

/** Bounds the owner map over a long dev session with many distinct routes. */
const MAX_OWNED_ROUTES = 1000

/**
 * The route a request reached, as a path with each param value replaced by
 * its name: `/v1/jobs/1` with `{ path: ["jobs", "1"] }` gives `/v1/[...path]`.
 * Without params it is the path itself.
 */
export const routeKey = (pathname: string, params: unknown): string => {
  if (typeof params !== "object" || params === null) return pathname
  const segments = pathname.split("/").map(decodeSegment)
  const names: Array<string | undefined> = segments.map(() => undefined)
  let end = segments.length
  // A catch-all is always the last segment of a route, so its values end the path.
  for (const [name, value] of Object.entries(params)) {
    if (!Array.isArray(value) || value.length === 0 || value.length > end) continue
    const start = end - value.length
    if (!value.every((part, i) => part === segments[start + i])) continue
    names[start] = `[...${name}]`
    for (let i = start + 1; i < end; i++) names[i] = ""
    end = start
  }
  // Next lists params in path order, so matching from the end goes in reverse.
  for (const [name, value] of Object.entries(params).reverse()) {
    if (typeof value !== "string") continue
    for (let i = end - 1; i > 0; i--) {
      if (names[i] === undefined && segments[i] === value) {
        names[i] = `[${name}]`
        break
      }
    }
  }
  return segments.map((segment, i) => names[i] ?? segment).filter((segment, i) => i === 0 || segment !== "").join("/")
}

const retire = (slot: Runtime.Slot, mount: Mount, owners: Map<string, Mount>): void => {
  for (const [route, owner] of owners) if (owner === mount) owners.delete(route)
  const mounted = Runtime.forget(slot, mount) as Mounted | undefined
  mounted?.drain.retire()
}

const claim = (slot: Runtime.Slot, runtime: Runtime.AnyRuntime, mount: Mount, route: string): void => {
  const owners = Runtime.derive(slot, runtime, OWNERS, () => new Map<string, Mount>())
  const owner = owners.get(route)
  if (owner === mount) return
  if (owner !== undefined) {
    if (owner.created > mount.created) return
    retire(slot, owner, owners)
  }
  if (owners.size >= MAX_OWNED_ROUTES) owners.delete(owners.keys().next().value!)
  owners.set(route, mount)
}

/**
 * Reports what the server answered with a 500. Once the server has sent its
 * response, the cause it fails with holds that response as a defect, beside
 * the reasons. A response under 500 is the API working: a 404 for a path it
 * does not serve, a 400 for a payload its schema rejects. A 499 or 503 is an
 * interrupt. None of those is a fault. A 500 is logged at Error, as a route's
 * is, and reported.
 */
const reportFault = (cause: Cause.Cause<unknown>, key: string, origin: Origin | undefined): Effect.Effect<void> => {
  let status = 500
  const reasons = cause.reasons.filter((reason) => {
    if (!Cause.isDieReason(reason) || !HttpServerResponse.isHttpServerResponse(reason.defect)) return true
    status = reason.defect.status
    return false
  })
  const fault = Cause.fromReasons(reasons)
  if (status < 500 || reasons.length === 0 || isQuiet(fault)) return Effect.void
  hintMissingService(fault, key)
  return report("api", fault, true, origin)
}

export const mountApi = <E, RA>(
  key: string,
  routes: Layer.Layer<never, E, RA>,
): Record<Method, RouteExport> => {
  const mount: Mount = { created: performance.now() }
  /** What Next.js knew of each request, for the route in an error report. */
  const served = new WeakMap<object, { readonly route: string | undefined; readonly params: Promise<unknown> | undefined }>()
  const originOf = Effect.gen(function*() {
    const request = (yield* HttpServerRequest.HttpServerRequest).source as Request
    const from = served.get(request)
    const params = yield* Effect.promise(async () => await from?.params).pipe(Effect.catchCause(() => Effect.succeed(undefined)))
    return { request, route: () => from?.route ?? routeKey(new URL(request.url).pathname, params) } satisfies Origin
  })

  const build = (slot: Runtime.Slot, runtime: Runtime.AnyRuntime): Mounted => {
    // The requests in flight. They are not fibers of the app runtime, so its
    // disposal would leave them running on closed services. Closing this
    // interrupts them and waits for their cleanup, and one that starts later
    // is interrupted at once. An interrupted request answers 503.
    const requests = Scope.makeUnsafe("parallel")
    // The routes layer builds here, on the mount's first request. Like the app
    // layer, it builds outside that request, so a fiber it forks keeps no request's stores.
    const created = runtime.context().then((context) => Runtime.outside(slot, () => {
      // A fork of the runtime's MemoMap: a routes layer that provides an app
      // layer again reuses the one the runtime built, while the router and
      // whatever else this mount builds stay its own.
      const own = instrument(routes as Layer.Layer<never, unknown, HttpRouter.HttpRouter>, Layer.forkMemoMapUnsafe(runtime.memoMap))
      // The App.api signature limits RA to app services plus what these layers provide.
      // provideMerge, not provide: the server's own fibers must see the app's
      // tracer and logger, or the request span and access log go elsewhere.
      const app = own.layer.pipe(
        Layer.provide(HttpServer.layerServices),
        Layer.provideMerge(Layer.succeedContext(context)),
        // The same cap as App.route. A routes layer that provides its own MaxBodySize wins.
        Layer.provideMerge(Layer.succeed(HttpIncomingMessage.MaxBodySize, ByteSize.bytes(DEFAULT_MAX_BODY_SIZE))),
      )
      return HttpRouter.toWebHandler(app, {
        memoMap: own.memoMap,
        middleware: (effect) =>
          Effect.withFiber((fiber) => {
            Fiber.runIn(fiber, requests)
            return Effect.onError(effect, (cause) => Effect.flatMap(originOf, (origin) => reportFault(cause, key, origin)))
          }),
      })
    }))
    let disposing: Promise<void> | undefined
    // Runs once, from retirement, a failed build or the slot's own disposal,
    // whichever comes first. It does not wait for the routes layer to build:
    // what that acquires after this is released at once. A finalizer that
    // fails is logged, never an unhandled rejection.
    const dispose = (): Promise<void> =>
      (disposing ??= created.then(async (handler) => {
        cancelCleanup()
        await Effect.runPromise(Scope.close(requests, Exit.void))
        await handler.dispose().catch((error: unknown) => console.error("seam: disposing an App.api mount failed", error))
      }, () => cancelCleanup()))
    const cancelCleanup = Runtime.onDispose(slot, dispose)
    // A layer that fails to build must not stay cached: dispose it and reject,
    // so this mount is forgotten and the next request rebuilds.
    const web = created.then(async (handler): Promise<WebHandler> => {
      await handler.ready()
      return (request) => handler.handler(request)
    }).catch((error: unknown) => dispose().then(() => Promise.reject(error)))
    const mounted: Mounted = { web, drain: makeDrain(() => void dispose()) }
    web.catch(() => Runtime.forget(slot, mount, mounted))
    return mounted
  }

  const serve = (request: Request, context: NextRouteContext | undefined): Promise<Response> =>
    Runtime.withSlot(key, (slot, runtime) =>
      answer(slot, runtime, request, context).catch((error: unknown) => {
        // App.dispose's timeout cut it off while a layer still built, as it does an App.route.
        if (Runtime.ending(slot).aborted) return Runtime.serviceUnavailable()
        throw withWritableMessage(error)
      }))

  const answer = async (
    slot: Runtime.Slot,
    runtime: Runtime.AnyRuntime,
    request: Request,
    context: NextRouteContext | undefined,
  ): Promise<Response> => {
    const mounted = Runtime.derive(slot, runtime, mount, () => build(slot, runtime))
    // Production never replaces a mount, so only the slot holds the body, for App.dispose.
    if (Runtime.currentMode() === "production") {
      return holdForBody(slot, await (await mounted.web)(request), request)
    }

    // Held before the first await, or a newer mount could dispose this one meanwhile.
    const release = mounted.drain.hold()
    let response: Response
    try {
      // Plain JS callers may leave the context out.
      claim(slot, runtime, mount, routeKey(new URL(request.url).pathname, await context?.params))
      response = await (await mounted.web)(request)
    } catch (error) {
      release()
      throw error
    }
    return holdForBody(slot, response, request, release)
  }

  // After App.dispose the mount answers 503, as an App.route does.
  const handle = (request: Request = noRequest(), context?: NextRouteContext): Promise<Response> => {
    served.set(request, { route: servedRoute(), params: context?.params })
    return serve(request, context).catch(Runtime.unavailable)
  }

  return Object.fromEntries(METHODS.map((method) => [method, handle])) as Record<Method, RouteExport>
}
