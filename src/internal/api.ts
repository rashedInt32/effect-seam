/**
 * Mounting a core HttpApi on the app runtime. See SPEC D5.
 *
 * The routes layer is provided with the runtime's already-built context, so
 * app services are never built twice. One web handler is cached per runtime
 * slot and disposed with it.
 */
import { Layer } from "effect"
import { HttpRouter, HttpServer } from "effect/http"
import * as Runtime from "./runtime.ts"

const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"] as const

type Method = (typeof METHODS)[number]

interface WebHandler {
  readonly handler: (request: Request) => Promise<Response>
  readonly dispose: () => Promise<void>
}

export const mountApi = <E, RA>(
  key: string,
  routes: Layer.Layer<never, E, RA>,
): Record<Method, (request: Request) => Promise<Response>> => {
  const handle = (request: Request): Promise<Response> =>
    Runtime.withSlot(key, async (slot) => {
      let entry = slot.derived.get(routes) as Promise<WebHandler> | undefined
      if (entry === undefined) {
        entry = slot.runtime.context().then((context) => {
          const app = (routes as Layer.Layer<never, unknown, any>).pipe(
            Layer.provide(HttpServer.layerServices),
            Layer.provide(Layer.succeedContext(context)),
          )
          const web = HttpRouter.toWebHandler(app as Layer.Layer<never, unknown, HttpRouter.HttpRouter>)
          slot.cleanups.push(() => web.dispose())
          return { handler: (r: Request) => web.handler(r), dispose: () => web.dispose() }
        })
        slot.derived.set(routes, entry)
      }
      const web = await entry
      return web.handler(request)
    })
  return Object.fromEntries(METHODS.map((method) => [method, handle])) as Record<
    Method,
    (request: Request) => Promise<Response>
  >
}
