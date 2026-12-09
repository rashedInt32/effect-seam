/**
 * Mounting a core HttpApi on the app runtime. See SPEC D5.
 *
 * The routes layer is provided with the runtime's already-built context, so
 * app services are never built twice. One web handler is cached per runtime
 * and disposed with the slot.
 */
import { Layer } from "effect"
import { HttpRouter, HttpServer } from "effect/http"
import * as Runtime from "./runtime.ts"

const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"] as const

type Method = (typeof METHODS)[number]

interface Mounted {
  readonly runtime: Runtime.AnyRuntime
  readonly web: Promise<(request: Request) => Promise<Response>>
}

export const mountApi = <E, RA>(
  key: string,
  routes: Layer.Layer<never, E, RA>,
): Record<Method, (request: Request) => Promise<Response>> => {
  const build = (slot: Runtime.Slot, runtime: Runtime.AnyRuntime) =>
    runtime.context().then((context) => {
      // The App.api signature limits RA to app services plus what these layers provide.
      const app = (routes as Layer.Layer<never, unknown, HttpRouter.HttpRouter>).pipe(
        Layer.provide(HttpServer.layerServices),
        Layer.provide(Layer.succeedContext(context)),
      )
      const web = HttpRouter.toWebHandler(app)
      slot.cleanups.push(() => web.dispose())
      return (request: Request) => web.handler(request)
    })

  const handle = (request: Request): Promise<Response> =>
    Runtime.withSlot(key, async (slot, runtime) => {
      const cached = slot.derived.get(routes) as Mounted | undefined
      if (cached?.runtime === runtime) return Runtime.holdForBody(slot, await (await cached.web)(request))
      const web = build(slot, runtime)
      // Only a handler for the slot's live runtime is worth keeping.
      if (runtime === slot.runtime) {
        slot.derived.set(routes, { runtime, web } satisfies Mounted)
        web.catch(() => {
          if ((slot.derived.get(routes) as Mounted | undefined)?.web === web) slot.derived.delete(routes)
        })
      }
      return Runtime.holdForBody(slot, await (await web)(request))
    })

  return Object.fromEntries(METHODS.map((method) => [method, handle])) as Record<
    Method,
    (request: Request) => Promise<Response>
  >
}
