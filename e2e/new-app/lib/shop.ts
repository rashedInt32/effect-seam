import { Context, Effect, Layer, Schema } from "effect"
import { Seam } from "effect-seam"

export class ProductNotFound extends Schema.TaggedError<ProductNotFound>()("ProductNotFound", { id: Schema.String }) {}

export class Shop extends Context.Service<Shop, {
  readonly find: (id: string) => Effect.Effect<never, ProductNotFound>
}>()("app/Shop") {}

const find = Effect.fn("Shop.find")(function*(id: string) {
  return yield* new ProductNotFound({ id })
})

// A worker that dies soon after it starts.
const Restock = Layer.effectDiscard(
  Effect.sleep("20 millis").pipe(Effect.andThen(Effect.die(new Error("restock died"))), Effect.forkScoped),
)

export const ShopApp = Seam.make(Layer.mergeAll(Layer.succeed(Shop, Shop.of({ find })), Restock), { key: "shop" })
