/**
 * Mounting a core HttpApi on the app runtime. See SPEC D5.
 *
 * The routes layer is provided with the runtime's already-built context, so
 * app services are never built twice. The context is merged into the
 * handler's, so the app's tracer and logger see each request. Each `App.api` call is one mount, with
 * one web handler cached per runtime and disposed with the slot.
 *
 * In dev, an edit to the routes module evaluates `App.api` again without
 * replacing the runtime. Next sends each route to one route module, so a newer
 * mount that serves a route an older mount served has replaced it. The older
 * handler is then disposed once its requests and bodies finish. A route is
 * keyed by its path with the param values swapped for their names, so
 * `/v1/jobs/1` and `/v1/jobs/2` share the key `/v1/[...path]`. Production
 * never re-evaluates a module, so it skips this.
 */
import { Effect, Layer } from "effect"
import { HttpRouter, HttpServer } from "effect/http"
import { hintMissingService } from "./exit.ts"
import { isQuiet, report } from "./observe.ts"
import * as Runtime from "./runtime.ts"

const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"] as const

type Method = (typeof METHODS)[number]

/** Next's route handler context. Required, because Next's route types reject an optional one. */
type Context = { readonly params: Promise<any> }

type Handler = (request: Request, context: Context) => Promise<Response>

type WebHandler = (request: Request) => Promise<Response>

interface Mount {
  /** Orders mounts across module copies, which share one clock. */
  readonly created: number
}

interface Mounted {
  readonly runtime: Runtime.AnyRuntime
  readonly web: Promise<WebHandler>
  readonly dispose: () => Promise<void>
  inflight: number
  retired: boolean
}

/** Per slot: which mount last served each route. Dev only. Shared by every copy of seam. */
const OWNERS = Symbol.for("effect-seam/api-owners")

/** Bounds the owner map over a long dev session with many distinct routes. */
const MAX_OWNED_ROUTES = 1000

const decode = (segment: string): string => {
  try {
    return decodeURIComponent(segment)
  } catch {
    return segment
  }
}

/**
 * The route a request reached, as a path with each param value replaced by
 * its name: `/v1/jobs/1` with `{ path: ["jobs", "1"] }` gives `/v1/[...path]`.
 * Without params it is the path itself.
 */
export const routeKey = (pathname: string, params: unknown): string => {
  if (typeof params !== "object" || params === null) return pathname
  const segments = pathname.split("/").map(decode)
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
  const mounted = slot.derived.get(mount) as Mounted | undefined
  if (mounted === undefined) return
  slot.derived.delete(mount)
  mounted.retired = true
  if (mounted.inflight === 0) void mounted.dispose()
}

const claim = (slot: Runtime.Slot, mount: Mount, route: string): void => {
  let owners = slot.derived.get(OWNERS) as Map<string, Mount> | undefined
  if (owners === undefined) {
    owners = new Map()
    slot.derived.set(OWNERS, owners)
  }
  const owner = owners.get(route)
  if (owner === mount) return
  if (owner !== undefined) {
    if (owner.created > mount.created) return
    retire(slot, owner, owners)
  }
  if (owners.size >= MAX_OWNED_ROUTES) owners.delete(owners.keys().next().value!)
  owners.set(route, mount)
}

export const mountApi = <E, RA>(
  key: string,
  routes: Layer.Layer<never, E, RA>,
): Record<Method, Handler> => {
  const mount: Mount = { created: performance.now() }

  const build = (slot: Runtime.Slot, runtime: Runtime.AnyRuntime): Mounted => {
    const built = runtime.context().then((context) => {
      // The App.api signature limits RA to app services plus what these layers provide.
      // provideMerge, not provide: the server's own fibers must see the app's
      // tracer and logger, or the request span and access log go elsewhere.
      const app = (routes as Layer.Layer<never, unknown, HttpRouter.HttpRouter>).pipe(
        Layer.provide(HttpServer.layerServices),
        Layer.provideMerge(Layer.succeedContext(context)),
      )
      const handler = HttpRouter.toWebHandler(app, {
        // HttpApi turns declared errors into responses, so what reaches here
        // is a defect or an undeclared failure. The server's own logger logs
        // it, so this only reports it, as D14 asks of every entry point.
        middleware: (effect) =>
          Effect.onError(effect, (cause) => {
            if (isQuiet(cause)) return Effect.void
            hintMissingService(cause, key)
            return report("api", cause, false)
          }),
      })
      // A layer that fails to build must not stay cached: dispose it and
      // reject, so `handle` evicts this mount and the next request rebuilds.
      return handler.ready().then(
        () => {
          slot.cleanups.push(dispose)
          return handler
        },
        (error: unknown) => handler.dispose().catch(() => undefined).then(() => Promise.reject(error)),
      )
    })
    let disposing: Promise<void> | undefined
    // Runs once, from retirement or from the slot's own disposal, whichever comes first.
    const dispose = (): Promise<void> =>
      (disposing ??= built.then((handler) => {
        const at = slot.cleanups.indexOf(dispose)
        if (at >= 0) slot.cleanups.splice(at, 1)
        return handler.dispose()
      }, () => undefined))
    const web = built.then((handler): WebHandler => (request) => handler.handler(request))
    return { runtime, web, dispose, inflight: 0, retired: false }
  }

  const handle = (request: Request, context: Context): Promise<Response> =>
    Runtime.withSlot(key, async (slot, runtime) => {
      let mounted = slot.derived.get(mount) as Mounted | undefined
      if (mounted?.runtime !== runtime) {
        mounted = build(slot, runtime)
        // Only a handler for the slot's live runtime is worth keeping.
        if (runtime === slot.runtime) {
          const built = mounted
          slot.derived.set(mount, built)
          built.web.catch(() => {
            if (slot.derived.get(mount) === built) slot.derived.delete(mount)
          })
        }
      }
      if (Runtime.currentMode() === "production") return await (await mounted.web)(request)

      // Plain JS callers may leave the context out.
      claim(slot, mount, routeKey(new URL(request.url).pathname, await context?.params))
      const held = mounted
      held.inflight++
      const release = () => {
        held.inflight--
        if (held.retired && held.inflight === 0) void held.dispose()
      }
      let response: Response
      try {
        response = await (await held.web)(request)
      } catch (error) {
        release()
        throw error
      }
      return Runtime.holdForBody(slot, response, release, request)
    })

  return Object.fromEntries(METHODS.map((method) => [method, handle])) as Record<Method, Handler>
}
