import { Seam } from "effect-seam"
import { Effect, Schema } from "effect"
import { App } from "@/lib/app"
import { log } from "@/lib/log"

export const dynamic = "force-dynamic"

const Params = Schema.Struct({ id: Schema.Int })

// Seam.cached: the page and generateMetadata share one load per request.
const loadItem = Seam.cached((id: number) =>
  Effect.sync(() => {
    log({ ev: "item-load", id })
    return { id, label: `${id + 1}` }
  })
)

export default App.page(
  { params: Params },
  ({ params }) => Effect.map(loadItem(params.id), (item) => <main id="item">item {item.label}</main>),
)

// App.fn with a params schema. `next build` checks this against Next's own
// generateMetadata type.
export const generateMetadata = App.fn(
  { params: Params },
  ({ params }) => Effect.map(loadItem(params.id), (item) => ({ title: `Item ${item.label}` })),
)
