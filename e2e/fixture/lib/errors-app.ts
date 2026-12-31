import { Seam } from "effect-seam"
import { Effect, Layer, Schema } from "effect"
import { log } from "./log"

export class Missing extends Schema.TaggedError<Missing>()("Missing", { what: Schema.String }) {}

// [38] An app whose every failed route answers { "error": "..." }, with a
// reporter that notes which request failed.
const Reporter = Layer.succeed(Seam.ErrorReporter, {
  report: ({ entry, request, route }) =>
    Effect.sync(() => log({ ev: "error-report", entry, route, path: request && new URL(request.url).pathname })),
})
export const ErrorsApp = Seam.make(Reporter, {
  key: "errors",
  errorResponse: ({ error, reason, status }) =>
    error instanceof Error && "_tag" in error && error._tag === "Missing"
      ? Response.json({ error: "No such thing" }, { status: 404 })
      : Response.json({ error: reason }, { status }),
})
