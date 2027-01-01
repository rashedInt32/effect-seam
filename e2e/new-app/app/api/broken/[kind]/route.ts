import { Effect, Schema } from "effect"
import { Seam } from "effect-seam"
import { Shop, ShopApp } from "@/lib/shop"

// [46] The same failure in a route, and in work after its response.
export const GET = ShopApp.route(
  { params: Schema.Struct({ kind: Schema.String }) },
  Effect.fn("Broken")(function*(_request, { params }) {
    const shop = yield* Shop
    if (params.kind === "after") yield* Seam.after(shop.find("after-id"))
    else yield* shop.find("route-id")
    return new Response("ok")
  }),
)
