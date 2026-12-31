import { Nav } from "effect-seam"
import { Effect, Schema } from "effect"
import { ErrorsApp, Missing } from "@/lib/errors-app"

const Kind = Schema.Struct({ kind: Schema.Literals(["typed", "defect", "redirect"]) })

export const GET = ErrorsApp.route({ params: Kind }, (_request, { params }) =>
  Effect.gen(function*() {
    if (params.kind === "typed") return yield* new Missing({ what: "job" })
    if (params.kind === "redirect") return yield* Nav.redirect("/login")
    return yield* Effect.die(new Error("errors route died"))
  }))

export const POST = ErrorsApp.route({ body: Schema.Struct({ n: Schema.Int }), maxBodySize: 50 }, () =>
  Effect.sync(() => new Response("ok")))

// Nobody is signed in, so the guard always refuses.
export const PUT = ErrorsApp.with(Nav.unauthorized).route(Effect.sync(() => new Response("ok")))
