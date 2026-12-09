import { Effect, Schema } from "effect"
import { App } from "@/lib/app"

export const dynamic = "force-dynamic"

export default App.page(
  { params: Schema.Struct({ id: Schema.Int }) },
  ({ params }) => Effect.succeed(<main id="item">item {params.id + 1}</main>),
)
