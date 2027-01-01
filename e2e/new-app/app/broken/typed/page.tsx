import { Effect } from "effect"
import { Seam } from "effect-seam"
import { Suspense } from "react"
import { Shop, ShopApp } from "@/lib/shop"

// [46] A typed error nobody handles, thrown two steps down.
const Product = ShopApp.component(Effect.fn("Product")(function*() {
  yield* Seam.connection
  const shop = yield* Shop
  return <p>{yield* shop.find("page-id")}</p>
}))

export default function TypedPage() {
  return <Suspense fallback={<p>loading</p>}><Product /></Suspense>
}
