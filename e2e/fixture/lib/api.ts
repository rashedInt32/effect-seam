import { Effect, Layer, Schema } from "effect"
import { HttpApi, HttpApiBuilder, HttpApiEndpoint, HttpApiGroup } from "effect/http-api"
import { log } from "./log"
import { Probe } from "./services"

class ProbeGroup extends HttpApiGroup.make("probe")
  .add(
    HttpApiEndpoint.get("hello", "/hello", {
      success: Schema.Struct({ rt: Schema.String, version: Schema.String }),
    }),
  )
  .prefix("/probe")
{}

export class FixtureApi extends HttpApi.make("fixture").add(ProbeGroup).prefix("/v1") {}

const ProbeHandlers = HttpApiBuilder.group(
  FixtureApi,
  "probe",
  Effect.fn(function*(handlers) {
    const probe = yield* Probe
    return handlers.handleAll({
      hello: () => Effect.succeed({ rt: probe.rt, version: probe.version }),
    })
  }),
)

// One build of the API handler. The harness checks that a routes-only edit disposes the old one.
const Tracked = Layer.effectDiscard(Effect.gen(function*() {
  const id = crypto.randomUUID().slice(0, 6)
  log({ ev: "api-build", id })
  yield* Effect.addFinalizer(() => Effect.sync(() => log({ ev: "api-dispose", id })))
}))

export const ApiRoutes = HttpApiBuilder.layer(FixtureApi).pipe(Layer.provide(ProbeHandlers), Layer.merge(Tracked))
