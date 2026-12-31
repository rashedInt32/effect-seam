import { type Context, Effect, Layer } from "effect"
import { makeWorkers } from "./background.ts"
import { withQuietTracer } from "./defaults.ts"

/**
 * What to build a layer with, so that seam sees each layer inside it. The memo
 * map is the place for it, since a layer that runs code to build passes there,
 * apart from one under `Layer.fresh`, which brings a memo map of its own.
 *
 * - Each builds on a quiet tracer. A service may keep the context it was built
 *   in and run its methods there, where the wrapper over the finished app never
 *   reaches.
 * - The workers each one started are watched. See `background.ts`.
 */
export const instrument = <A, E, R>(
  layer: Layer.Layer<A, E, R>,
  memoMap: Layer.MemoMap,
): { readonly layer: Layer.Layer<A, E, R>; readonly memoMap: Layer.MemoMap } => {
  const workers = makeWorkers()
  const memoize = memoMap.getOrElseMemoize.bind(memoMap)
  const getOrElseMemoize: Layer.MemoMap["getOrElseMemoize"] = (inner, scope, build) =>
    memoize(inner, scope, (map, own) =>
      Effect.tap(Effect.updateContext(build(map, own), withQuietTracer), () => Effect.sync(() => workers.watch(own))))
  return {
    layer: Layer.fromBuild((map, scope) =>
      Effect.tap(Layer.buildWithMemoMap(layer, map, scope), (services) =>
        Effect.sync(() => {
          workers.watch(scope)
          workers.built(services as Context.Context<never>)
        }))
    ),
    memoMap: Object.assign(memoMap, { getOrElseMemoize }),
  }
}
