import { Effect, Schema } from "effect"
import { App } from "@/lib/app"

export const dynamic = "force-dynamic"

const Params = Schema.Struct({ id: Schema.Int })

export default App.page(
  { params: Params },
  ({ params }) => Effect.succeed(<main id="item">item {params.id + 1}</main>),
)

// App.fn with a params schema. `next build` checks this against Next's own
// generateMetadata type.
export const generateMetadata = App.fn({ params: Params }, ({ params }) => Effect.succeed({ title: `Item ${params.id + 1}` }))
