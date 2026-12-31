import { Effect } from "effect"
import { Seam } from "effect-seam"
import { Suspense } from "react"
import { App } from "@/lib/app"
import { lostOrder, oldOrder } from "@/lib/orders"

// [45] Failures nobody handles. The terminal has to say what went wrong.
const Order = App.component(Effect.fn("Order")(function*(props: { readonly params: Promise<{ kind: string }> }) {
  yield* Seam.connection
  const { kind } = yield* Effect.promise(() => props.params)
  const order = yield* (kind === "decode" ? oldOrder : lostOrder)
  return <p>{order.total}</p>
}))

export default function BrokenPage(props: { params: Promise<{ kind: string }> }) {
  return <Suspense fallback={<p>loading</p>}><Order params={props.params} /></Suspense>
}
