import { Effect, Layer, Schema } from "effect"
import { HttpApi, HttpApiBuilder, HttpApiEndpoint, HttpApiGroup } from "effect/http-api"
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

export const ApiRoutes = HttpApiBuilder.layer(FixtureApi).pipe(Layer.provide(ProbeHandlers))
