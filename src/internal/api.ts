/**
 * Mounting a core HttpApi on the app runtime. See SPEC D5.
 *
 * The routes layer is provided with the runtime's already-built context, so
 * app services are never built twice. The context is merged into the
 * handler's, so the app's tracer and logger see each request. Each `App.api` call is one mount, with
 * one web handler cached per runtime and disposed with the slot.
 *
 * In dev, an edit to the routes module evaluates `App.api` again without
 * replacing the runtime. Next sends each path to one route module, so a newer
 * mount that serves a path an older mount served has replaced it. The older
 * handler is then disposed once its requests and bodies finish. Production
 * never re-evaluates a module, so it skips this.
 */
import { Layer } from "effect"
import { HttpRouter, HttpServer } from "effect/http"
import * as Runtime from "./runtime.ts"

const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"] as const

type Method = (typeof METHODS)[number]

type Handler = (request: Request) => Promise<Response>

interface Mount {
  /** Orders mounts across module copies, which share one clock. */
  readonly created: number
}

interface Mounted {
  readonly runtime: Runtime.AnyRuntime
  readonly web: Promise<Handler>
  readonly dispose: () => Promise<void>
  inflight: number
  retired: boolean
}

/** Per slot: which mount last served each path. Dev only. Shared by every copy of seam. */
const OWNERS = Symbol.for("effect-seam/api-owners")

/** Bounds the owner map over a long dev session with many distinct paths. */
const MAX_OWNED_PATHS = 1000

const retire = (slot: Runtime.Slot, mount: Mount, owners: Map<string, Mount>): void => {
  for (const [path, owner] of owners) if (owner === mount) owners.delete(path)
  const mounted = slot.derived.get(mount) as Mounted | undefined
  if (mounted === undefined) return
  slot.derived.delete(mount)
  mounted.retired = true
  if (mounted.inflight === 0) void mounted.dispose()
}

const claim = (slot: Runtime.Slot, mount: Mount, path: string): void => {
  let owners = slot.derived.get(OWNERS) as Map<string, Mount> | undefined
  if (owners === undefined) {
    owners = new Map()
    slot.derived.set(OWNERS, owners)
  }
  const owner = owners.get(path)
  if (owner === mount) return
  if (owner !== undefined) {
    if (owner.created > mount.created) return
    retire(slot, owner, owners)
  }
  if (owners.size >= MAX_OWNED_PATHS) owners.delete(owners.keys().next().value!)
  owners.set(path, mount)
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
      const handler = HttpRouter.toWebHandler(app)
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
    const web = built.then((handler) => (request: Request) => handler.handler(request))
    return { runtime, web, dispose, inflight: 0, retired: false }
  }

  const handle = (request: Request): Promise<Response> =>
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

      claim(slot, mount, new URL(request.url).pathname)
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
